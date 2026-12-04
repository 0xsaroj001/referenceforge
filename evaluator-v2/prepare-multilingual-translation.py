"""Freeze document-disjoint translation preferences from professional WMT MQM ratings."""

import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import random
import re
import runpy
from statistics import mean

from tokenizers import Tokenizer

CAP = 192
WMT = "https://github.com/google/wmt-mqm-human-evaluation/tree/29acd6999aaea3586378c9dcb58d8cc4820cede3"
SOURCES = {
    "mqm-2020.tsv": ("train", "en-de", 320, 2, "22acb4d5cc4dc0d8f2683e9251c179c917ae8589d71b1945d755c46d88d345e3"),
    "mqm-2022.tsv": ("train", "en-de", 240, 1, "82acffc68ab61a5efeb98f7e09fec45bf49d9aaafba72c9b4cf378b7ec5dee85"),
    "wmt22-zhen.tsv": ("train", "zh-en", 320, 1, "f7905f799c47a9a2510996dac62d1fa9ce0a5d74e772bfff4029febd58f5cad0"),
    "wmt22-enru.tsv": ("train", "en-ru", 200, 1, "3f50f6f0356c4b2624cf5ccd5982268b9c1afbbb229e045f5b13f2fd886b00b8"),
    "mqm-2021.tsv": ("validation", "en-de", 90, 1, "122241f466e995eaf1bd0047ed0540e7fb676e48ca1bfa0afe6a9f8867334b03"),
    "wmt21-zhen.tsv": ("validation", "zh-en", 90, 1, "78c79128752881f5ce2b6256a04e4412eafd843c4ea6a583423b00facc1f68bd"),
    "wmt23-zhen.tsv": ("holdout", "zh-en", 100, 1, "d368e6bd77e00c469ecf92a6f56bf07320ed2fd951661e61580bd8d49708603f"),
    "wmt24-ende.tsv": ("holdout", "en-de", 100, 1, "4ae6c64ea3aad4a5286bf70c19c61c9d39ef2cc2da68637b26f1f91454498c20"),
    "wmt24-enes.tsv": ("holdout", "en-es", 100, 1, "9e29aa0af6f8367ab615d6ad363145ad66a036d09decd301ec2a27827f3fa9d3"),
}
LANGUAGES = {"en": "English", "de": "German", "zh": "Chinese", "ru": "Russian", "es": "Spanish"}
SPAN = re.compile(r"</?v>", re.I)
SEVERITY = {"critical": 25, "major": 5, "minor": 1, "neutral": 0, "no-error": 0}
FLAT_FIDELITY = {"mistranslation", "wrong_term", "untranslated", "addition", "wrong_named_entity",
                 "mt_hallucination", "omission", "do_not_translate"}
CONTROL_INTEGER = re.compile(r"(?<![0-9.,])(?:[1-9][0-9]{1,3})(?![0-9]|[.,][0-9])")


def clean(text):
    return " ".join(SPAN.sub("", text).split())


def instruction(direction):
    a, b = (LANGUAGES[code] for code in direction.split("-"))
    return f"Translate the {a} text into {b}."


def read_annotations(path):
    documents = defaultdict(lambda: defaultdict(dict))
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE):
            system = row["system"]
            if not system or system.lower().startswith(("human", "ref")):
                continue
            source, target = (clean(row[key]) for key in ("source", "target"))
            if not source or not target:
                continue
            key = (row["doc"], row.get("seg_id") or row["globalSegId"], source)
            cost = SEVERITY.get(row["severity"].casefold())
            category = row["category"].casefold()
            if cost is None:
                continue
            if "non-translation" in category:
                cost = 25
            if cost == 1 and category == "fluency/punctuation":
                cost = 0.1
            fidelity = cost == 5 and (category.startswith(("accuracy", "terminology")) or category in FLAT_FIDELITY)
            ratings = documents[key][(system, target)]
            penalty, old_fidelity, unusable = ratings.get(row["rater"], (0, False, False))
            ratings[row["rater"]] = penalty + cost, old_fidelity or fidelity, unusable or cost == 25
    return documents


