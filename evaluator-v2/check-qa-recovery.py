"""Compare QA checkpoints and exported baselines on the same frozen pairs."""

import argparse
from collections import Counter, defaultdict
from hashlib import file_digest, sha256
import json
import math
from pathlib import Path
import random
import re
import subprocess
import sys

KIT_REVISION = "1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd"
BASE_SHA = "340ac08b74eef0d7bdec2d7981a6a3d4249bf0e6aab60634b72ad02c2b8023a9"
GENERIC_SHA = "e42b553315b32f4fb61600df2e86de7b48efdd28d2de03c59689c67d5dbec7e4"
SCIENCE_SHA = "9ec0130bf43010b8631269fce4ab0a2ddc2acaa78735c17fe8069a4c66ae8cfd"
FOUNDATION_SHA = "0a49b325304bb4cf292e683929689d0457966be264f60bfc94d0072b614bf8e6"


def digest(path):
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def read_frozen(corpus, split):
    manifest = json.loads((corpus / "manifest.json").read_bytes())
    entry = manifest["splits"][split]
    raw = (corpus / f"{split}.jsonl").read_bytes()
    if sha256(raw).hexdigest() != entry["sha256"]:
        raise ValueError(f"Frozen {split} digest changed in {corpus}")
    rows = [json.loads(line) for line in raw.splitlines()]
    if len(rows) != entry["pairs"]:
        raise ValueError(f"Frozen {split} count changed in {corpus}")
    return manifest, rows


def package_feed(path, expected, intent, tokenizer_hash, layers):
    import torch
    from float_runtime.lora_format import read_package
    from float_runtime.export_foundation import input_names

    if digest(path) != expected:
        raise ValueError(f"Unexpected baseline package: {path}")
    meta, tensors = read_package(path)
    if (meta["intent"], meta["foundation_hash"], meta["tokenizer_hash"]) != (
        intent, FOUNDATION_SHA, tokenizer_hash
    ):
        raise ValueError("Baseline package identity does not match the benchmark")
    scale = torch.tensor([float(meta["alpha"]) / int(meta["rank"])], dtype=torch.float32)
    return [scale, *(torch.from_numpy(tensors[key]) for key in input_names(layers)[3:])], int(meta["max_tokens"])


def score(model, tokenizer, feed, rows, cap, device, render, answer_only=False):
    import torch

    prompts = ["" if answer_only else row["prompt"] for row in rows]
    rendered = [render(prompt, row[side]) for prompt, row in zip(prompts, rows, strict=True)
                for side in ("chosen", "rejected")]
    tokenizer.no_padding()
    tokenizer.no_truncation()
    complete = tokenizer.encode_batch(rendered)
    truncated = sum(len(item.ids) > cap for item in complete)
    tokenizer.enable_truncation(max_length=cap)
    sequences = tokenizer.encode_batch(rendered) if truncated else complete
    groups = defaultdict(list)
    for index, item in enumerate(sequences):
        groups[len(item.ids)].append((index, item.ids))
    scores = [None] * len(sequences)
    with torch.inference_mode():
        for bucket in groups.values():
            for start in range(0, len(bucket), 4):
                chunk = bucket[start:start + 4]
                ids = torch.tensor([tokens for _, tokens in chunk], device=device)
                logits = model(ids, torch.ones_like(ids), *feed).flatten().tolist()
                for (index, _), value in zip(chunk, logits, strict=True):
                    if not math.isfinite(value):
                        raise ValueError("Non-finite reward score")
                    scores[index] = value
    return [int(a > b) - int(a < b) for a, b in zip(scores[::2], scores[1::2], strict=True)], truncated


def summarize(rows, outcomes):
    summary = {"overall": {"wins": 0, "ties": 0, "pairs": 0}}
    for row, result in zip(rows, outcomes, strict=True):
        domain = row.get("source_domain", row.get("source", "unspecified"))
        for stats in (summary["overall"], summary.setdefault(domain, {"wins": 0, "ties": 0, "pairs": 0})):
            stats["wins"] += result > 0
            stats["ties"] += result == 0
            stats["pairs"] += 1
    return summary


def by_answer_length(rows, outcomes):
    tagged = []
    for row in rows:
        a, b = len(row["chosen"]), len(row["rejected"])
        tag = "longer_preferred" if a > b else "shorter_preferred" if a < b else "equal_length"
        tagged.append({**row, "source_domain": tag})
    return summarize(tagged, outcomes)


