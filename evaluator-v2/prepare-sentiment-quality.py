"""Freeze a sentiment benchmark from UCI and the original treebank shipped with GLUE."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import random
import re
from zipfile import ZipFile

from tokenizers import Tokenizer


SST_HASH = "d67e16fb55739c1b32cdce9877596db1c127dc322d93c082281f64057c16deaa"
UCI_HASH = "afc26626d710899948693e1a61405dce197f57ffa719fa1130d346b4cc095343"
TOKENIZER_HASH = "67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456"
SEED = 11231
MAX_TOKENS = 112
FAMILY = "SENTIMENT_ANALYSIS"


def normalized(text):
    return " ".join(re.findall(r"\w+", text.casefold()))


def write_split(path, rows):
    raw = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
    path.write_bytes(raw)
    return {"pairs": len(rows), "sha256": sha256(raw).hexdigest()}


def read_uci(path):
    members = {"amazon": "amazon_cells_labelled.txt", "yelp": "yelp_labelled.txt", "imdb": "imdb_labelled.txt"}
    with ZipFile(path) as archive:
        for domain, member in members.items():
            raw = archive.read("sentiment labelled sentences/" + member)
            for index, line in enumerate(raw.decode("latin-1" if domain == "yelp" else "utf-8").split("\n")):
                if line.strip():
                    phrase, label = line.rsplit("\t", 1)
                    yield domain, index, " ".join(phrase.split()), int(label), None


def read_sst(path):
    with ZipFile(path) as archive:
        def original(name):
            return archive.read(f"SST-2/original/{name}.txt").decode("utf-8", errors="replace").splitlines()

        splits = dict(tuple(line.split(",")) for line in original("datasetSplit")[1:])
        phrase_ids = dict(tuple(line.rsplit("|", 1)) for line in original("dictionary"))
        scores = {key: float(value) for key, value in (line.split("|") for line in original("sentiment_labels")[1:])}
        for line in original("datasetSentences")[1:]:
            uid, phrase = line.split("\t", 1)
            phrase = phrase.replace("-LRB-", "(").replace("-RRB-", ")")
            score = scores.get(phrase_ids.get(phrase))
            if score is not None and (score <= 0.35 or score >= 0.65):
                yield "sst", int(uid), phrase, int(score >= 0.65), {"1": "train", "2": "holdout", "3": "validation"}[splits[uid]]


def make_pair(item, donor, category):
    domain, uid, phrase, label, _ = item
    prompt = ("Classify the overall sentiment conveyed by the review as Positive, Negative, Neutral, or Mixed.\n"
              f"Review: {phrase}")
    def answer(value, score_label, evidence):
        return json.dumps({"sentiment": "Positive" if value else "Negative",
                           "score": 0.8 if score_label else -0.8,
                           "reason": f"The review states: {evidence}"}, ensure_ascii=False)

    chosen = answer(label, label, phrase)
    rejected = {
        "label": lambda: answer(1 - label, 1 - label, phrase),
        "score": lambda: answer(label, 1 - label, phrase),
        "grounding": lambda: answer(label, label, donor[2]),
    }[category]()
    return {"prompt": prompt, "chosen": chosen, "rejected": rejected,
            "group": f"{domain}:{uid}", "source_domain": domain, "negative_type": category,
            "gold_label": label}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("uci", "sst", "tokenizer", "previous", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    for path, expected in ((args.uci, UCI_HASH), (args.sst, SST_HASH), (args.tokenizer, TOKENIZER_HASH)):
        if sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Hash mismatch for {path}")
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    rng = random.Random(SEED)
    previous = {normalized(json.loads(line)["prompt"].split("\nReview: ", 1)[1])
                for split in ("train", "validation", "holdout")
                for line in (args.previous / f"{split}.jsonl").read_bytes().splitlines()}
    previous_train = {normalized(json.loads(line)["prompt"].split("\nReview: ", 1)[1])
                      for line in (args.previous / "train.jsonl").read_bytes().splitlines()}
    buckets = defaultdict(list)
    seen = set()
    caps = {"train": {"amazon": 130, "yelp": 130, "sst": 300},
            "validation": {"amazon": 15, "yelp": 15, "sst": 44},
            "holdout": {"amazon": 24, "yelp": 24, "imdb": 28, "sst": 44}}
    for item in (*read_uci(args.uci), *read_sst(args.sst)):
        domain, _, phrase, label, split = item
        key = normalized(phrase)
        if key in seen or not 4 <= len(key.split()) <= 23:
            continue
        seen.add(key)
        if domain != "sst":
            split = "train" if key in previous_train else "holdout" if domain == "imdb" else "validation" if key in previous else "holdout"
        if split in ("holdout", "validation") and key in previous and domain == "imdb":
            continue
        if split == "holdout" and key in previous:
            continue
        if domain in caps[split]:
            row = make_pair(item, item, "label")
            if all(len(tokenizer.encode(f"### Task:\n{row['prompt']}\n\n### Answer:\n{row[side]}").ids) <= MAX_TOKENS
                   for side in ("chosen", "rejected")):
                buckets[split, domain, label].append(item)

    rows_by_split = defaultdict(list)
    variants = ("label", "label", "label", "label", "score", "grounding")
    for split, domains in caps.items():
        for domain, cap in domains.items():
            pos, neg = (buckets[split, domain, label] for label in (1, 0))
            rng.shuffle(pos)
            rng.shuffle(neg)
            if min(len(pos), len(neg)) < min(cap, 100):
                raise ValueError(f"Insufficient coverage: {split}/{domain}: {len(pos)}, {len(neg)}")
            limit = min(cap, len(pos), len(neg))
            for group in (pos[:limit], neg[:limit]):
                donor_order = sorted(group, key=lambda item: (len(item[2]), item[1]))
                neighbors = {item[1]: donor_order[index ^ 1] for index, item in enumerate(donor_order[:len(group) // 2 * 2])}
                for index, item in enumerate(group):
                    variant = variants[index % len(variants)]
                    donor = neighbors.get(item[1], donor_order[0])
                    row = make_pair(item, donor, variant)
                    if len(tokenizer.encode(f"### Task:\n{row['prompt']}\n\n### Answer:\n{row['rejected']}").ids) > MAX_TOKENS:
                        row = make_pair(item, item, "label")
                    rows_by_split[split].append(row)
    output = args.out / FAMILY
    output.mkdir(parents=True, exist_ok=False)
    manifest = {"family": FAMILY, "seed": SEED, "max_tokens": MAX_TOKENS,
                "tokenizer_sha256": TOKENIZER_HASH, "sources": {"uci": UCI_HASH, "sst": SST_HASH}, "splits": {}}
    for split, rows in rows_by_split.items():
        rng.shuffle(rows)
        manifest["splits"][split] = write_split(output / f"{split}.jsonl", rows)
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest), flush=True)


if __name__ == "__main__":
    main()
