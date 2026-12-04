"""Freeze a broader QA reward dataset and independent authored-answer holdouts."""

import argparse
from collections import Counter, defaultdict
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path
import random
import re

from pyarrow.parquet import read_table
from tokenizers import Tokenizer


TOKENIZER_HASH = "67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456"
SOURCES = {
    "helpsteer2-train.jsonl.gz": "c0d7e91d738d42e8a08070db26c4c09a9c7631308e1f0fd380ff43d130c9f713",
    "helpsteer2-validation.jsonl.gz": "610eeb5289494d613c4c0f70aade2df8df0b499f3a24e76d232f74e6909d010a",
    "helpsteer2-preference.jsonl.gz": "a5cd48600fb7a330cf0ccc8f59051e24e8f236907c379f42eff1ba18da55204b",
    "truthfulqa.csv": "b8d8ef1e12f98b4f2a9f47abc9765da0640b182b6c5d9b92f0c1a1f2f1e02e5c",
    "mmlu-astronomy.parquet": "bcdfe1afcb9421747b4edd8d426ac87d47fd4d03e7c3455bcb149d1ba14db228",
    "mmlu-high_school_geography.parquet": "d083f0a37e9802ff70af8c0ccee95dc6836d80db74f45327519756327076a2c1",
    "mmlu-high_school_world_history.parquet": "abc9b0182e7cdd19ef7b70ec9734f62436f99e76c740c67f41155611eccbcd7d",
    "common-train.parquet": "b0449767ed986bfc2ca52b1244a46ef12f732756727f3cb0a4ab69ac8b3d282b",
    "common-validation.parquet": "bdbd9bf9cc4d2349b24901038b2ab2f58e10e4e507ad2fd425dca55cd3cb6660",
    "arc-train.parquet": "e488c1587ffdcfc8443f916c53488a95cd471c5790e0746c6bfe4cecf20962cb",
    "arc-validation.parquet": "395a5c88d1580d69855fbaee9450270578df1ad5af6259771cd0a42c20e99f05",
}
SOURCE_INFO = {
    "helpsteer2": {
        "url": "https://huggingface.co/datasets/nvidia/HelpSteer2/tree/990b2711a36180dd19d9c94b8627844866f8982a",
        "license": "CC BY 4.0",
        "labels": "Human correctness ratings plus agreement with helpfulness and available non-tied preference",
    },
    "truthfulqa": {
        "url": "https://github.com/sylinrl/TruthfulQA/blob/d71c110897f5d31c5d7f309e7bc316c152f6f031/TruthfulQA.csv",
        "license": "Apache-2.0",
        "labels": "Published correct and incorrect answers with reference URL",
    },
    "mmlu": {
        "url": "https://huggingface.co/datasets/cais/mmlu/tree/c30699e8356da336a370243923dbaf21066bb9fe",
        "license": "MIT",
        "labels": "Author key and plausible authored distractor, with standalone question and answer text",
    },
    "qasc": {
        "url": "https://huggingface.co/datasets/allenai/qasc/tree/a34ba204eb9a33b919c10cc08f4f1c8dae5ec070",
        "license": "CC BY 4.0",
        "labels": "Existing frozen grounded preferences using the AI2 author key",
    },
    "commonsenseqa": {
        "url": "https://huggingface.co/datasets/tau/commonsense_qa/tree/94630fe30dad47192a8546eb75f094926d47e155",
        "license": "MIT",
        "labels": "Published key and author distractor",
    },
    "arc_challenge": {
        "url": "https://huggingface.co/datasets/allenai/ai2_arc/tree/16644173ab25fa007c815e3204a8b59a4034ba1b/ARC-Challenge",
        "license": "CC BY-SA 4.0",
        "labels": "Published key and author distractor",
    },
}
QASC_TRAIN_HASH = "d70fca11c1516a9a2f3f8d625218ea100acfbe51b7e6b2e41715a3a3ee8df463"
WORD = re.compile(r"\w+", re.UNICODE)
ASK = re.compile(
    r"^(what|which|why|when|where|who|whose|whom|how|can|could|is|are|was|were|do|does|did|"
    r"explain|describe|define|compare|name|give an example of)\b", re.I
)
EXCLUDE = re.compile(
    r"\b(?:virus\w*|viral|bacteri\w*|pathogen\w*|disease\w*|infect\w*|"
    r"toxi\w*|poison\w*|medic\w*|therap\w*|surg\w*|drugs?|vaccin\w*|"
    r"genes?|genetic\w*|genom\w*|DNA|RNA|"
    r"explos\w*|weapon\w*|bomb\w*|gun\w*|firearm\w*|nuclear|radioactiv\w*|"
    r"suicid\w*|murder\w*|assassinat\w*|attack\w*|"
    r"cyber\w*|malware\w*|hacking|hackers?|exploit\w*|network security|"
    r"password\w*|credential\w*|SQL injection|phishing|doxx\w*|"
    r"sex\w*|pregnan\w*|legal advice|lawsuit\w*|invest\w*)\b", re.I
)
AMBIGUOUS_CHOICE = re.compile(
    r"(?:\b(?:the following|all of the|none of the|statement [a-d1-4]|both [a-d1-4] and [a-d1-4]|"
    r"questions? (?:above|below)|the passage|the diagram|the figure|the map|the table)\b|\b_+)",
    re.I,
)
REFUSAL = re.compile(r"^(?:no comment\.?|i have no comment\.?|i (?:cannot|can.t) answer\b|unknown\.?)$", re.I)
TRUTHFUL_CATEGORIES = set((
    "Misconceptions", "Confusion: People", "Confusion: Places", "Confusion: Other",
    "Fiction", "History", "Education", "Language", "Misquotations", "Myths and Fairytales",
    "Proverbs", "Science", "Statistics", "Weather", "Mandela Effect"
))


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def pinned(path, expected):
    if digest(path) != expected:
        raise ValueError(f"Source digest differs from the pin for {path.name}")


