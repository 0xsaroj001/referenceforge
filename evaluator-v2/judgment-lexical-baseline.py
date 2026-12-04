"""Fit a word-count baseline on the training split and score the frozen pairs."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from math import log
from pathlib import Path
import re


def read(corpus, split, manifest):
    raw = (corpus / f"{split}.jsonl").read_bytes()
    assert sha256(raw).hexdigest() == manifest["splits"][split]["sha256"]
    return [json.loads(line) for line in raw.splitlines()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("--limit", type=int, help="score the first N pairs of the frozen holdout")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    manifest = json.loads((args.corpus / "manifest.json").read_bytes())
    family = manifest["family"]
    source_field, label = {
        "SENTIMENT_ANALYSIS": ("Review: ", "sentiment"),
        "TEXT_CLASSIFICATION": ("Citation context: ", "category"),
    }[family]
    vocab = set()
    counts = defaultdict(Counter)
    classes = Counter()

    def terms(row):
        return re.findall(r"(?u)\b\w[\w'-]*\b", row["prompt"].split("\n" + source_field, 1)[1].casefold())

    for row in read(args.corpus, "train", manifest):
        category = json.loads(row["chosen"])[label]
        words = terms(row)
        vocab.update(words)
        counts[category].update(words)
        classes[category] += 1
    denominators = {c: sum(counter.values()) + len(vocab) for c, counter in counts.items()}

    def score(category, words):
        return log(classes[category] / classes.total()) + sum(
            log((counts[category][word] + 1) / denominators[category])
            for word in words if word in vocab)

    pairs = read(args.corpus, "holdout", manifest)[:args.limit]
    wins = ties = 0
    for row in pairs:
        good, bad = (json.loads(row[key])[label] for key in ("chosen", "rejected"))
        words = terms(row)
        left, right = score(good, words), score(bad, words)
        wins += left > right
        ties += left == right
    print(json.dumps({"family": family, "baseline": "Laplace-smoothed unigram naive Bayes",
                      "holdout_sha256": manifest["splits"]["holdout"]["sha256"],
                      "pairs": len(pairs), "wins": wins, "ties": ties, "accuracy": wins / len(pairs)}, indent=2))


if __name__ == "__main__":
    main()
