"""Freeze a larger human-rated QA curriculum and an independent Arena test."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import random
import re
import runpy

from pyarrow.parquet import ParquetFile
from tokenizers import Tokenizer

PPE_URL = "https://huggingface.co/datasets/lmarena-ai/PPE-Human-Preference-V1/tree/e75cdc5d397c86e43d69b78cb4cc39b3b1d996c1"
PPE_SHA = "9b0207046265a83edc2326c512dc82c732ad873e51e9441e1c9820ccd64fbdfa"
OASST_URL = "https://huggingface.co/datasets/OpenAssistant/oasst1/tree/fdf72ae0827c1cda404aff25b6603abec9e3399b"
OASST_PINS = {
    "oasst-train.parquet": "bbfadf5ed1278ba2208c837fdcad865adf65f5df55d80abadab2745db13fcb5e",
    "oasst-validation.parquet": "24002597bb13a7edd42d92f773762f25e285f72c31a70449393d0ded1dc7b416",
}
CAP = 384
IDENTIFIER = re.compile(r"\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:sk|ghp|gho)[-_][a-z0-9_-]{15,}\b", re.I)
REQUEST = re.compile(r"^(?:please\s+)?(?:tell me|list|outline|summari[sz]e|give me)\b", re.I)


def accepted(prompt, a, b, source, api, encode):
    text = "\n".join((prompt, a, b))
    return (
        12 <= len(prompt) <= 650 and len(api["WORD"].findall(prompt)) >= 4
        and (api["ASK"].match(prompt) or REQUEST.match(prompt) or prompt.endswith("?"))
        and min(len(a), len(b)) >= 25 and max(len(a), len(b)) <= 2 * min(len(a), len(b))
        and not api["AMBIGUOUS_CHOICE"].search(prompt)
        and "```" not in text and not source["PRIVACY"].search(text) and not IDENTIFIER.search(text)
        and api["eligible"](prompt, a, b, CAP, encode)
    )


def arena(path, source, api, encode):
    columns = ["question_id", "winner", "prompt", "response_1", "response_2", "language",
               "conv_metadata", "is_code", "is_refusal", "math_prompt"]
    for batch in ParquetFile(path).iter_batches(columns=columns, batch_size=256):
        for row in batch.to_pylist():
            if (row["language"] != "English" or row["winner"] not in ("model_a", "model_b")
                    or row["is_code"] or row["is_refusal"] or row["math_prompt"]
                    or row["conv_metadata"]["turns"] != 1):
                continue
            prompt, a, b = (row[key].strip() for key in ("prompt", "response_1", "response_2"))
            if row["winner"] == "model_b":
                a, b = b, a
            if accepted(prompt, a, b, source, api, encode):
                yield api["pair"](prompt, a, b, "arena_ppe", "human_vote", source_id=row["question_id"])


def annotated(path, source, api, encode):
    for row in source["compressed"](path):
        context, strength = row["context"], row["overall_preference"]
        if (row["language"] != "english" or row["domain"] not in {"general", "stem"}
                or len(context) != 1 or context[0]["role"] != "user" or not strength):
            continue
        votes = [vote for vote in row["individual_preference"] if vote["score"] * strength > 0]
        if len(votes) < 2:
            continue
        if abs(strength) == 1 and (len(votes) < 3 or not any(
            source["REASONS"].search(vote["reasoning"] or "") for vote in votes
        )):
            continue
        prompt = context[0]["content"].strip()
        a, b = (row[key].strip() for key in ("response1", "response2"))
        if strength > 0:
            a, b = b, a
        if accepted(prompt, a, b, source, api, encode):
            yield api["pair"](prompt, a, b, "helpsteer3", "human_consensus", source_split=path.name)


def ranked_replies(path, source, api, encode):
    fields = ["message_id", "parent_id", "text", "role", "lang", "review_result", "deleted",
              "rank", "synthetic", "labels"]
    prompts, replies = {}, defaultdict(list)
    for chunk in ParquetFile(path).iter_batches(columns=fields, batch_size=512):
        for row in chunk.to_pylist():
            if (row["lang"] != "en" or row["deleted"] or not row["review_result"]
                    or row["synthetic"] or row["labels"] is None):
                continue
            labels = dict(zip(row["labels"]["name"], row["labels"]["value"], strict=True))
            if any(labels.get(key, 0) > 0 for key in ("pii", "sexual_content", "violence", "spam")):
                continue
            if row["role"] == "prompter" and row["parent_id"] is None:
                prompts[row["message_id"]] = row["text"].strip()
            if row["role"] == "assistant" and row["rank"] is not None:
                replies[row["parent_id"]].append((row["rank"], row["text"].strip()))
    for key, prompt in prompts.items():
        options = sorted(replies[key])
        if len(options) < 2 or options[0][0] >= options[-1][0]:
            continue
        (_, chosen), (_, rejected) = options[0], options[-1]
        if accepted(prompt, chosen, rejected, source, api, encode):
            yield api["pair"](prompt, chosen, rejected, "oasst1", "human_reply_rank", source_id=key)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("sources", "arena", "oasst", "tokenizer", "output"):
        parser.add_argument(f"--{name}", required=True, type=Path)
    args = parser.parse_args()
    api = runpy.run_path(str(Path(__file__).with_name("prepare-general-qa-preferences.py")))
    source = runpy.run_path(str(Path(__file__).with_name("prepare-open-qa-preferences.py")))
    pins = {name: value for name, value in source["INPUTS"].items() if name.startswith("helpsteer3-")}
    pins.update({name: value for name, value in api["SOURCES"].items() if name.startswith("helpsteer2-")})
    for name, expected in pins.items():
        api["pinned"](args.sources / name, expected)
    api["pinned"](args.arena, PPE_SHA)
    for name, expected in OASST_PINS.items():
        api["pinned"](args.oasst / name, expected)
    api["pinned"](args.tokenizer, api["TOKENIZER_HASH"])
    tok = Tokenizer.from_file(str(args.tokenizer))
    tok.no_padding()
    tok.no_truncation()
    encode = tok.encode_batch
    used = {}
    rng = random.Random(261126)

    def sample(rows, target, label):
        pool = list(rows)
        rng.shuffle(pool)
        usable = api["unique_by_prompt"](pool, used)
        result = api["balanced"](usable, target, rng)
        print(f"{label}: {len(pool)} eligible, {len(result)} selected", flush=True)
        return result

    holdout = sample(arena(args.arena, source, api, encode), 300, "Arena test")
    preference = {}
    for row in source["compressed"](args.sources / "helpsteer2-preference.jsonl.gz"):
        strength = row["preference_strength"]
        preference[row["prompt"]] = row["response_1"] if strength < 0 else row["response_2"] if strength else ""

    def correctness(split):
        rows = api["helpsteer_pairs"](args.sources, split, preference, CAP, encode)
        return (row for row in rows if accepted(row["prompt"], row["chosen"], row["rejected"], source, api, encode))

    validation = sample(annotated(args.sources / "helpsteer3-validation.jsonl.gz", source, api, encode), 100, "HelpSteer3 validation")
    validation += sample(ranked_replies(args.oasst / "oasst-validation.parquet", source, api, encode), 70, "OpenAssistant validation")
    validation += sample(correctness("validation"), 60, "HelpSteer2 validation")
    rng.shuffle(validation)
    train = sample(annotated(args.sources / "helpsteer3-train.jsonl.gz", source, api, encode), 900, "HelpSteer3 training")
    train += sample(correctness("train"), 220, "HelpSteer2 training")
    train += sample(ranked_replies(args.oasst / "oasst-train.parquet", source, api, encode), 350, "OpenAssistant training")
    rng.shuffle(train)
    if len(holdout) < 150 or len(validation) < 55 or len(train) < 700:
        raise ValueError("Insufficient independent human-annotated pairs")
    manifest = {"family": "QUESTION_ANSWERING", "max_tokens": CAP, "tokenizer_sha256": api["TOKENIZER_HASH"],
                "input_sha256": {**pins, **OASST_PINS, "ppe-human.parquet": PPE_SHA}, "splits": {},
                "sources": {name: source["SOURCES"][name] for name in ("helpsteer2", "helpsteer3")} | {"arena_ppe": PPE_URL, "oasst1": OASST_URL},
                "scope": "Single-turn English QA. HelpSteer correctness and consensus and OpenAssistant reply rankings train a scorer tested on independent Arena user preferences."}
    args.output.mkdir(parents=True, exist_ok=False)
    for split, rows in (("train", train), ("validation", validation), ("holdout", holdout)):
        blob = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (args.output / f"{split}.jsonl").write_bytes(blob)
        manifest["splits"][split] = {"pairs": len(rows), "sha256": sha256(blob).hexdigest(),
                                    "sources": dict(Counter(row["source_domain"] for row in rows))}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