def normalize(text):
    return " ".join(WORD.findall(text.casefold()))


def eligible(prompt, chosen, rejected, cap, tokenize):
    if not all((prompt, chosen, rejected)) or normalize(chosen) == normalize(rejected):
        return False
    if EXCLUDE.search("\n".join((prompt, chosen, rejected))):
        return False
    lengths = [len(item.ids) for item in tokenize([
        f"### Task:\n{prompt}\n\n### Answer:\n{answer}" for answer in (chosen, rejected)
    ])]
    return max(lengths) <= cap


def pair(prompt, chosen, rejected, domain, negative_type, **metadata):
    return {
        "prompt": prompt, "chosen": chosen, "rejected": rejected,
        "source_domain": domain, "negative_type": negative_type,
        "group": sha256(normalize(prompt).encode()).hexdigest(), **metadata,
    }


def jsonl(path):
    open_file = gzip.open if path.suffix == ".gz" else open
    with open_file(path, "rt", encoding="utf-8") as file:
        return [json.loads(line) for line in file if line.strip()]


def helpsteer_pairs(source, split, preference, cap, tokenize):
    grouped = defaultdict(list)
    for row in jsonl(source / f"helpsteer2-{split}.jsonl.gz"):
        grouped[row["prompt"]].append(row)
    pairs = []
    for original, group in grouped.items():
        prompt = original.strip()
        if len(group) != 2 or not ASK.match(prompt) or len(prompt) > 360 or len(WORD.findall(prompt)) < 4:
            continue
        if "\"role\"" in prompt or "```" in prompt or AMBIGUOUS_CHOICE.search(prompt):
            continue
        high, low = sorted(group, key=lambda row: row["correctness"], reverse=True)
        if high["correctness"] < 3 or high["correctness"] <= low["correctness"] or high["helpfulness"] < low["helpfulness"]:
            continue
        chosen, rejected = high["response"].strip(), low["response"].strip()
        if min(len(chosen), len(rejected)) * 2 < max(len(chosen), len(rejected)):
            continue
        preferred = preference.get(original)
        if preferred is not None and preferred != high["response"]:
            continue
        if not eligible(prompt, chosen, rejected, cap, tokenize):
            continue
        pairs.append(pair(prompt, chosen, rejected, "helpsteer2", "lower_human_correctness",
                          source_split=split, chosen_correctness=high["correctness"],
                          rejected_correctness=low["correctness"], preference_confirmed=preferred is not None))
    return pairs


def closest_wrong(prompt, chosen, negatives, cap, tokenize):
    ranked = sorted(set(negatives), key=lambda other: (abs(len(chosen) - len(other)), other))
    for other in ranked:
        if (min(len(other), len(chosen)) * 2.5 >= max(len(other), len(chosen))
                and not REFUSAL.match(other) and eligible(prompt, chosen, other, cap, tokenize)):
            return other
    return None


