"""Freeze authored QA pairs where both sides exchange labels across questions."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import random
import runpy

from pyarrow.parquet import read_table
from tokenizers import Tokenizer

MMLU = {
    "twin-mmlu-high_school_us_history.parquet": "7e3c242fa3b087b918d30a5202948ed462363ca9de9e65a76970e2c58d5659b7",
    "twin-mmlu-global_facts.parquet": "9e4b5a22ad1cbe5c58c21f6a96fe65bd0dbb05c8295e1db6fc57c9ee7676b6ef",
    "twin-mmlu-prehistory.parquet": "f4cf1e103e6494dd2f77bd1d732b58d8386cc3182346609b7c04353207122a25",
}
CAP = 112


def twin_rows(source, split, api, tokenize, used_prompts, used_answers, rng, limit):
    pair = api["pair"]
    normalize = api["normalize"]
    eligible = api["eligible"]
    ambiguous = api["AMBIGUOUS_CHOICE"]
    options = defaultdict(lambda: defaultdict(list))
    for stem, domain in (("common", "commonsenseqa"), ("arc", "arc_challenge")):
        for row in read_table(source / f"{stem}-{split}.parquet").to_pylist():
            text = row["question"].strip()
            if ambiguous.search(text) or not text.endswith("?") or normalize(text) in used_prompts:
                continue
            choices = dict(zip(row["choices"]["label"], row["choices"]["text"], strict=True))
            good = choices.get(row["answerKey"], "").strip()
            if not good or ambiguous.search(good):
                continue
            for bad in choices.values():
                bad = bad.strip()
                if bad and not ambiguous.search(bad) and eligible(text, good, bad, CAP, tokenize):
                    key = tuple(sorted([good, bad]))
                    options[key][good].append((text, domain, row["id"]))

    keys = [key for key, sides in options.items() if len(sides) == 2]
    rng.shuffle(keys)
    result = []
    for key in keys:
        normalized = {normalize(answer) for answer in key}
        if normalized & used_answers:
            continue
        sides = [options[key][answer] for answer in key]
        candidates = [
            (first, second) for first in sides[0] for second in sides[1]
            if first[1] == second[1] and normalize(first[0]) != normalize(second[0])
            and not {normalize(first[0]), normalize(second[0])} & used_prompts
        ]
        if not candidates:
            continue
        first, second = rng.choice(candidates)
        group = sha256(json.dumps(key).encode()).hexdigest()
        for index, (prompt, domain, identity) in enumerate((first, second)):
            result.append(pair(prompt, key[index], key[1-index], domain, "authored_reversal",
                               source_id=identity, **{"twin_group": group}))
            used_prompts.add(normalize(prompt))
        used_answers.update(normalized)
        if len(result) == limit:
            break
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("sources", "tokenizer", "earlier", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    api = runpy.run_path(str(Path(__file__).with_name("prepare-general-qa-preferences.py")))
    required = {name: digest for name, digest in api["SOURCES"].items()
                if name.startswith(("common-", "arc-")) or name == "truthfulqa.csv"}
    required.update(MMLU)
    for name, expected in required.items():
        api["pinned"](args.sources / name, expected)
    api["pinned"](args.tokenizer, api["TOKENIZER_HASH"])
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    encode = tokenizer.encode_batch
    rng = random.Random(48013)
    earlier_bytes = (args.earlier / "holdout.jsonl").read_bytes()
    sha = sha256(earlier_bytes).hexdigest()
    previous = json.loads((args.earlier / "manifest.json").read_bytes())
    if sha != previous["splits"]["holdout"]["sha256"]:
        raise ValueError("Earlier experiment holdout digest changed")
    used = {api["normalize"](json.loads(line)["prompt"]): set(api["normalize"](json.loads(line)["prompt"]).split())
            for line in earlier_bytes.splitlines()}
    truthful = api["balanced"](api["unique_by_prompt"](api["truthful_pairs"](args.sources, CAP, encode), used), 110, rng)
    mmlu = api["balanced"](api["unique_by_prompt"](
        api["mmlu_pairs"](args.sources, CAP, encode, "twin-mmlu-*.parquet"), used), 110, rng)
    if min(len(truthful), len(mmlu)) < 15:
        raise ValueError("Expected at least 15 previously unseen pairs from each external source")
    used_prompts = set(used)
    used_answers = set()
    validation = twin_rows(args.sources, "validation", api, encode, used_prompts, used_answers, rng, 120)
    train = twin_rows(args.sources, "train", api, encode, used_prompts, used_answers, rng, 416)
    if len(train) < 320 or len(validation) < 60:
        raise ValueError("Too few distinct authored swaps for this experiment")
    rng.shuffle(train)
    rng.shuffle(validation)
    prefix = [item for pair in zip(truthful[:15], mmlu[:15], strict=True) for item in pair]
    remainder = truthful[15:] + mmlu[15:]
    rng.shuffle(remainder)
    manifest = {"family": "QUESTION_ANSWERING", "max_tokens": CAP,
                "tokenizer_sha256": api["TOKENIZER_HASH"], "earlier_holdout_sha256": sha,
                "inputs": required,
                "sources": {key: api["SOURCE_INFO"][key] for key in ("commonsenseqa", "arc_challenge", "truthfulqa", "mmlu")},
                "scope": "Exact authored answer-role reversals for development and novel questions from two external datasets for transfer.",
                "splits": {}}
    args.output.mkdir(parents=True, exist_ok=False)
    for name, rows in (("train", train), ("validation", validation), ("holdout", prefix + remainder)):
        for row in rows:
            if "twin_group" in row:
                row["group"] = row.pop("twin_group")
        data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (args.output / f"{name}.jsonl").write_bytes(data)
        manifest["splits"][name] = {"pairs": len(rows), "sha256": sha256(data).hexdigest(),
                                    "sources": dict(Counter(row["source_domain"] for row in rows))}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest["splits"], indent=2))


if __name__ == "__main__":
    main()