def paired_improvement(rows, candidate, baseline, tie_credit=0.0):
    def credit(result):
        return int(result > 0) + tie_credit * int(result == 0)

    groups = defaultdict(list)
    for row, after, before in zip(rows, candidate, baseline, strict=True):
        groups[row.get("group", row["prompt"])].append(credit(after) - credit(before))
    grouped = [(sum(values), len(values)) for values in groups.values()]
    rng = random.Random(21817)
    samples = []
    for _ in range(2000):
        draw = rng.choices(grouped, k=len(grouped))
        samples.append(sum(delta for delta, _ in draw) / sum(size for _, size in draw))
    samples.sort()
    return {"difference": sum(delta for delta, _ in grouped) / len(rows),
            "bootstrap_95": [samples[50], samples[1949]], "question_groups": len(grouped)}


def lexical_support(row):
    """Select the answer from the sentence with the highest question-word overlap."""
    question, separator, passage = row["prompt"].partition("\nPassage:\n")
    if not separator:
        raise ValueError("Grounded control needs a complete passage")
    word = re.compile(r"\w+")
    query = set(word.findall(question.casefold())) - {
        "question", "the", "a", "an", "is", "of", "what", "where", "which", "when", "and", "in", "was", "who",
    }
    sentences = [word.findall(text.casefold()) for text in re.split(r"(?<=[.!?])\s+|\n+", passage)]

    def score_answer(text):
        tokens = word.findall(text.casefold())
        if not tokens:
            return -1
        return max((len(query & set(sentence)) for sentence in sentences
                    if any(sentence[i:i + len(tokens)] == tokens for i in range(len(sentence)))),
                   default=-1)

    first, second = (score_answer(row[key]) for key in ("chosen", "rejected"))
    return int(first > second) - int(first < second)


def lexical_preferences(train, holdout):
    word = re.compile(r"\w+")
    counts = {side: Counter() for side in ("chosen", "rejected")}
    for row in train:
        for side, counts_for_side in counts.items():
            counts_for_side.update(word.findall(row[side].casefold()))
    chosen, rejected = counts["chosen"], counts["rejected"]
    vocab = chosen.keys() | rejected.keys()
    # Average token log odds so a longer candidate cannot win by accumulating terms.
    log_odds = {key: math.log((chosen[key] + 1) / (rejected[key] + 1)) for key in vocab}

    def average_score(text):
        values = [log_odds[token] for token in word.findall(text.casefold()) if token in log_odds]
        return sum(values) / len(values) if values else 0.0

    outcomes = []
    for row in holdout:
        a, b = (average_score(row[side]) for side in counts)
        outcomes.append(int(a > b) - int(a < b))
    return outcomes


def matched_groups(rows):
    by_question = defaultdict(list)
    for index, row in enumerate(rows):
        by_question[row["group"]].append(index)
    groups = []
    for indices in by_question.values():
        if len(indices) == 1:
            continue
        if len(indices) != 2:
            raise ValueError("Expected two questions per matched group")
        left, right = (rows[index] for index in indices)
        if left["prompt"] == right["prompt"] or (left["chosen"], left["rejected"]) != (
            right["rejected"], right["chosen"]
        ):
            raise ValueError("Matched group does not reverse the same two answers")
        groups.append(indices)
    return groups


