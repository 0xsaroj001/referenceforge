"""Expand the frozen binary review benchmark to Telegraph's four sentiment classes."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import random
import runpy
from xml.etree import ElementTree

from tokenizers import Tokenizer


SOURCES = {
    "mams-train.xml": "26ba39142b28169ebc80408294f4e27493bd1e127c6aa2e85ab4bc750bf8017a",
    "mams-val.xml": "5b7d225e2f9482a3814f15aed04ff8323105171a47d22d9899d871c4e0ba86ca",
    "mams-test.xml": "f1a5f53b785335e9c57a1f82b1415026f821040b9e9662a2e467d47a54f20aa9",
    "tweeteval-train_text.txt": "368f01052ea6fd8ffc408a2a2e6ac9669e31542581a0396ef16591ea26eb98a6",
    "tweeteval-train_labels.txt": "122bfb1732fb6995b0e5c5f726c0ba457c469c3b6e60513007ce5037f23e65d4",
    "tweeteval-val_text.txt": "e5b021e6fc45064c260b09814b803d8f56cada519c4d952d72f43d48a350a964",
    "tweeteval-val_labels.txt": "b4566926c72e2e4e2916c864def94e76c4cdde52446af2c7ba4fc2006e057e51",
    "goemotions-test.tsv": "0587b2dd8b27b97352adbfc3fb083d46005c8946657fdc2b1ca8b1cc7f1f8be4",
    "goemotions-emotions.txt": "45c3ef86782d2a4d7fedcd6d8c111aa0d0e94720689bd164fac94fefb4495a89",
}
LABELS = ("Negative", "Neutral", "Positive", "Mixed")
SCORES = {"Negative": -0.8, "Neutral": 0.0, "Positive": 0.8, "Mixed": 0.0}
SEED = 4482


def mams_rows(raw):
    for index, item in enumerate(ElementTree.fromstring(raw).findall("sentence")):
        polarities = {a.attrib["polarity"] for a in item.findall("aspectTerms/aspectTerm")}
        if {"positive", "negative"} <= polarities:
            yield index, item.findtext("text"), "Mixed"
        elif polarities == {"positive", "neutral"}:
            yield index, item.findtext("text"), "Positive"
        elif polarities == {"negative", "neutral"}:
            yield index, item.findtext("text"), "Negative"


def tweet_rows(raw, split):
    texts = raw[f"tweeteval-{split}_text.txt"].decode().splitlines()
    labels = raw[f"tweeteval-{split}_labels.txt"].decode().splitlines()
    for index, (text, label) in enumerate(zip(texts, labels, strict=True)):
        yield index, text, LABELS[int(label)]


def reddit_rows(raw):
    names = raw["goemotions-emotions.txt"].decode().splitlines()
    positive = {"admiration", "amusement", "approval", "excitement", "gratitude", "joy", "love", "optimism", "pride", "relief"}
    negative = {"anger", "annoyance", "disappointment", "disapproval", "disgust", "fear", "grief", "remorse", "sadness"}
    for row in raw["goemotions-test.tsv"].decode().splitlines():
        phrase, codes, uid = row.rsplit("\t", 2)
        tags = {names[int(code)] for code in codes.split(",")}
        if tags == {"neutral"}:
            yield uid, phrase, "Neutral"
        elif tags <= positive:
            yield uid, phrase, "Positive"
        elif tags <= negative:
            yield uid, phrase, "Negative"


def sample(rows, caps, domain, split, tokenizer, max_tokens, rng, reserved, normalized):
    pool = defaultdict(list)
    for uid, phrase, label in rows:
        phrase = " ".join(phrase.split())
        key = normalized(phrase)
        if label in caps and key not in reserved and 5 <= len(key.split()) <= 35:
            pool[label].append((uid, phrase, key))
    result = []
    for label, quota in caps.items():
        alternatives = [other for other in LABELS if other != label]
        rng.shuffle(pool[label])
        enrolled = 0
        for uid, phrase, key in pool[label]:
            if key in reserved:
                continue
            subject = "Review" if domain == "mams" else "Post"
            instructions = "Classify the overall sentiment conveyed by the text as Positive, Negative, Neutral, or Mixed."
            if domain == "mams" and enrolled % 2:
                instructions += " Use Mixed when some aspects are positive and others negative."
            prompt = f"{instructions}\n{subject}: {phrase}"
            if domain == "reddit":
                rationale = "The judgment is based on the supplied text."
            else:
                rationale = "The text states: " + " ".join(phrase.split()[:9])
            def answer(value):
                return json.dumps({"sentiment": value, "score": SCORES[value], "reason": rationale}, ensure_ascii=False)

            negative = alternatives[enrolled % len(alternatives)]
            chosen, rejected = answer(label), answer(negative)
            if any(len(tokenizer.encode(f"### Task:\n{prompt}\n\n### Answer:\n{reply}").ids) > max_tokens
                   for reply in (chosen, rejected)):
                continue
            result.append({"prompt": prompt, "chosen": chosen, "rejected": rejected,
                           "group": f"{domain}:{split}:{uid}", "source_domain": domain,
                           "negative_type": "label", "gold_label": label})
            reserved.add(key)
            enrolled += 1
            if enrolled == quota:
                break
        if enrolled != quota:
            raise ValueError(f"Insufficient fresh {domain}/{split}/{label}: {enrolled} of {quota}")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("binary", "sources", "tokenizer", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    binary_tool = runpy.run_path(str(Path(__file__).with_name("prepare-sentiment-quality.py")))
    normalized, write_split = (binary_tool[name] for name in ("normalized", "write_split"))
    files = {}
    for filename, expected in SOURCES.items():
        files[filename] = (args.sources / filename).read_bytes()
        if sha256(files[filename]).hexdigest() != expected:
            raise ValueError(f"Source hash mismatch: {filename}")
    manifest = json.loads((args.binary / "manifest.json").read_bytes())
    if sha256(args.tokenizer.read_bytes()).hexdigest() != manifest["tokenizer_sha256"]:
        raise ValueError("Pinned tokenizer changed")
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    rng = random.Random(SEED)
    rows, reserved = {}, set()
    for split, summary in manifest["splits"].items():
        raw = (args.binary / f"{split}.jsonl").read_bytes()
        if sha256(raw).hexdigest() != summary["sha256"]:
            raise ValueError(f"Frozen binary split changed: {split}")
        rows[split] = [json.loads(line) for line in raw.splitlines()]
        reserved.update(normalized(row["prompt"].split("\nReview: ", 1)[1]) for row in rows[split])

    # Reserve fresh held-out sources before constructing training additions.
    config = {
        "holdout": (("mams", mams_rows(files["mams-test.xml"]), {"Positive": 40, "Negative": 40, "Mixed": 48}),
                    ("reddit", reddit_rows(files), {"Positive": 60, "Negative": 60, "Neutral": 60})),
        "validation": (("mams", mams_rows(files["mams-val.xml"]), {"Positive": 30, "Negative": 30, "Mixed": 45}),
                       ("tweet", tweet_rows(files, "val"), {"Positive": 20, "Negative": 20, "Neutral": 45})),
        "train": (("mams", mams_rows(files["mams-train.xml"]), {"Positive": 120, "Negative": 120, "Mixed": 270}),
                  ("tweet", tweet_rows(files, "train"), {"Positive": 90, "Negative": 90, "Neutral": 260})),
    }
    for split, sources in config.items():
        for domain, source_rows, caps in sources:
            rows[split].extend(sample(source_rows, caps, domain, split, tokenizer, manifest["max_tokens"], rng,
                                      reserved, normalized))

    manifest.update(seed=SEED, scope="Four-way sentiment labels with author-labeled source records",
                    binary_holdout_sha256=manifest["splits"]["holdout"]["sha256"], sources={**manifest["sources"], **SOURCES})
    dest = args.out / "SENTIMENT_ANALYSIS"
    dest.mkdir(parents=True, exist_ok=False)
    for split, instances in rows.items():
        rng.shuffle(instances)
        record = write_split(dest / f"{split}.jsonl", instances)
        record["counts_by_domain"] = dict(Counter(row["source_domain"] for row in instances))
        record["counts_by_label"] = dict(Counter(row["gold_label"] if isinstance(row["gold_label"], str)
                                                 else "Positive" if row["gold_label"] else "Negative" for row in instances))
        manifest["splits"][split] = record
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest["splits"]), flush=True)


if __name__ == "__main__":
    main()
