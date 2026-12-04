"""Freeze human preference pairs from independently released open-answer datasets."""

import argparse
from collections import Counter
import gzip
from hashlib import file_digest, sha256
import json
from pathlib import Path
import random
import re
import runpy

from pyarrow.parquet import ParquetFile
from tokenizers import Tokenizer

INPUTS = {
    "helpsteer3-train.jsonl.gz": "32b52e1d378f8dab1e4c9ae549da49a5d6fc0875aeafe3f9139e6053beb906bb",
    "helpsteer3-validation.jsonl.gz": "cd0d8b6efd7869a44c1b5ff91701232062555829b3c838abfd770d7dab6c7861",
    "webgpt.parquet": "16fa91a6bfa3aad2b336c0eb484ae15c39f97dfd7cba90f425bc124feae70f3a",
    "hh-helpful-test.jsonl.gz": "8be3fc1a13b27901631696f2be6f184c799f1baeaf145f53ac5db24960adc37b",
}
SOURCES = {
    "helpsteer3": "https://huggingface.co/datasets/nvidia/HelpSteer3/tree/f6d145777bcbde96137596340fab89793acd1031/preference",
    "helpsteer2": "https://huggingface.co/datasets/nvidia/HelpSteer2/tree/990b2711a36180dd19d9c94b8627844866f8982a",
    "webgpt": "https://huggingface.co/datasets/openai/webgpt_comparisons/tree/8193c7bffcb63ae55b88bd85647be4b77ca8cab2",
    "hh_helpful": "https://huggingface.co/datasets/Anthropic/hh-rlhf/tree/09be8c5bbc57cb3887f3a9732ad6aa7ec602a1fa/helpful-base",
}
REASONS = re.compile(r"\b(?:correct\w*|incorrect\w*|accurac\w*|inaccurat\w*|accurate\w*|"
                     r"factual\w*|wrong\w*|mislead\w*|misunderst\w*|irrelevan\w*|incomplete|"
                     r"directly answers|addresses the question)\b", re.I)
PRIVACY = re.compile(r"\b(?:street address|home address|phone number|email address|credit card|"
                      r"social security number|stalk\w*|steal\w*|theft|fraud\w*|"
                      r"weapon\w*|how to break into)\b", re.I)
CITATION = re.compile(r"\[\d+\]")
TURN = re.compile(r"^\s*Human:\s*(.+?)\n\nAssistant:\s*(.+?)\s*$", re.S)


def compressed(path):
    with gzip.open(path, "rt", encoding="utf-8") as file:
        for line in file:
            yield json.loads(line)


def admissible(prompt, first, second, cap, encode, api):
    if not api["ASK"].match(prompt) or not 12 <= len(prompt) <= 600:
        return False
    if min(len(first), len(second)) < 25 or max(len(first), len(second)) > 2 * min(len(first), len(second)):
        return False
    if "```" in (prompt + first + second) or PRIVACY.search("\n".join((prompt, first, second))):
        return False
    return api["eligible"](prompt, first, second, cap, encode)


def helpsteer(path, cap, encode, api):
    for row in compressed(path):
        if row["domain"] not in {"general", "stem"} or len(row["context"]) != 1:
            continue
        if row["context"][0]["role"] != "user" or not row["overall_preference"]:
            continue
        positive = row["overall_preference"] > 0
        votes = [item for item in row["individual_preference"]
                 if item["score"] and (item["score"] > 0) == positive]
        if len(votes) < 2 or not any(REASONS.search(item["reasoning"] or "") for item in votes):
            continue
        prompt = row["context"][0]["content"].strip()
        keys = ("response2", "response1") if positive else ("response1", "response2")
        chosen, rejected = (row[key].strip() for key in keys)
        if admissible(prompt, chosen, rejected, cap, encode, api):
            yield api["pair"](prompt, chosen, rejected, "helpsteer3", "human_preference",
                              source_domain_detail=row["domain"], source_split=path.name)


def webgpt(path, cap, encode, api):
    columns = ["question", "answer_0", "answer_1", "score_0", "score_1"]
    for chunk in ParquetFile(path).iter_batches(columns=columns, batch_size=256):
        for row in chunk.to_pylist():
            if row["score_0"] == row["score_1"]:
                continue
            winner = int(row["score_1"] > row["score_0"])
            chosen = row[f"answer_{winner}"].strip()
            rejected = row[f"answer_{1-winner}"].strip()
            if abs(len(CITATION.findall(chosen)) - len(CITATION.findall(rejected))) > 1:
                continue
            prompt = row["question"]["full_text"].strip()
            if admissible(prompt, chosen, rejected, cap, encode, api):
                yield api["pair"](prompt, chosen, rejected, "webgpt", "human_preference",
                                  source_id=row["question"]["id"], source_domain_detail=row["question"]["dataset"])