def group_summary(groups, results):
    return {
        "both_questions_correct": sum(all(results[index] > 0 for index in group) for group in groups),
        "groups": len(groups),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("corpus", "science-corpus", "kit", "base", "generic", "science", "output"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, help="PEFT checkpoint directory, when trained")
    parser.add_argument("--comparison-checkpoint", type=Path,
                        help="second PEFT checkpoint with the same input-token limit")
    parser.add_argument("--comparison-max-tokens", type=int,
                        help="override the second checkpoint's input-token limit")
    parser.add_argument("--cpu", action="store_true")
    parser.add_argument("--matched-validation", action="store_true",
                        help="also measure pairs whose answer roles swap when the question changes")
    parser.add_argument("--open-answer-controls", action="store_true",
                        help="compare untruncated common-length pairs and rotate questions within a source")
    parser.add_argument("--rotation-max-tokens", type=int,
                        help="use this shared cap when forming length-matched rotation pairs")
    parser.add_argument("--grounded-controls", action="store_true",
                        help="also remove the passages and compare a lexical support baseline")
    parser.add_argument("--regression-corpus", type=Path,
                        help="include an existing frozen open-answer holdout without using it for selection")
    parser.add_argument("--limit", type=int, help="bounded smoke run on each frozen split")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    if args.comparison_max_tokens is not None and (
        not args.comparison_checkpoint or not 1 <= args.comparison_max_tokens <= 512
    ):
        parser.error("--comparison-max-tokens requires a comparison checkpoint and a limit from 1 to 512")
    if args.rotation_max_tokens is not None and (
        not args.open_answer_controls or not 1 <= args.rotation_max_tokens <= 512
    ):
        parser.error("--rotation-max-tokens requires open-answer controls and a limit from 1 to 512")
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=args.kit, text=True).strip() != KIT_REVISION:
        raise ValueError("Official kit revision changed")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=args.kit, text=True).strip():
        raise ValueError("Official kit must have an unchanged working tree")
    manifest, holdout = read_frozen(args.corpus, "holdout")
    _, validation = read_frozen(args.corpus, "validation")
    _, continuity = read_frozen(args.science_corpus, "holdout")
    regression = read_frozen(args.regression_corpus, "holdout")[1] if args.regression_corpus else []
    if args.limit:
        holdout, continuity = holdout[:args.limit], continuity[:args.limit]
    tokenizer_path = args.base / "tokenizer.json"
    if digest(args.base / "model.safetensors") != BASE_SHA or digest(tokenizer_path) != manifest["tokenizer_sha256"]:
        raise ValueError("Foundation-matched weights or tokenizer changed")

    sys.path.insert(0, str(args.kit.resolve()))
    import torch
    from tokenizers import Tokenizer
    from float_runtime.export_foundation import build_graph_module, peft_feed
    from float_runtime.train_adapter import render

    device = "cpu" if args.cpu or not torch.cuda.is_available() else "cuda"
    model, cfg = build_graph_module(str(args.base.resolve()))
    model = model.to(device)
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    prefer_longer = sum(len(row["chosen"]) > len(row["rejected"]) for row in validation) >= sum(
        len(row["chosen"]) < len(row["rejected"]) for row in validation
    )
    length = [((len(row["chosen"]) > len(row["rejected"])) - (len(row["chosen"]) < len(row["rejected"])))
              * (1 if prefer_longer else -1) for row in holdout]
    report = {"runtime": "official Foundation PyTorch graph, float32, unpadded",
              "device": device, "holdout_sha256": manifest["splits"]["holdout"]["sha256"],
              "smoke_limit": args.limit,
              "length_baseline": {"validation_selected": "longer" if prefer_longer else "shorter",
                                  **summarize(holdout, length)}, "models": {}}
    if regression:
        longer = [int(len(row["chosen"]) > len(row["rejected"]))
                  - int(len(row["chosen"]) < len(row["rejected"])) for row in regression]
        report["regression_length_baselines"] = {
            "prefer_longer": by_answer_length(regression, longer),
            "prefer_shorter": by_answer_length(regression, [-result for result in longer]),
        }
    baselines = {
        "generic_900005": package_feed(args.generic, GENERIC_SHA, "GENERIC", manifest["tokenizer_sha256"], cfg.num_hidden_layers),
        "science_215": package_feed(args.science, SCIENCE_SHA, "QUESTION_ANSWERING", manifest["tokenizer_sha256"], cfg.num_hidden_layers),
    }
    if args.candidate:
        feed, _ = peft_feed(cfg, args.candidate)
        baselines["candidate"] = (feed, manifest["max_tokens"])
        report["candidate_checkpoint_sha256"] = digest(args.candidate / "adapter_model.safetensors")
    if args.comparison_checkpoint:
        feed, _ = peft_feed(cfg, args.comparison_checkpoint)
        baselines["comparison_checkpoint"] = (feed, args.comparison_max_tokens or manifest["max_tokens"])
        report["comparison_checkpoint_sha256"] = digest(args.comparison_checkpoint / "adapter_model.safetensors")

    outcomes = {}
    short_indices = []
    comparison_indices = []
    rotated = {}
    shared_cap = min(cap for _, cap in baselines.values())
    rotation_cap = args.rotation_max_tokens or shared_cap
    comparison_cap = min(baselines[name][1] for name in ("candidate", "comparison_checkpoint")) if (
        args.candidate and args.comparison_checkpoint
    ) else 0
    regression_common = []
    for index, row in enumerate(regression):
        rendered = [render(row["prompt"], row[side]) for side in ("chosen", "rejected")]
        if all(len(tokens.ids) <= shared_cap for tokens in tokenizer.encode_batch(rendered)):
            regression_common.append(index)
    if args.open_answer_controls or args.grounded_controls:
        grouped = defaultdict(list)
        rotation_indices = set()
        for index, row in enumerate(holdout):
            full = [render(row["prompt"], row[side]) for side in ("chosen", "rejected")]
            max_length = max(len(tokens.ids) for tokens in tokenizer.encode_batch(full))
            if max_length <= shared_cap:
                short_indices.append(index)
            if max_length <= comparison_cap:
                comparison_indices.append(index)
            if max_length <= rotation_cap:
                rotation_indices.add(index)
            key = (row["source_domain"], len(tokenizer.encode(row["prompt"]).ids))
            grouped[key].append(index)
        for indices in grouped.values() if args.open_answer_controls else ():
            if len(indices) < 2:
                continue
            for index, other in zip(indices, indices[1:] + indices[:1], strict=True):
                revised = dict(holdout[index], prompt=holdout[other]["prompt"])
                full = [render(revised["prompt"], revised[side]) for side in ("chosen", "rejected")]
                if index in rotation_indices and all(len(tokens.ids) <= rotation_cap for tokens in tokenizer.encode_batch(full)):
                    rotated[index] = revised
    if args.open_answer_controls:
        _, train = read_frozen(args.corpus, "train")
        lexical_open = lexical_preferences(train, holdout)
        report["lexical_answer_only"] = summarize(holdout, lexical_open)
    matched = matched_groups(validation) if args.matched_validation else []
    grounded = matched_groups(holdout) if args.grounded_controls else []
    if args.grounded_controls:
        lexical = [lexical_support(row) for row in holdout]
        report["lexical_support"] = {**summarize(holdout, lexical), **group_summary(grounded, lexical)}
        ablated = [dict(row, prompt=row["prompt"].partition("\nPassage:\n")[0]) for row in holdout]
    for name, (feed, cap) in baselines.items():
        ready = [tensor.to(device) for tensor in feed]
        result, truncated = score(model, tokenizer, ready, holdout, cap, device, render)
        blind, _ = score(model, tokenizer, ready, holdout, cap, device, render, answer_only=True)
        qasc, _ = score(model, tokenizer, ready, continuity, cap, device, render)
        outcomes[name] = result
        report["models"][name] = {"max_tokens": cap, "holdout_texts_truncated": truncated,
                                  "holdout": summarize(holdout, result), "answer_only": summarize(holdout, blind),
                                  "science_continuity": summarize(continuity, qasc)["overall"]}
        if args.open_answer_controls:
            report["models"][name]["holdout_by_answer_length"] = by_answer_length(holdout, result)
        if short_indices:
            report["models"][name]["common_window"] = summarize(
                [holdout[index] for index in short_indices], [result[index] for index in short_indices]
            )
        if comparison_indices and cap >= comparison_cap:
            report["models"][name]["checkpoint_common_window"] = summarize(
                [holdout[index] for index in comparison_indices], [result[index] for index in comparison_indices]
            )
        if rotated:
            wrong_questions, rotated_truncation = score(model, tokenizer, ready, list(rotated.values()), cap, device, render)
            report["models"][name]["question_rotation"] = {
                "original": summarize([holdout[index] for index in rotated], [result[index] for index in rotated]),
                "rotated": summarize(list(rotated.values()), wrong_questions),
                "rotated_texts_truncated": rotated_truncation,
            }
        if matched:
            reversal, _ = score(model, tokenizer, ready, validation, cap, device, render)
            report["models"][name]["matched_validation"] = {
                **summarize(validation, reversal)["overall"],
                **group_summary(matched, reversal),
            }
            report["models"][name]["validation_by_source"] = summarize(validation, reversal)
        if args.grounded_controls:
            without, _ = score(model, tokenizer, ready, ablated, cap, device, render)
            report["models"][name]["matched_holdout"] = group_summary(grounded, result)
            report["models"][name]["without_passage"] = {
                **summarize(holdout, without), **group_summary(grounded, without),
            }
        if regression:
            open_scores, open_truncated = score(model, tokenizer, ready, regression, cap, device, render)
            report["models"][name]["open_answer_regression"] = summarize(regression, open_scores)
            report["models"][name]["open_answer_regression_by_length"] = by_answer_length(regression, open_scores)
            report["models"][name]["open_answer_texts_truncated"] = open_truncated
            if regression_common:
                report["models"][name]["open_answer_common_window"] = summarize(
                    [regression[index] for index in regression_common],
                    [open_scores[index] for index in regression_common],
                )
        print(name, json.dumps(report["models"][name]["holdout"]), flush=True)
    if args.candidate:
        report["candidate_paired_improvement"] = {
            name: paired_improvement(holdout, outcomes["candidate"], outcomes[name])
            for name in outcomes if name != "candidate"
        }
        if args.open_answer_controls:
            report["candidate_paired_improvement"]["lexical_answer_only_half_credit"] = paired_improvement(
                holdout, outcomes["candidate"], lexical_open, tie_credit=0.5
            )
        if args.grounded_controls:
            report["candidate_paired_improvement"]["lexical_support_half_credit"] = paired_improvement(
                holdout, outcomes["candidate"], lexical, tie_credit=0.5
            )
            missed = [i for i, result in enumerate(lexical) if result <= 0]
            report["candidate_on_lexical_ties_or_errors"] = summarize(
                [holdout[i] for i in missed], [outcomes["candidate"][i] for i in missed]
            )["overall"]
    with args.output.open("x", encoding="utf-8") as file:
        json.dump(report, file, indent=2)
        file.write("\n")


if __name__ == "__main__":
    main()
