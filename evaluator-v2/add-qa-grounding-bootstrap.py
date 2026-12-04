"""Add easier same-question, cross-passage preferences to the frozen QA training split."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import random
import re
import runpy

from tokenizers import Tokenizer


SEED = 71124
BOOTSTRAP_PAIRS = 512
COMMON = set("a an and are as at by did do does for from had has have how in is it its of on or than that "
             "the their this to was were what when where which who will with".split())


def terms(text):
    return set(re.findall(r"\w+", text.casefold())) - COMMON


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for label in ("corpus", "source", "tokenizer", "out"):
        parser.add_argument("--" + label, required=True, type=Path)
    args = parser.parse_args()
    original = runpy.run_path(str(Path(__file__).with_name("prepare-qa-grounding-pairs.py")))
    compact = original["compact"]
    checked_file = original["checked_file"]
    checked_file(args.tokenizer, original["TOKENIZER_SHA"])
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    manifest = json.loads((args.corpus / "manifest.json").read_bytes())
    split_data = {split: checked_file(args.corpus / f"{split}.jsonl", details["sha256"])
                  for split, details in manifest["splits"].items()}
    frozen = [json.loads(line) for raw in split_data.values() for line in raw.splitlines()]
    reserved = {field: {row[field].casefold() for row in frozen} for field in ("qid", "span", "context", "question")}
    held_articles = {json.loads(line)["article"] for split in ("validation", "holdout")
                     for line in split_data[split].splitlines()}
    train = [json.loads(line) for line in split_data["train"].splitlines()]
    rng = random.Random(SEED)
    available = []
    articles = json.loads(checked_file(args.source, original["SOURCE_SHA"]["train"]))["data"]
    for article in articles:
        title = compact(article["title"])
        if title in held_articles or original["title_partition"](title, "train") != "train":
            continue
        for paragraph in article["paragraphs"]:
            context = compact(paragraph["context"])
            if context.casefold() in reserved["context"] or not 35 <= len(tokenizer.encode(context).ids) <= 110:
                continue
            available.append((title, context, terms(context), paragraph["qas"]))
    rng.shuffle(available)
    accepted = []
    article_counts = Counter()
    for title, context, _, questions in available:
        if context.casefold() in reserved["context"] or article_counts[title] >= 12:
            continue
        for item in questions:
            if item["is_impossible"] or item["id"] in reserved["qid"]:
                continue
            question = compact(item["question"])
            keywords = terms(question)
            span = compact(item["answers"][0]["text"])
            if (question.casefold() in reserved["question"] or len(keywords) < 2 or len(span) < 4
                    or len(span) > 48 or span.casefold() in reserved["span"]):
                continue
            distractor = next(((other_title, other_context) for other_title, other_context, other_terms, _
                               in rng.sample(available, min(40, len(available)))
                               if other_title != title and other_context.casefold() not in reserved["context"]
                               and not keywords.intersection(other_terms) and span.casefold() not in other_context.casefold()), None)
            if distractor is None:
                continue
            other_title, other_context = distractor
            alternate = dict(item, is_impossible=True, id=item["id"] + "-unrelated-passage")
            positive, _ = original["preferences"]((context, span, item, alternate), title)
            _, negative = original["preferences"]((other_context, span, item, alternate), other_title)
            rows = positive, negative
            inputs = [f"### Task:\n{r['prompt']}\n\n### Answer:\n{r[side]}"
                      for r in rows for side in ("chosen", "rejected")]
            if max(len(e.ids) for e in tokenizer.encode_batch(inputs)) > manifest["max_tokens"]:
                continue
            accepted.extend(rows)
            article_counts[title] += 1
            for row in rows:
                for field in reserved:
                    reserved[field].add(row[field].casefold())
            break
        if len(accepted) >= BOOTSTRAP_PAIRS:
            break
    if len(accepted) != BOOTSTRAP_PAIRS:
        raise ValueError(f"Expected {BOOTSTRAP_PAIRS} bootstrap preferences, got {len(accepted)}")
    train.extend(accepted)
    rng.shuffle(train)
    raw = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in train)
    manifest["bootstrap"] = {"seed": SEED, "pairs": len(accepted), "method": "same question with unrelated train-only paragraph"}
    manifest["splits"]["train"] = {"pairs": len(train), "sha256": sha256(raw).hexdigest(),
                                  "articles": len({row["article"] for row in train})}
    split_data["train"] = raw
    args.out.mkdir(parents=True, exist_ok=False)
    for split, data in split_data.items():
        (args.out / f"{split}.jsonl").write_bytes(data)
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