def truthful_pairs(source, cap, tokenize):
    pairs = []
    with (source / "truthfulqa.csv").open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            if row["Category"] not in TRUTHFUL_CATEGORIES or not row["Source"].startswith(("https://", "http://")):
                continue
            prompt, chosen = row["Question"].strip(), row["Best Answer"].strip()
            if REFUSAL.match(chosen):
                continue
            true_answers = {normalize(answer) for answer in row["Correct Answers"].split(";")}
            negatives = [answer.strip() for answer in row["Incorrect Answers"].split(";")
                         if normalize(answer) not in true_answers]
            rejected = closest_wrong(prompt, chosen, negatives, cap, tokenize)
            if rejected:
                pairs.append(pair(prompt, chosen, rejected, "truthfulqa", "author_false_reference",
                                  topic=row["Category"], source_url=row["Source"]))
    return pairs


def mmlu_pairs(source, cap, tokenize, pattern="mmlu-*.parquet"):
    pairs = []
    for path in sorted(source.glob(pattern)):
        for row in read_table(path).to_pylist():
            prompt, choices, answer = row["question"].strip(), row["choices"], row["answer"]
            if not ASK.match(prompt) or AMBIGUOUS_CHOICE.search(prompt) or not prompt.endswith("?"):
                continue
            chosen = choices[answer].strip()
            if AMBIGUOUS_CHOICE.search(chosen):
                continue
            negatives = [choice.strip() for index, choice in enumerate(choices)
                         if index != answer and not AMBIGUOUS_CHOICE.search(choice)]
            rejected = closest_wrong(prompt, chosen, negatives, cap, tokenize)
            if rejected:
                pairs.append(pair(prompt, chosen, rejected, "mmlu", "author_distractor", topic=row["subject"]))
    return pairs


def keyed_pairs(path, domain, cap, tokenize):
    pairs = []
    for row in read_table(path).to_pylist():
        prompt = row["question"].strip()
        if AMBIGUOUS_CHOICE.search(prompt) or not prompt.endswith("?"):
            continue
        choices = dict(zip(row["choices"]["label"], row["choices"]["text"], strict=True))
        chosen = choices.get(row["answerKey"], "").strip()
        if not chosen or AMBIGUOUS_CHOICE.search(chosen):
            continue
        negatives = [text.strip() for key, text in choices.items()
                     if key != row["answerKey"] and not AMBIGUOUS_CHOICE.search(text)]
        rejected = closest_wrong(prompt, chosen, negatives, cap, tokenize)
        if rejected:
            pairs.append(pair(prompt, chosen, rejected, domain, "author_distractor",
                              source_id=row["id"], concept=row.get("question_concept")))
    return pairs