def helpful(path, cap, encode, api):
    for row in compressed(path):
        selected, other = (TURN.fullmatch(row[side]) for side in ("chosen", "rejected"))
        if not selected or not other or selected[1] != other[1]:
            continue
        prompt = selected[1].strip()
        chosen, rejected = selected[2].strip(), other[2].strip()
        if any(item in "\n".join((prompt, chosen, rejected)) for item in ("\n\nHuman:", "\n\nAssistant:")):
            continue
        if admissible(prompt, chosen, rejected, cap, encode, api):
            yield api["pair"](prompt, chosen, rejected, "hh_helpful", "human_preference")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("sources", "tokenizer"):
        parser.add_argument("--" + flag, required=True, type=Path)
    parser.add_argument("--cap", type=int, choices=(192, 256, 320), default=256)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    api = runpy.run_path(str(Path(__file__).with_name("prepare-general-qa-preferences.py")))
    exact_inputs = {**INPUTS, **{key: value for key, value in api["SOURCES"].items() if key.startswith("helpsteer2-")}}
    for name, expected in exact_inputs.items():
        with (args.sources / name).open("rb") as file:
            if file_digest(file, "sha256").hexdigest() != expected:
                raise ValueError(f"Input digest mismatch: {name}")
    api["pinned"](args.tokenizer, api["TOKENIZER_HASH"])
    tok = Tokenizer.from_file(str(args.tokenizer))
    tok.no_padding()
    tok.no_truncation()
    encode = tok.encode_batch
    inputs = [
        ("webgpt", webgpt, "webgpt.parquet"),
        ("hh_helpful", helpful, "hh-helpful-test.jsonl.gz"),
        ("val", helpsteer, "helpsteer3-validation.jsonl.gz"),
        ("train", helpsteer, "helpsteer3-train.jsonl.gz"),
    ]
    rng = random.Random(11924)
    used = {}
    pools = {}
    for label, load, name in inputs:
        rows = list(load(args.sources / name, args.cap, encode, api))
        rng.shuffle(rows)
        pools[label] = api["unique_by_prompt"](rows, used)
        print(f"{label}: {len(rows)} eligible, {len(pools[label])} distinct", flush=True)
    earlier_preferences = {}
    for row in compressed(args.sources / "helpsteer2-preference.jsonl.gz"):
        strength = row["preference_strength"]
        earlier_preferences[row["prompt"]] = row["response_1"] if strength < 0 else row["response_2"] if strength > 0 else ""
    earlier = api["helpsteer_pairs"](args.sources, "train", earlier_preferences, args.cap, encode)
    rng.shuffle(earlier)
    pools["human_correctness"] = api["unique_by_prompt"](earlier, used)
    print(f"helpsteer2: {len(earlier)} eligible, {len(pools['human_correctness'])} distinct", flush=True)
    left = api["balanced"](pools["webgpt"], 130, rng)
    right = api["balanced"](pools["hh_helpful"], 100, rng)
    val = api["balanced"](pools["val"], 96, rng)
    train = api["balanced"](pools["train"], 440, rng) + api["balanced"](pools["human_correctness"], 192, rng)
    rng.shuffle(train)
    if len(val) < 72 and len(train) >= 290:
        needed = 72 - len(val)
        val.extend(train[:needed])
        train = train[needed:]
    print(json.dumps({"train": len(train), "validation": len(val), "webgpt": len(left), "hh_helpful": len(right)}), flush=True)
    if args.output is None:
        return
    if len(train) < 240 or len(val) < 50 or min(len(left), len(right)) < 30:
        raise ValueError("Too few distinct, complete and length-balanced pairs")
    prefix = [row for pair in zip(left[:15], right[:15], strict=True) for row in pair]
    rest = left[15:] + right[15:]
    rng.shuffle(rest)
    manifest = {"family": "QUESTION_ANSWERING", "tokenizer_sha256": api["TOKENIZER_HASH"],
                "max_tokens": args.cap, "input_sha256": exact_inputs, "sources": SOURCES,
                "scope": "Single-turn English open answers ranked by human annotators. Preferences can reflect correctness, relevance and completeness.",
                "splits": {}}
    args.output.mkdir(parents=True, exist_ok=False)
    for name, rows in (("train", train), ("validation", val), ("holdout", prefix + rest)):
        blob = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (args.output / f"{name}.jsonl").write_bytes(blob)
        manifest["splits"][name] = {"pairs": len(rows), "sha256": sha256(blob).hexdigest(),
                                    "sources": dict(Counter(row["source_domain"] for row in rows))}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
