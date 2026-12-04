"""Retokenize a frozen evaluator corpus for Telegraph's MiniCheck foundation."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import random
import runpy

from tokenizers import Tokenizer

TOKENIZER_SHA = "8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4"
FOUNDATION_SHA = "675c4647469e021e184631ad5bf2b68ca518fcdc192100eee439a420a757300c"


def fresh_sentiment(sources, previous_splits, tokenizer, cap, rng):
    directory = Path(__file__).parent
    general = runpy.run_path(str(directory / "prepare-sentiment-general.py"))
    normalized = runpy.run_path(str(directory / "prepare-sentiment-quality.py"))["normalized"]
    raw = {}
    for name in ("mams-test.xml", "goemotions-test.tsv", "goemotions-emotions.txt"):
        raw[name] = (sources / name).read_bytes()
        if sha256(raw[name]).hexdigest() != general["SOURCES"][name]:
            raise ValueError(f"Sentiment source digest changed: {name}")
    reserved = {normalized(row["prompt"].partition("\n")[2].partition(": ")[2])
                for split in previous_splits.values() for row in split}
    previous_words = [set(text.split()) for text in reserved]

    def unseen(rows):
        for uid, text, label in rows:
            words = set(normalized(text).split())
            if not any(20 * min(len(words), len(other)) >= 17 * max(len(words), len(other))
                       and 20 * len(words & other) >= 17 * len(words | other) for other in previous_words):
                yield uid, text, label

    mams = general["sample"](unseen(general["mams_rows"](raw["mams-test.xml"])),
                             {"Positive": 25, "Negative": 25, "Mixed": 18},
                             "mams", "minicheck_fresh", tokenizer, cap, rng, reserved, normalized)
    reddit = general["sample"](unseen(general["reddit_rows"](raw)),
                               {"Positive": 25, "Negative": 25, "Neutral": 50},
                               "reddit", "minicheck_fresh", tokenizer, cap, rng, reserved, normalized)
    rows = mams + reddit
    rng.shuffle(rows)
    return rows, {name: general["SOURCES"][name] for name in raw}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("corpus", "tokenizer", "output"):
        parser.add_argument(f"--{flag}", type=Path, required=True)
    parser.add_argument("--max-tokens", type=int, default=192)
    parser.add_argument("--train-limit", type=int)
    parser.add_argument("--sentiment-pairs-per-class", type=int,
                        help="train on an equal number of explicit Positive, Negative, Neutral and Mixed labels")
    parser.add_argument("--fresh-sentiment-sources", type=Path,
                        help="freeze a class-stratified holdout from unused MAMS and GoEmotions test prompts")
    args = parser.parse_args()
    if not 1 <= args.max_tokens <= 512 or (args.train_limit is not None and args.train_limit < 1):
        parser.error("use a token cap from 1 to 512 and a positive training limit")
    if args.sentiment_pairs_per_class is not None and (args.sentiment_pairs_per_class < 1 or args.train_limit is not None):
        parser.error("use a positive per-class limit in place of --train-limit")
    if args.fresh_sentiment_sources and args.sentiment_pairs_per_class is None:
        parser.error("a fresh sentiment test requires explicit four-class training")
    check = runpy.run_path(str(Path(__file__).with_name("check-qa-recovery.py")))
    if check["digest"](args.tokenizer) != TOKENIZER_SHA:
        raise ValueError("The tokenizer differs from the published MiniCheck release")
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    unknown = tokenizer.token_to_id("[UNK]")
    rng = random.Random(29112026)
    splits = {}
    original = {}
    for split in ("train", "validation", "holdout"):
        source, rows = check["read_frozen"](args.corpus, split)
        original[split] = rows
        accepted, too_long, unknown_tokens = [], 0, 0
        for row in rows:
            inputs = tokenizer.encode_batch([f"### Task:\n{row['prompt']}\n\n### Answer:\n{row[side]}"
                                             for side in ("chosen", "rejected")])
            if any(len(item.ids) > args.max_tokens for item in inputs):
                too_long += 1
                continue
            accepted.append(row)
            unknown_tokens += sum(item.ids.count(unknown) for item in inputs)
        if split == "train" and args.train_limit is not None:
            rng.shuffle(accepted)
            accepted = accepted[:args.train_limit]
        if split == "train" and args.sentiment_pairs_per_class is not None:
            if source["family"] != "SENTIMENT_ANALYSIS":
                raise ValueError("The per-class option requires a sentiment corpus")
            labels = ("Positive", "Negative", "Neutral", "Mixed")
            selected = []
            for label in labels:
                group = [row for row in accepted if row["gold_label"] == label]
                if len(group) < args.sentiment_pairs_per_class:
                    raise ValueError(f"{label} has only {len(group)} complete pairs")
                selected.extend(rng.sample(group, args.sentiment_pairs_per_class))
            rng.shuffle(selected)
            accepted = selected
        if not accepted:
            raise ValueError(f"No complete pairs fit the MiniCheck cap in {split}")
        splits[split] = (accepted, {"original_sha256": source["splits"][split]["sha256"],
                                    "source_pairs": len(rows), "length_excluded": too_long,
                                    "tokenizer_unknown_ids_before_sampling": unknown_tokens})

    if args.fresh_sentiment_sources:
        rows, pinned = fresh_sentiment(args.fresh_sentiment_sources, original, tokenizer, args.max_tokens, rng)
        splits["holdout"] = (rows, {"source_sha256": pinned, "source_pairs": len(rows), "length_excluded": 0,
                                   "earlier_holdout_sha256": source["splits"]["holdout"]["sha256"]})

    args.output.mkdir(parents=True, exist_ok=False)
    manifest = {"family": source["family"], "scope": source["scope"], "max_tokens": args.max_tokens,
                "foundation_sha256": FOUNDATION_SHA, "tokenizer_sha256": TOKENIZER_SHA, "splits": {}}
    if args.sentiment_pairs_per_class is not None:
        manifest["training_pairs_per_sentiment_class"] = args.sentiment_pairs_per_class
    for split, (rows, audit) in splits.items():
        blob = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (args.output / f"{split}.jsonl").write_bytes(blob)
        counts = Counter(row.get("source_domain", "unspecified") for row in rows)
        manifest["splits"][split] = {"pairs": len(rows), "sha256": sha256(blob).hexdigest(),
                                    "source_domains": dict(counts), **audit}
        print(f"{split}: {len(rows)} selected, {audit['length_excluded']} over the {args.max_tokens}-token cap", flush=True)
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