def strong_preference(a, b, required):
    common = a.keys() & b.keys()
    if len(common) < required or any(a[r][2] or b[r][2] for r in common):
        return None
    costs = mean(a[r][0] for r in common), mean(b[r][0] for r in common)
    first_wins = costs[0] < costs[1]
    chosen, rejected = (a, b) if first_wins else (b, a)
    if (min(costs) > 1 or abs(costs[0] - costs[1]) < 3 or not any(rejected[r][1] for r in common)
            or any(chosen[r][1] or chosen[r][0] > rejected[r][0] for r in common)):
        return None
    return first_wins, len(common)


def candidates(path, direction, required, api, encode, rng):
    documents = read_annotations(path)
    groups = list(documents)
    rng.shuffle(groups)
    seen_source, seen_answers = set(), set()
    for doc, segment, source in groups:
        if not 20 <= len(source) <= 900 or api["normalize"](source) in seen_source:
            continue
        prompt = instruction(direction) + "\n" + source
        outputs = documents[(doc, segment, source)]
        choices = list(combinations(outputs, 2))
        rng.shuffle(choices)
        for first, second in choices:
            if first[0] == second[0]:
                continue
            a, b = first[1], second[1]
            if min(len(a), len(b)) < 15 or min(len(a), len(b)) < 0.78 * max(len(a), len(b)):
                continue
            answers = {api["normalize"](a), api["normalize"](b)}
            if len(answers) < 2 or answers & seen_answers:
                continue
            decision = strong_preference(outputs[first], outputs[second], required)
            if decision is None or not api["eligible"](prompt, a, b, CAP, encode):
                continue
            preferred, raters = decision
            chosen, rejected = (a, b) if preferred else (b, a)
            yield api["pair"](prompt, chosen, rejected, direction, "human_mqm_major_fidelity_error",
                              group=f"{path.name}:{doc}", source_segment=segment, input_file=path.name,
                              common_raters=raters)
            seen_source.add(api["normalize"](source))
            seen_answers.update(answers)
            break


def numeric_controls(rows, api, encode):
    for row in rows:
        heading, _, original = row["prompt"].partition("\n")
        translated = row["chosen"]
        a, b = (list(CONTROL_INTEGER.finditer(text)) for text in (original, translated))
        if len(a) != 1 or len(b) != 1 or a[0].group() != b[0].group():
            continue
        source, target = a[0], b[0]
        digits = source.group()
        last = int(digits[-1])
        replacement = digits[:-1] + str((last + 3) % 10)
        updated_source = original[:source.start()] + replacement + original[source.end():]
        updated_target = translated[:target.start()] + replacement + translated[target.end():]
        if not api["eligible"](heading + "\n" + updated_source, updated_target, translated, CAP, encode):
            continue
        if not api["eligible"](row["prompt"], translated, updated_target, CAP, encode):
            continue
        group = sha256((row["group"] + "\t" + row["source_segment"]).encode()).hexdigest()
        for prompt, good, bad in ((row["prompt"], translated, updated_target),
                                  (heading + "\n" + updated_source, updated_target, translated)):
            yield api["pair"](prompt, good, bad, row["source_domain"], "numeric_source_reversal", group=group)


def source_binding_pairs(rows, api, encode, groups_per_direction):
    """Reuse two affirmed translations as wrong-source contrasts, in both directions."""
    by_direction = defaultdict(list)
    for row in rows:
        by_direction[row["source_domain"]].append(row)
    for direction, options in sorted(by_direction.items()):
        used = set()
        for index, first in enumerate(options):
            if index in used:
                continue
            for other in range(index + 1, len(options)):
                second = options[other]
                if other in used or first["group"] == second["group"]:
                    continue
                phrases = [row["prompt"].partition("\n")[2] for row in (first, second)]
                originals = [first["chosen"], second["chosen"]]
                if any(min(map(len, texts)) < 0.8 * max(map(len, texts)) for texts in (phrases, originals)):
                    continue
                source_words = [set(api["normalize"](text).split()) for text in phrases]
                if len(source_words[0] & source_words[1]) * 2 >= len(source_words[0] | source_words[1]):
                    continue
                if not all(api["eligible"](row["prompt"], originals[0], originals[1], CAP, encode)
                           for row in (first, second)):
                    continue
                group = sha256((first["prompt"] + "\n\n" + second["prompt"]).encode()).hexdigest()
                for row, a, b in ((first, 0, 1), (second, 1, 0)):
                    yield api["pair"](row["prompt"], originals[a], originals[b], direction,
                                      "other_sources_translation", group=group)
                used.update((index, other))
                break
            if len(used) >= groups_per_direction * 2:
                break


