"""Compare old and new sentiment checkpoints on the same frozen holdout."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from math import log
from pathlib import Path
import random
import re
import sys

from tokenizers import Tokenizer


TWEETEVAL = {
    "test_text.txt": "09a93a55c63fd93f97485ef7302889d7edb4091cd49733aa37da094f0bfa0675",
    "test_labels.txt": "6afb4afe9374d1f983bcf9a7c79b108d0f37fdf020a83f30488309bed215db9d",
}


def review(row):
    return row["prompt"].split("\n", 1)[1].partition(": ")[2]


def gold_label(row):
    label = row["gold_label"]
    return label if isinstance(label, str) else "Positive" if label else "Negative"


def lexical_result(train, test):
    counts = {label: Counter() for label in {gold_label(row) for row in train}}
    def words(row):
        return re.findall(r"\w+", review(row).casefold())

    for row in train:
        counts[gold_label(row)].update(words(row))
    vocabulary = set().union(*(counter for counter in counts.values()))
    total = {label: terms.total() + len(vocabulary) for label, terms in counts.items()}

    def score(row, side):
        answer = json.loads(row[side])
        label = answer["sentiment"]
        score_sign = (answer["score"] > 0) - (answer["score"] < 0)
        valid_sign = score_sign == {"Positive": 1, "Negative": -1, "Neutral": 0, "Mixed": 0}[label]
        evidence = answer["reason"] == "The review states: " + review(row)
        terms = sum(log((counts[label][word] + 1) / total[label]) for word in words(row) if word in vocabulary)
        return (valid_sign, evidence, terms)

    return [score(row, "chosen") > score(row, "rejected") for row in test]


def score_adapter(base, adapter, rows, max_tokens):
    import torch
    from peft import PeftModel
    from transformers import AutoModelForSequenceClassification, AutoTokenizer
    from float_runtime.train_adapter import render

    tokenizer = AutoTokenizer.from_pretrained(str(base), local_files_only=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = AutoModelForSequenceClassification.from_pretrained(
        str(base), num_labels=1, torch_dtype=torch.float32, attn_implementation="eager", local_files_only=True)
    model = PeftModel.from_pretrained(model, str(adapter), is_trainable=False, local_files_only=True).to(device).eval()
    wins = []
    with torch.inference_mode():
        for offset in range(0, len(rows), 4):
            batch = [render(row["prompt"], row[side]) for row in rows[offset:offset + 4] for side in ("chosen", "rejected")]
            features = tokenizer(batch, truncation=True, max_length=max_tokens, padding=True, return_tensors="pt").to(device)
            scores = model(**features).logits.flatten().cpu().tolist()
            wins.extend(a > b for a, b in zip(scores[::2], scores[1::2]))
    return wins


def summary(rows, wins):
    def result(selection):
        return {"wins": sum(selection), "pairs": len(selection), "accuracy": sum(selection) / len(selection)}

    report = {"overall": result(wins), **{key: {
        item: result([win for row, win in zip(rows, wins) if row[key] == item])
        for item in sorted({row[key] for row in rows})} for key in ("source_domain", "negative_type")}}
    if all("gold_label" in row for row in rows):
        report["gold_label"] = {label: result([win for row, win in zip(rows, wins) if gold_label(row) == label])
                                for label in sorted({gold_label(row) for row in rows})}
        for key, domains in (("fresh_transfer", {"mams", "reddit"}), ("fresh_reddit", {"reddit"}), ("mams_heldout", {"mams"})):
            fresh = [(row, win) for row, win in zip(rows, wins) if row["source_domain"] in domains]
            if fresh:
                report[key] = result([win for _, win in fresh])
                report[key]["gold_label"] = {label: result([win for row, win in fresh if gold_label(row) == label])
                                              for label in sorted({gold_label(row) for row, _ in fresh})}
    return report


def unseen_social(path, tokenizer_path, max_tokens):
    source = {}
    for name, pinned in TWEETEVAL.items():
        raw = (path / f"tweeteval-{name}").read_bytes()
        if sha256(raw).hexdigest() != pinned:
            raise ValueError(f"TweetEval source changed: {name}")
        source[name] = raw.decode().splitlines()
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    labels = ("Negative", "Neutral", "Positive")
    candidates = {label: json.dumps({"sentiment": label, "score": rate,
                                     "reason": "The judgment is based on the supplied text."})
                  for label, rate in zip(labels, (-0.8, 0.0, 0.8))}
    buckets = {label: [] for label in labels}
    for index, (phrase, mark) in enumerate(zip(source["test_text.txt"], source["test_labels.txt"], strict=True)):
        prompt = ("Classify the overall sentiment conveyed by this social media post as Positive, Negative, Neutral, or Mixed.\n"
                  f"Post: {phrase}")
        if all(len(tokenizer.encode(f"### Task:\n{prompt}\n\n### Answer:\n{answer}").ids) <= max_tokens
               for answer in candidates.values()):
            buckets[labels[int(mark)]].append((index, prompt))
    rows = []
    rng = random.Random(12873)
    for label, pool in buckets.items():
        alternates = [other for other in labels if other != label]
        for index, (source_id, prompt) in enumerate(rng.sample(pool, 60)):
            rows.append({"prompt": prompt, "chosen": candidates[label], "rejected": candidates[alternates[index % 2]],
                         "group": f"tweeteval-test:{source_id}", "source_domain": "social", "negative_type": label})
    return rows


def paired_result(differences):
    rng = random.Random(1985)
    deltas = sorted(sum(rng.choices(differences, k=len(differences))) / len(differences) for _ in range(2000))
    return {"delta": sum(differences) / len(differences),
            "new_wins_old_loses": differences.count(1), "old_wins_new_loses": differences.count(-1),
            "bootstrap_95_interval": [deltas[50], deltas[1949]]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for item in ("kit", "base", "corpus", "previous", "candidate"):
        parser.add_argument("--" + item, type=Path, required=True)
    parser.add_argument("--baseline-only", action="store_true")
    parser.add_argument("--tweet-eval", type=Path, help="directory with the pinned diagnostic test files")
    args = parser.parse_args()
    sys.path.insert(0, str(args.kit.resolve()))
    manifest = json.loads((args.corpus / "manifest.json").read_bytes())
    splits = {}
    for name in ("train", "holdout"):
        raw = (args.corpus / f"{name}.jsonl").read_bytes()
        if sha256(raw).hexdigest() != manifest["splits"][name]["sha256"]:
            raise ValueError(f"Frozen {name} changed")
        splits[name] = [json.loads(line) for line in raw.splitlines()]
    holdout = splits["holdout"]
    rows = [dict(row) for row in holdout if row["negative_type"] == "label"]
    for row in rows:
        for side in ("chosen", "rejected"):
            answer = json.loads(row[side])
            answer["reason"] = "The judgment is based on the supplied text."
            row[side] = json.dumps(answer)
    result = {"holdout_sha256": manifest["splits"]["holdout"]["sha256"],
              "lexical_plus_answer_integrity": summary(holdout, lexical_result(splits["train"], holdout))}
    if not args.baseline_only:
        social = unseen_social(args.tweet_eval, args.base / "tokenizer.json", manifest["max_tokens"]) if args.tweet_eval else []
        if social:
            result["social_diagnostic_sha256"] = sha256(json.dumps(social).encode()).hexdigest()
        wins = {}
        for name in ("previous", "candidate"):
            outcomes = score_adapter(args.base, getattr(args, name), holdout + rows + social, manifest["max_tokens"])
            wins[name] = outcomes[:len(holdout)]
            result[name] = summary(holdout, wins[name])
            generic_end = len(holdout) + len(rows)
            result[name]["identical_generic_rationale"] = summary(rows, outcomes[len(holdout):generic_end])["overall"]
            if social:
                result[name]["unseen_social_diagnostic"] = summary(social, outcomes[generic_end:])
        differences = [int(new) - int(old) for old, new in zip(wins["previous"], wins["candidate"])]
        result["paired_improvement"] = paired_result(differences)
        fresh = [delta for row, delta in zip(holdout, differences) if row["source_domain"] in {"mams", "reddit"}]
        if fresh:
            result["paired_fresh_improvement"] = paired_result(fresh)
    print(json.dumps(result, indent=2), flush=True)


if __name__ == "__main__":
    main()