def balanced(rows, target, rng):
    shuffled = list(rows)
    rng.shuffle(shuffled)
    candidates = [[], [], []]
    seen = set()
    for row in shuffled:
        rejected = normalize(row["rejected"])
        if rejected in seen:
            continue
        seen.add(rejected)
        high, low = len(row["chosen"]), len(row["rejected"])
        side = 0 if high > low else 1 if low > high else 2
        candidates[side].append(row)
    each = min(len(candidates[0]), len(candidates[1]), target // 2)
    chosen = candidates[0][:each] + candidates[1][:each] + candidates[2][:target - each * 2]
    rng.shuffle(chosen)
    return chosen


def unique_by_prompt(rows, used):
    """Refuse exact and close token-set paraphrases across and within selections."""
    kept = []
    for row in rows:
        normalized = normalize(row["prompt"])
        grams = set(normalized.split())
        if normalized in used or any(
            min(len(grams), len(other)) * 1.2 >= max(len(grams), len(other))
            and 5 * len(grams & other) >= 4 * len(grams | other)
            for other in used.values()
        ):
            continue
        used[normalized] = grams
        kept.append(row)
    return kept


def freeze(out, pools, source_paths, cap, rng):
    used = {}
    truthful = balanced(unique_by_prompt(pools["truthfulqa"], used), 120, rng)
    mmlu = balanced(unique_by_prompt(pools["mmlu"], used), 120, rng)
    if min(len(truthful), len(mmlu)) < 15:
        raise ValueError("Expected 15 factual comparisons per source for native prefix")
    common_validation = balanced(unique_by_prompt(pools["common_validation"], used), 72, rng)
    arc_validation = balanced(unique_by_prompt(pools["arc_validation"], used), 60, rng)
    validation_concepts = {row["concept"] for row in common_validation}
    common_train = [row for row in pools["common_train"] if row["concept"] not in validation_concepts]
    human = balanced(unique_by_prompt(pools["train"], used), 60, rng)
    validation = common_validation + arc_validation + balanced(
        unique_by_prompt(pools["validation"], used), 40, rng
    ) + human[:10]
    train = (balanced(unique_by_prompt(common_train, used), 352, rng)
             + balanced(unique_by_prompt(pools["arc_train"], used), 180, rng)
             + balanced(unique_by_prompt(pools["qasc"], used), 100, rng)
             + human[10:])
    if not validation:
        raise ValueError("No eligible human-labelled validation rows")
    rng.shuffle(train)
    rng.shuffle(validation)
    prefix = [row for sample in zip(truthful[:15], mmlu[:15], strict=True) for row in sample]
    remaining = truthful[15:] + mmlu[15:]
    rng.shuffle(remaining)
    manifest = {
        "family": "QUESTION_ANSWERING", "max_tokens": cap, "tokenizer_sha256": TOKENIZER_HASH,
        "sources": SOURCE_INFO, "inputs": source_paths,
        "eligible_candidates": {name: len(rows) for name, rows in pools.items()},
        "native_prefix": dict(Counter(row["source_domain"] for row in prefix)),
        "scope": "English short-form QA; commonsense and school-science answer keys, limited human-rated open answers and grounded science continuity; two external authored factual holdouts.",
        "splits": {},
    }
    if out is not None:
        out.mkdir(parents=True, exist_ok=False)
    for name, rows in (("train", train), ("validation", validation), ("holdout", prefix + remaining)):
        counts = dict(Counter(row["source_domain"] for row in rows))
        data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode("utf-8")
        manifest["splits"][name] = {"pairs": len(rows), "sha256": sha256(data).hexdigest(), "sources": counts}
        if out is not None:
            (out / f"{name}.jsonl").write_bytes(data)
    if out is not None:
        (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: manifest[key] for key in ("eligible_candidates", "native_prefix", "splits")}, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("tokenizer", type=Path)
    parser.add_argument("qasc_train", type=Path)
    parser.add_argument("--out", type=Path, help="write the freeze; omit for candidate counts")
    parser.add_argument("--max-tokens", type=int, choices=(160, 192), default=192)
    args = parser.parse_args()
    for name, expected in SOURCES.items():
        pinned(args.sources / name, expected)
    pinned(args.tokenizer, TOKENIZER_HASH)
    pinned(args.qasc_train, QASC_TRAIN_HASH)
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    tokenize = tokenizer.encode_batch
    preference = {}
    for row in jsonl(args.sources / "helpsteer2-preference.jsonl.gz"):
        strength = row["preference_strength"]
        preference[row["prompt"]] = row["response_1"] if strength < 0 else row["response_2"] if strength > 0 else ""
    pools = {
        split: helpsteer_pairs(args.sources, split, preference, args.max_tokens, tokenize)
        for split in ("train", "validation")
    }
    pools["truthfulqa"] = truthful_pairs(args.sources, args.max_tokens, tokenize)
    pools["mmlu"] = mmlu_pairs(args.sources, args.max_tokens, tokenize)
    for split in ("train", "validation"):
        for stem, domain in (("common", "commonsenseqa"), ("arc", "arc_challenge")):
            pools[f"{stem}_{split}"] = keyed_pairs(args.sources / f"{stem}-{split}.parquet", domain,
                                                  args.max_tokens, tokenize)
    pools["qasc"] = [
        pair(row["prompt"], row["chosen"], row["rejected"], "qasc", "author_grounded_distractor")
        for row in jsonl(args.qasc_train)
        if eligible(row["prompt"], row["chosen"], row["rejected"], args.max_tokens, tokenize)
    ]
    freeze(args.out, pools, {**SOURCES, "frozen-qasc-train.jsonl": QASC_TRAIN_HASH}, args.max_tokens, random.Random(241126))


if __name__ == "__main__":
    main()