def freeze(output, manifest, splits):
    output.mkdir(parents=True, exist_ok=False)
    for split, rows in splits.items():
        blob = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (output / f"{split}.jsonl").write_bytes(blob)
        manifest["splits"][split] = {"pairs": len(rows), "sha256": sha256(blob).hexdigest(),
                                    "sources": dict(Counter(row["source_domain"] for row in rows))}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def freeze_binding_variant(original, output, api, encode):
    check = runpy.run_path(str(Path(__file__).with_name("check-qa-recovery.py")))
    manifest, train = check["read_frozen"](original, "train")
    added = list(source_binding_pairs(train, api, encode, 32))
    if len(added) != 192:
        raise ValueError("Expected 32 complete source-binding groups per training direction")
    original_train = manifest["splits"]["train"]["sha256"]
    train.extend(added)
    random.Random(26112027).shuffle(train)
    splits = {name: check["read_frozen"](original, name)[1] for name in ("holdout", "validation", "numeric-control")}
    splits["train"] = train
    manifest["scope"] += " The training split also contains two-way wrong-source controls."
    manifest["source_binding"] = {"original_train_sha256": original_train, "added_pairs": len(added)}
    freeze(output, manifest, splits)
    print(f"Source-binding variant: {len(train)} total training pairs, {len(added)} added", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("tokenizer", "output"):
        parser.add_argument(f"--{field}", type=Path, required=True)
    for field in ("sources", "earlier-sources", "from-frozen"):
        parser.add_argument(f"--{field}", type=Path)
    args = parser.parse_args()
    if not args.from_frozen and not (args.sources and args.earlier_sources):
        parser.error("supply both source directories or a previously frozen corpus")
    api = runpy.run_path(str(Path(__file__).with_name("prepare-general-qa-preferences.py")))
    api["pinned"](args.tokenizer, api["TOKENIZER_HASH"])
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    encode = tokenizer.encode_batch
    if args.from_frozen:
        freeze_binding_variant(args.from_frozen, args.output, api, encode)
        return
    rng = random.Random(26112026)
    splits = {"holdout": [], "validation": [], "train": []}
    prompts, answers = {}, set()
    for split, split_rows in splits.items():
        for name, (file_split, direction, target, raters, expected) in SOURCES.items():
            if file_split != split:
                continue
            path = (args.earlier_sources if name.startswith("mqm-") else args.sources) / name
            api["pinned"](path, expected)
            pool = list(candidates(path, direction, raters, api, encode, rng))
            # Deduplicate the source independently of the requested target language.
            keys = lambda row: {api["normalize"](row[key]) for key in ("chosen", "rejected")}
            indexed = (dict(row, prompt=row["prompt"].partition("\n")[2]) for row in pool if not keys(row) & answers)
            unique = api["unique_by_prompt"](indexed, prompts)
            selected = api["balanced"](unique, target, rng)
            for row in selected:
                row["prompt"] = instruction(direction) + "\n" + row["prompt"]
                answers.update(keys(row))
            split_rows.extend(selected)
            print(f"{split} {name} ({direction}): {len(pool)} eligible, {len(selected)} selected", flush=True)
        rng.shuffle(split_rows)
    counts = {name: dict(Counter(row["source_domain"] for row in rows)) for name, rows in splits.items()}
    print(json.dumps(counts), flush=True)
    if (len(splits["train"]) < 500 or len(splits["validation"]) < 70 or len(splits["holdout"]) < 100
            or counts["train"].get("zh-en", 0) < 80 or min(counts["holdout"].get(code, 0) for code in ("en-de", "zh-en", "en-es")) < 20):
        raise ValueError("Too few defensible human-rated comparisons across splits and directions")
    controls = list(numeric_controls(splits["holdout"], api, encode))
    manifest = {"family": "LANGUAGE_TRANSLATION", "max_tokens": CAP, "tokenizer_sha256": api["TOKENIZER_HASH"],
                "source": WMT, "input_sha256": {name: spec[-1] for name, spec in SOURCES.items()},
                "splits": {}, "scope": "Complete WMT text and two system translations, professionally annotated major fidelity errors."}
    freeze(args.output, manifest, {**splits, "numeric-control": controls})
    print(f"Numeric controls: {len(controls)}", flush=True)


if __name__ == "__main__":
    main()
