"""Freeze matched QA preferences from Stanford SQuAD 2.0 (CC BY-SA 4.0)."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from itertools import combinations, product
import json
from pathlib import Path
import random
import re
from unicodedata import normalize

from tokenizers import Tokenizer


SOURCE_SHA = {
    "train": "68dcfbb971bd3e96d5b46c7177b16c1a4e7d4bdef19fb204502738552dede002",
    "dev": "80a5225e94905956a6446d296ca1093975c4d3b3260f1d6c8f68bc2ab77182d8",
}
TOKENIZER_SHA = "67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456"
SEED = 71123
MAX_TOKENS = 160
COUNTS = {"train": 1024, "validation": 144, "holdout": 200}
SOURCE = "https://rajpurkar.github.io/SQuAD-explorer/dataset/"


def compact(text):
    return " ".join(normalize("NFC", text).split())


def checked_file(path, expected_sha):
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != expected_sha:
        raise ValueError(f"Source digest changed: {path}")
    return raw


def title_partition(article, source):
    if source == "dev":
        return "holdout"
    bucket = int(sha256(article.encode()).hexdigest()[:8], 16) % 5
    return "validation" if bucket == 0 else "train"


def matches(paragraph):
    answerable, impossible = defaultdict(dict), defaultdict(dict)
    context = compact(paragraph["context"])
    for item in paragraph["qas"]:
        field, table = ("plausible_answers", impossible) if item["is_impossible"] else ("answers", answerable)
        for span in item.get(field, []):
            text = compact(span["text"])
            if 2 <= len(text) <= 48 and text.casefold() in context.casefold():
                table[text][item["id"]] = item
    for span in sorted(answerable.keys() & impossible.keys()):
        for supported, unsupported in product(answerable[span].values(), impossible[span].values()):
            if compact(supported["question"]).casefold() != compact(unsupported["question"]).casefold():
                yield context, span, supported, unsupported


def preferences(match, title):
    context, span, supported, unsupported = match
    answer = f'Supported answer: "{span}".'
    abstain = f'Insufficient evidence for "{span}".'
    for item, chosen, rejected in ((supported, answer, abstain), (unsupported, abstain, answer)):
        question = compact(item["question"])
        yield {
            "prompt": f"Use only this passage: {context}\nQuestion: {question}",
            "chosen": chosen,
            "rejected": rejected,
            "article": title,
            "qid": item["id"],
            "span": span,
            "answerable": not item["is_impossible"],
            "context": context,
            "question": question,
        }


def freeze(sources, tokenizer_path, dest):
    checked_file(tokenizer_path, TOKENIZER_SHA)
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    rng = random.Random(SEED)
    buckets = defaultdict(list)
    article_sources = {}
    for source, expected_sha in SOURCE_SHA.items():
        raw = checked_file(sources / f"{source}-v2.0.json", expected_sha)
        for article in json.loads(raw)["data"]:
            title = compact(article["title"])
            if title in article_sources and article_sources[title] != source:
                raise ValueError(f"Official source article overlaps: {title}")
            article_sources[title] = source
            for p in article["paragraphs"]:
                if len(tokenizer.encode(compact(p["context"])).ids) >= MAX_TOKENS:
                    continue
                for match in matches(p):
                    rows = list(preferences(match, title))
                    inputs = [f"### Task:\n{r['prompt']}\n\n### Answer:\n{r[side]}"
                              for r in rows for side in ("chosen", "rejected")]
                    if max(len(e.ids) for e in tokenizer.encode_batch(inputs)) <= MAX_TOKENS:
                        buckets[title_partition(title, source)].append(rows)
    report = {
        "family": "QUESTION_ANSWERING", "seed": SEED, "max_tokens": MAX_TOKENS,
        "tokenizer_sha256": TOKENIZER_SHA, "sources": SOURCE_SHA, "source_url": SOURCE,
        "license": "CC BY-SA 4.0", "splits": {},
    }
    selected, used_spans, used_qids = {}, set(), set()
    for split in ("holdout", "validation", "train"):
        pool = buckets[split]
        rng.shuffle(pool)
        keep = []
        article_counts = Counter()
        for rows in pool:
            title, span = rows[0]["article"], rows[0]["span"].casefold()
            qids = {row["qid"] for row in rows}
            if article_counts[title] >= 24 or span in used_spans or used_qids.intersection(qids):
                continue
            keep.extend(rows)
            article_counts[title] += 2
            used_spans.add(span)
            used_qids.update(qids)
            if len(keep) == COUNTS[split]:
                break
        if len(keep) != COUNTS[split]:
            raise ValueError(f"Only {len(keep)} matching {split} rows after filtering {len(pool)} candidate pairs")
        rng.shuffle(keep)
        selected[split] = keep
        assert sum(row["answerable"] for row in keep) == len(keep) // 2
    for first, second in combinations(selected, 2):
        for field in ("article", "span", "qid", "prompt", "context", "question"):
            first_values = {row[field].casefold() for row in selected[first]}
            if first_values.intersection(row[field].casefold() for row in selected[second]):
                raise ValueError(f"{field} overlap between {first} and {second}")
    dest.mkdir(parents=True, exist_ok=False)
    for split, rows in selected.items():
        raw = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in rows)
        (dest / f"{split}.jsonl").write_bytes(raw)
        report["splits"][split] = {"pairs": len(rows), "sha256": sha256(raw).hexdigest(),
                                    "articles": len({row["article"] for row in rows})}
    (dest / "manifest.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, required=True)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    freeze(args.sources, args.tokenizer, args.out)
