"""Compare translation checkpoints on frozen human labels and source-fidelity controls."""

import argparse
from collections import defaultdict
import json
from pathlib import Path
import runpy
import subprocess
import sys


def numeric_order(row, integer):
    source = integer.findall(row["prompt"].partition("\n")[2])
    if not source:
        return 0
    coverage = [all(value in integer.findall(row[key]) for value in source) for key in ("chosen", "rejected")]
    return int(coverage[0]) - int(coverage[1])


def replace_sources(rows, tokenizer, render, cap):
    by_length = defaultdict(list)
    for index, row in enumerate(rows):
        by_length[(row["source_domain"], len(tokenizer.encode(row["prompt"]).ids))].append(index)
    rotated = {}
    for indices in by_length.values():
        if len(indices) < 2:
            continue
        for index, other in zip(indices, indices[1:] + indices[:1], strict=True):
            if rows[index]["group"] == rows[other]["group"]:
                continue
            variant = {**rows[index], "prompt": rows[other]["prompt"]}
            encodings = tokenizer.encode_batch([render(variant["prompt"], variant[key]) for key in ("chosen", "rejected")])
            if all(len(value.ids) <= cap for value in encodings):
                rotated[index] = variant
    return rotated


def structured_inputs(rows, languages, tokenizer, render, cap):
    formatted = {}
    for index, source in enumerate(rows):
        src, dst = (languages[key] for key in source["source_domain"].split("-"))
        prompt = json.dumps({"text": source["prompt"].partition("\n")[2], "target_language": dst}, ensure_ascii=False)
        row = dict(source, prompt=prompt)
        for side in ("chosen", "rejected"):
            answer = source[side]
            row[side] = json.dumps({"translation": answer, "target_language": dst,
                                    "source_language": src, "brief": answer[:80]}, ensure_ascii=False)
        encodings = tokenizer.encode_batch([render(row["prompt"], row[key]) for key in ("chosen", "rejected")])
        if all(len(value.ids) <= cap for value in encodings):
            formatted[index] = row
    return formatted


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("corpus", "kit", "base", "generic", "candidate", "output"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--alternate-checkpoint", type=Path)
    args = parser.parse_args()
    root = Path(__file__).parent
    check = runpy.run_path(str(root / "check-qa-recovery.py"))
    sources = runpy.run_path(str(root / "prepare-multilingual-translation.py"))
    preferences = runpy.run_path(str(root / "prepare-general-qa-preferences.py"))
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=args.kit, text=True).strip() != check["KIT_REVISION"]:
        raise ValueError("Official kit revision changed")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=args.kit, text=True).strip():
        raise ValueError("Official kit working tree changed")
    manifest, holdout = check["read_frozen"](args.corpus, "holdout")
    _, controls = check["read_frozen"](args.corpus, "numeric-control")
    tokenizer_path = args.base / "tokenizer.json"
    digest = check["digest"]
    if digest(args.base / "model.safetensors") != check["BASE_SHA"] or digest(tokenizer_path) != manifest["tokenizer_sha256"]:
        raise ValueError("Foundation weights or tokenizer changed")

    sys.path.insert(0, str(args.kit.resolve()))
    import torch
    from tokenizers import Tokenizer
    from float_runtime.export_foundation import build_graph_module, peft_feed
    from float_runtime.train_adapter import render

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model, config = build_graph_module(str(args.base.resolve()))
    model = model.to(device)
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    generic, generic_cap = check["package_feed"](args.generic, check["GENERIC_SHA"], "GENERIC",
                                                manifest["tokenizer_sha256"], config.num_hidden_layers)
    candidate, _ = peft_feed(config, args.candidate)
    cap = manifest["max_tokens"]
    shared_cap = min(generic_cap, cap)
    without_source = [dict(row, prompt=row["prompt"].partition("\n")[0]) for row in holdout]
    rotated = replace_sources(holdout, tokenizer, render, shared_cap)
    structured = structured_inputs(holdout, sources["LANGUAGES"], tokenizer, render, shared_cap)
    binding = list(sources["source_binding_pairs"](holdout, preferences, tokenizer.encode_batch, 20))
    summarize = check["summarize"]
    groups = check["matched_groups"](controls)
    binding_groups = check["matched_groups"](binding)
    group_summary = check["group_summary"]
    integer = sources["CONTROL_INTEGER"]
    numbers = [numeric_order(row, integer) for row in holdout]
    control_numbers = [numeric_order(row, integer) for row in controls]
    report = {"runtime": "official Foundation PyTorch graph, float32, unpadded", "device": device,
              "holdout_sha256": manifest["splits"]["holdout"]["sha256"],
              "candidate_checkpoint_sha256": digest(args.candidate / "adapter_model.safetensors"),
              "baseline_longer": summarize(holdout, [int(len(row["chosen"]) > len(row["rejected"]))
                  - int(len(row["chosen"]) < len(row["rejected"])) for row in holdout]),
              "baseline_numeric": summarize(holdout, numbers),
              "baseline_numeric_controls": {**summarize(controls, control_numbers), **group_summary(groups, control_numbers)},
              "models": {}}
    feeds = [("generic_900005", generic, generic_cap), ("candidate", candidate, cap)]
    if args.alternate_checkpoint:
        other, _ = peft_feed(config, args.alternate_checkpoint)
        feeds.append(("alternate", other, cap))
        report["alternate_checkpoint_sha256"] = digest(args.alternate_checkpoint / "adapter_model.safetensors")
    outcomes = {}
    for name, feed, limit in feeds:
        tensors = [item.to(device) for item in feed]

        def score(rows):
            values, truncated = check["score"](model, tokenizer, tensors, rows, limit, device, render)
            if truncated:
                raise ValueError(f"{name} truncated {truncated} inputs")
            return values

        original = score(holdout)
        outcomes[name] = original
        numeric = score(controls)
        bound = score(binding)
        report["models"][name] = {"holdout": summarize(holdout, original),
            "without_source": summarize(without_source, score(without_source)),
            "source_rotation_original": summarize([holdout[i] for i in rotated], [original[i] for i in rotated]),
            "source_rotation": summarize(list(rotated.values()), score(list(rotated.values()))),
            "structured_original": summarize([holdout[i] for i in structured], [original[i] for i in structured]),
            "structured": summarize(list(structured.values()), score(list(structured.values()))),
            "numeric_controls": {**summarize(controls, numeric), **group_summary(groups, numeric)},
            "source_binding": {**summarize(binding, bound), **group_summary(binding_groups, bound)}}
        print(name, json.dumps(report["models"][name]["holdout"]), flush=True)
    report["paired_improvement_over_generic"] = {name: check["paired_improvement"](
        holdout, outcomes[name], outcomes["generic_900005"]) for name in outcomes if name != "generic_900005"}
    with args.output.open("x", encoding="utf-8") as file:
        json.dump(report, file, indent=2)
        file.write("\n")


if __name__ == "__main__":
    main()
