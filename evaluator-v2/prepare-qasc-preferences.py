"""Freeze evidence-conditioned science QA preferences from the original AI2 QASC release."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from math import isclose, log, sqrt
from pathlib import Path
import random
import re
import runpy

from pyarrow.parquet import read_table
from tokenizers import Tokenizer


SOURCE = "https://huggingface.co/datasets/allenai/qasc/tree/a34ba204eb9a33b919c10cc08f4f1c8dae5ec070"
SHA = {"train": "b9a297b5ab55f1605c7682ffbb7042c26d7ecb9ff1e1aa5a820d4e791c8302d1",
       "validation": "d1ae34ae13c5fce2c55305372c203c6cdb789728d0d7e5ea2956d55bc33f40ae"}
SEED = 71125
MAX_TOKENS = 144
SIZES = {"train": 880, "validation": 120, "holdout": 110}
SAFE = re.compile(r"\b(?:planet\w*|moon|sun|earth|weather|cloud\w*|sky|climate|magnet\w*|thermal|"
                  r"light\w*|sound\w*|matter|rock\w*|water|force\w*|motion|energy|heat\w*|reflect\w*|"
                  r"angle\w*|wave\w*|orbit\w*|season\w*|star\w*|temperatur\w*|ocean\w*|sediment\w*|"
                  r"soil|precipitation|gravity|gravitational|erosion|saturation|evaporation)\b", re.I)
EXCLUDE = re.compile(r"\b(?:virus\w*|viral|bacteri\w*|pathogen\w*|disease\w*|infect\w*|toxi\w*|"
                     r"poison\w*|medic\w*|therap\w*|surg\w*|drug\w*|vaccin\w*|genes?|genetic\w*|genom\w*|dna|rna|"
                     r"explos\w*|weapon\w*|bomb\w*|nuclear|radioactiv\w*|cancer\w*|"
                     r"contracep\w*|sex\w*|breast\w*|pregnan\w*|acid\w*|engineer\w*)\b", re.I)
AMBIGUOUS = re.compile(r"\b(?:none of the|all of the|both [a-h] and [a-h]|(?:options?|choices?) [a-h])\b", re.I)
COMMON = set("a an and are as at by did do does for from had has have how in is it its of on or than that "
             "the their this to was were what when where which who will with".split())


def words(text):
    return Counter(term for term in re.findall(r"\w+", text.casefold()) if term not in COMMON)


def make_fact_index(rows, compact):
    index = defaultdict(set)
    for row in rows:
        for key in ("fact1", "fact2"):
            fact = compact(row[key])
            if fact and SAFE.search(fact) and not EXCLUDE.search(fact):
                for term in words(fact):
                    index[term].add(fact)
    return index


def match_retrieval_noise(options, gold, question, facts, index, rng):
    eligible = []
    question_terms = set(words(question))
    existing = set(words(" ".join(facts)))
    gold_terms = set(words(gold))
    for option in options:
        tokens = set(words(option))
        pool = set.intersection(*(index[term] for term in sorted(tokens)))
        matches = []
        for sentence in sorted(pool):
            terms = set(words(sentence))
            if (sentence in facts or gold_terms.issubset(terms) or not terms - tokens
                    or len(question_terms.intersection(terms) - tokens) > 1
                    or len(existing.intersection(terms) - tokens) > 2):
                continue
            matches.append(sentence)
        if matches:
            eligible.append((option, matches))
    if not eligible:
        return None
    option, matches = rng.choice(eligible)
    return option, rng.choice(matches)


def candidates(row, tokenize, compact, rng, fact_index):
    question = compact(row["question"])
    facts = [compact(row[key]) for key in ("fact1", "fact2")]
    combined = compact(row["combinedfact"] or "")
    options = {name: compact(option) for name, option in zip(row["choices"]["label"], row["choices"]["text"], strict=True)}
    gold = options[row["answerKey"]]
    if (not all(facts) or not combined or not SAFE.search(" ".join([question, *facts]))
            or EXCLUDE.search(" ".join([question, *facts, combined, *options.values()]))
            or not set(words(gold)).issubset(words(combined)) or not words(gold) or AMBIGUOUS.search(gold)):
        return None
    possible = [option for name, option in options.items()
                if name != row["answerKey"] and option.casefold() != gold.casefold() and words(option)
                and set(words(option)) != set(words(gold)) and not AMBIGUOUS.search(option)
                and abs(len(option) - len(gold)) <= max(5, len(gold) // 3)
                and abs(len(words(option)) - len(words(gold))) <= 1
                and bool(re.search(r"\d", option)) == bool(re.search(r"\d", gold))]
    if not possible:
        return None
    matched = match_retrieval_noise(possible, gold, question, facts, fact_index, rng)
    if matched is None:
        return None
    wrong, noise = matched
    rationale = min(facts, key=len)
    presented_facts = [*facts, noise]
    rng.shuffle(presented_facts)
    evidence = "\n".join(f"Fact {index}: {fact}" for index, fact in enumerate(presented_facts, start=1))
    prompt = f"Answer the question from the relevant facts.\n{evidence}\nQuestion: {question}"
    chosen, rejected = (f"Answer: {text}\nEvidence: {rationale}" for text in (gold, wrong))
    inputs = [f"### Task:\n{prompt}\n\n### Answer:\n{text}" for text in (chosen, rejected)]
    if max(len(item.ids) for item in tokenize(inputs)) > MAX_TOKENS:
        return None
    return {"prompt": prompt, "chosen": chosen, "rejected": rejected, "facts": presented_facts, "qid": row["id"],
            "question": question, "correct_choice": gold, "annotated_distractor": wrong,
            "irrelevant_fact": noise}


def freeze(pools, out):
    chosen, seen_questions, seen_answers, seen_facts = {}, set(), set(), set()
    for split in ("holdout", "validation", "train"):
        selected, split_facts = [], set()
        for row in pools[split]:
            question = row["question"].casefold()
            answers = {row[key].casefold() for key in ("chosen", "rejected")}
            facts = {fact.casefold() for fact in row["facts"]}
            if question in seen_questions or answers.intersection(seen_answers) or facts.intersection(seen_facts):
                continue
            selected.append(row)
            seen_questions.add(question)
            seen_answers.update(answers)
            split_facts.update(facts)
            if len(selected) >= SIZES[split]:
                break
        if len(selected) != SIZES[split]:
            raise ValueError(f"Only {len(selected)} eligible {split} rows from {len(pools[split])} candidates")
        chosen[split] = selected
        seen_facts.update(split_facts)
    out.mkdir(parents=True, exist_ok=False)
    return chosen


def lexical_baselines(splits):
    evidence = [words(" ".join(row["facts"])) for row in splits["train"]]
    frequency = Counter(token for doc in evidence for token in doc)

    def weighted_cosine(choice, facts):
        def weight(token):
            return (1 + log((len(evidence) + 1) / (frequency[token] + 1))) ** 2
        shared = choice.keys() & facts.keys()
        product = sum(weight(token) * choice[token] * facts[token] for token in sorted(shared))
        norms = sqrt(sum(weight(token) * count ** 2 for token, count in choice.items())
                     * sum(weight(token) * count ** 2 for token, count in facts.items()))
        return product / norms if norms else 0.0

    def evaluate(rows, compare):
        wins = ties = 0
        for row in rows:
            a, b = compare(row)
            tied = isclose(a, b, rel_tol=1e-9, abs_tol=1e-12)
            wins += a > b and not tied
            ties += tied
        return {"wins": wins, "ties": ties, "pairs": len(rows), "accuracy_with_ties_at_half": (wins + ties / 2) / len(rows)}

    def query_selected(row):
        question = words(row["question"])
        return sorted(row["facts"], key=lambda fact: weighted_cosine(question, words(fact)), reverse=True)[:2]

    def fact_comparison(row, select_facts):
        facts = words(" ".join(select_facts(row)))
        return tuple(weighted_cosine(words(row[key]), facts) for key in ("correct_choice", "annotated_distractor"))

    answer_frequencies = {key: Counter(word for row in splits["train"] for word in words(row[key]))
                          for key in ("correct_choice", "annotated_distractor")}
    vocabulary = set().union(*(counts.keys() for counts in answer_frequencies.values()))
    totals = {key: counts.total() + len(vocabulary) for key, counts in answer_frequencies.items()}

    def answer_only(row):
        def affinity(answer):
            return sum(count * (log((answer_frequencies["correct_choice"][word] + 1) / totals["correct_choice"])
                                - log((answer_frequencies["annotated_distractor"][word] + 1) / totals["annotated_distractor"]))
                       for word, count in words(answer).items() if word in vocabulary)
        return tuple(affinity(row[key]) for key in ("correct_choice", "annotated_distractor"))

    modes = {"all_three_facts": lambda row: row["facts"], "two_most_query_relevant": query_selected}
    validation = {name: evaluate(splits["validation"], lambda row: fact_comparison(row, method))
                  for name, method in modes.items()}
    selected = max(validation, key=lambda name: validation[name]["accuracy_with_ties_at_half"])
    selected_comparison = lambda row: fact_comparison(row, modes[selected])
    return {"baseline": "train-IDF-weighted cosine between candidate answer and selected facts",
            "validation_screen": validation, "selected_on_validation": selected,
            "holdout": evaluate(splits["holdout"], selected_comparison),
            "holdout_prefix_60": evaluate(splits["holdout"][:60], selected_comparison),
            "answer_only_unigram": evaluate(splits["holdout"], answer_only)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("sources", "tokenizer", "out"):
        parser.add_argument("--" + name, required=True, type=Path)
    args = parser.parse_args()
    base = runpy.run_path(str(Path(__file__).with_name("prepare-qa-grounding-pairs.py")))
    base["checked_file"](args.tokenizer, base["TOKENIZER_SHA"])
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    rng = random.Random(SEED)
    pools = {split: [] for split in SIZES}
    for source, digest in SHA.items():
        path = args.sources / f"qasc-{source}.parquet"
        base["checked_file"](path, digest)
        rows = read_table(path).to_pylist()
        fact_index = make_fact_index(rows, base["compact"])
        rng.shuffle(rows)
        for item in rows:
            parsed = candidates(item, tokenizer.encode_batch, base["compact"], rng, fact_index)
            if parsed is None:
                continue
            split = "holdout" if source == "validation" else base["title_partition"](item["id"], "train")
            pools[split].append(parsed)
    chosen = freeze(pools, args.out)
    manifest = {"family": "QUESTION_ANSWERING", "seed": SEED, "max_tokens": MAX_TOKENS,
                "tokenizer_sha256": base["TOKENIZER_SHA"], "source_url": SOURCE, "source_sha256": SHA,
                "license": "CC BY 4.0", "splits": {}}
    for split, rows in chosen.items():
        raw = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in rows)
        (args.out / f"{split}.jsonl").write_bytes(raw)
        manifest["splits"][split] = {"pairs": len(rows), "sha256": sha256(raw).hexdigest(),
                                    "unique_facts": len({fact.casefold() for row in rows for fact in row["facts"]})}
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    baseline = dict(lexical_baselines(chosen), holdout_sha256=manifest["splits"]["holdout"]["sha256"])
    (args.out / "lexical-baseline.json").write_text(json.dumps(baseline, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"manifest": manifest, "baseline": baseline}, indent=2))


if __name__ == "__main__":
    main()
