"""Freeze question reversals backed by annotated passages and test cross-source transfer."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import random
import re
import runpy

from tokenizers import Tokenizer

CAP = 256
INPUTS = {
    "qed-train.jsonlines": "b5cf65414defef8d42f6778dbd3cf0fa710adcdcb86fc693ab8edec8f0be7faf",
    "qed-dev.jsonlines": "2ea322b71a333023380c3954083b81af2d5670c8ac47ddec58c843233895c429",
    "ragtruth-source.jsonl": "0dffc26ea9f3c1c3d7c7e8336b56ef1646e3cec876edffcca3c9c624d12d578b",
    "ragtruth-response.jsonl": "e4c2e4ac24fff676d8984cc61c35d791612fadc58015335d97dd632375e18073",
}
SQUAD_SHA = "80a5225e94905956a6446d296ca1093975c4d3b3260f1d6c8f68bc2ab77182d8"
SQUAD_TRAIN_SHA = "68dcfbb971bd3e96d5b46c7177b16c1a4e7d4bdef19fb204502738552dede002"
HOTPOT_SHA = "c20b638ca82b21d04fe12e14ff417ad05153d4d215a65de54497fca4e972f7c6"
HOTPOT_SOURCE = "https://huggingface.co/datasets/hotpotqa/hotpot_qa/tree/1908d6afbbead072334abe2965f91bd2709910ab"
QUESTION = re.compile(r"^(who|whom|when|where|which|what|how (?:many|much|long))\b", re.I)
DATE = re.compile(r"\d|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b")


def source_rows(path):
    with path.open(encoding="utf-8") as file:
        yield from map(json.loads, file)


def prompt(question, passage):
    return f"Question: {question.strip().rstrip('?')}?\nPassage:\n{passage}"


def category(question, answer):
    find = QUESTION.match(question)
    return (find.group(1).casefold(), bool(DATE.search(answer))) if find else None


def source_span(paragraph, entry):
    start, end, value = entry["start"], entry["end"], entry["string"]
    if not 0 <= start < end <= len(paragraph) or paragraph[start:end] != value:
        return None
    return value.strip()


def qed(path, blocked_titles, api):
    alias = api["normalize"]
    for row in source_rows(path):
        ann = row["annotation"]
        if ann["explanation_type"] != "single_sentence" or len(ann["answer"]) != 1:
            continue
        title = alias(row["title_text"])
        paragraph = row["paragraph_text"]
        if title in blocked_titles or not row["url"].startswith("https://en.wikipedia.org/"):
            continue
        answer_ref = ann["answer"][0]
        answer = source_span(paragraph, answer_ref["paragraph_reference"])
        sentence = source_span(paragraph, ann["selected_sentence"])
        if not answer or not sentence or answer.casefold() not in sentence.casefold():
            continue
        if answer_ref["sentence_reference"]["bridge"] or any(
            item["sentence_reference"]["bridge"] for item in ann["referential_equalities"]
        ):
            continue
        question = row["question_text"].strip()
        if not category(question, answer) or not 1 <= len(answer.split()) <= 10:
            continue
        excerpt = f"{row['title_text']}: {sentence}"
        if api["EXCLUDE"].search(question + "\n" + excerpt):
            continue
        yield (question, answer, excerpt, row["url"], str(row["example_id"]), title)


def bind_pairs(first, second, passage, source, api, encode, seen):
    add = api["normalize"]
    qa, aa, _, ua, ia, ta = first
    qb, ab, _, ub, ib, tb = second
    if category(qa, aa) != category(qb, ab) or add(qa) == add(qb) or add(aa) == add(ab):
        return None
    if add(aa) in add(ab) or add(ab) in add(aa):
        return None
    asked, answers = {add(qa), add(qb)}, {add(aa), add(ab)}
    if seen["questions"] & asked or seen["answers"] & answers:
        return None
    pairs = []
    group = sha256(f"{source}\t{ia}\t{ib}".encode()).hexdigest()
    for question, correct, wrong in ((qa, aa, ab), (qb, ab, aa)):
        formatted = prompt(question, passage)
        if not api["eligible"](formatted, correct, wrong, CAP, encode):
            return None
        pairs.append(api["pair"](formatted, correct, wrong, source, "other_annotated_answer",
                                  group=group, source_ids=[ia, ib], source_urls=[ua, ub]))
    seen["questions"].update(asked)
    seen["answers"].update(answers)
    seen[source + "-titles"].update((ta, tb))
    return pairs


def qed_pairs(records, limit, rng, api, encode, seen):
    buckets = defaultdict(list)
    for row in records:
        buckets[category(row[0], row[1])].append(row)
    result = []
    for bucket in buckets.values():
        rng.shuffle(bucket)
        for first, second in zip(bucket[::2], bucket[1::2]):
            if first[-1] == second[-1]:
                continue
            if api["normalize"](first[1]) in api["normalize"](second[2]) or api["normalize"](second[1]) in api["normalize"](first[2]):
                continue
            passage = "\n".join(rng.sample([first[2], second[2]], 2))
            pairs = bind_pairs(first, second, passage, "qed", api, encode, seen)
            if pairs:
                result.append(pairs)
    rng.shuffle(result)
    return [row for pair in result[:limit // 2] for row in pair]


def squad_pairs(articles, rng, api, encode, seen, limit, min_annotators=2):
    result = []
    for article in articles:
        title = api["normalize"](article["title"])
        for section in article["paragraphs"]:
            text = section["context"]
            records = []
            for qa in section["qas"]:
                if qa["is_impossible"] or not qa["answers"]:
                    continue
                answers = Counter(a["text"] for a in qa["answers"]
                                  if text[a["answer_start"]:a["answer_start"] + len(a["text"])] == a["text"])
                if not answers or answers.most_common(1)[0][1] < min_annotators:
                    continue
                answer = answers.most_common(1)[0][0]
                if category(qa["question"], answer) is None:
                    continue
                records.append((qa["question"], answer, "", "https://rajpurkar.github.io/SQuAD-explorer/",
                                qa["id"], title))
            rng.shuffle(records)
            found = False
            for index, first in enumerate(records):
                for second in records[index + 1:]:
                    pairs = bind_pairs(first, second, text, "squad", api, encode, seen)
                    if pairs:
                        result.extend(pairs)
                        found = True
                        break
                if found:
                    break
            if len(result) >= limit:
                return result
    return result


def hotpot_records(path, blocked_titles, api):
    from pyarrow import parquet

    for batch in parquet.ParquetFile(path).iter_batches(batch_size=128):
        for row in batch.to_pylist():
            facts = row["supporting_facts"]
            titles = {api["normalize"](name) for name in facts["title"]}
            if not titles or titles & blocked_titles:
                continue
            query, answer = row["question"].strip(), row["answer"].strip()
            if not category(query, answer) or not 1 <= len(answer.split()) <= 10:
                continue
            context = dict(zip(row["context"]["title"], row["context"]["sentences"], strict=True))
            if any(title not in context or not 0 <= index < len(context[title])
                   for title, index in zip(facts["title"], facts["sent_id"], strict=True)):
                continue
            excerpts = [f"{title}: {context[title][index].strip()}"
                        for title, index in zip(facts["title"], facts["sent_id"], strict=True)]
            passage = "\n".join(excerpts)
            if f" {api['normalize'](answer)} " not in f" {api['normalize'](passage)} ":
                continue
            yield (query, answer, passage, HOTPOT_SOURCE, row["id"], tuple(sorted(titles)))


def hotpot_pairs(path, blocked_titles, rng, api, encode, seen, limit):
    buckets = defaultdict(list)
    for row in hotpot_records(path, blocked_titles, api):
        buckets[category(row[0], row[1])].append(row)
    proposals = []
    for bucket in buckets.values():
        rng.shuffle(bucket)
        proposals.extend(zip(bucket[::2], bucket[1::2]))
    rng.shuffle(proposals)
    rows, titles = [], set()
    for first, second in proposals:
        sources = set(first[-1]) | set(second[-1])
        if set(first[-1]) & set(second[-1]) or sources & titles:
            continue
        if any(api["normalize"](a[1]) in api["normalize"](b[2]) for a, b in ((first, second), (second, first))):
            continue
        passage = "\n".join(rng.sample([first[2], second[2]], 2))
        group = bind_pairs(first, second, passage, "hotpot", api, encode, seen)
        if group:
            rows.extend(group)
            titles.update(sources)
        if len(rows) >= limit:
            break
    return rows, titles


def mixed_corpus(args, api, encode, rng, seen, blocked):
    squad_train = args.sources / "squad-train-v2.0.json"
    hotpot = args.sources / "hotpot-distractor-validation.parquet"
    api["pinned"](squad_train, SQUAD_TRAIN_SHA)
    api["pinned"](hotpot, HOTPOT_SHA)
    with (args.prior_corpus / "manifest.json").open(encoding="utf-8") as file:
        prior_manifest = json.load(file)
    prior_ids = set()
    for split in ("train", "validation"):
        rows = args.prior_corpus / f"{split}.jsonl"
        api["pinned"](rows, prior_manifest["splits"][split]["sha256"])
        prior_ids.update(source_id for row in source_rows(rows) for source_id in row["source_ids"])
    for split in ("train", "dev"):
        blocked.update(api["normalize"](row["title_text"])
                       for row in source_rows(args.sources / f"qed-{split}.jsonlines")
                       if str(row["example_id"]) in prior_ids)

    holdout, test_titles = hotpot_pairs(hotpot, blocked, rng, api, encode, seen, 160)
    blocked.update(test_titles)
    articles = [row for row in json.loads(squad_train.read_bytes())["data"]
                if api["normalize"](row["title"]) not in blocked]
    rng.shuffle(articles)
    boundary = len(articles) // 4
    val_articles, train_articles = articles[:boundary], articles[boundary:]
    if len(val_articles) < 20 or len(train_articles) < 60:
        raise ValueError("Insufficient source-disjoint SQuAD training articles")
    squad_val = squad_pairs(val_articles, rng, api, encode, seen, 100, min_annotators=1)
    squad_train = squad_pairs(train_articles, rng, api, encode, seen, 500, min_annotators=1)
    squad_titles = seen["squad-titles"]
    qed_val = qed_pairs(qed(args.sources / "qed-dev.jsonlines", blocked | squad_titles, api),
                        60, rng, api, encode, seen)
    qed_train = qed_pairs(qed(args.sources / "qed-train.jsonlines",
                              blocked | squad_titles | seen["qed-titles"], api),
                          400, rng, api, encode, seen)
    counts = {"squad_train": len(squad_train), "qed_train": len(qed_train),
              "squad_validation": len(squad_val), "qed_validation": len(qed_val), "hotpot": len(holdout)}
    print(json.dumps(counts), flush=True)
    if any(counts[key] < minimum for key, minimum in (
        ("squad_train", 300), ("qed_train", 280), ("squad_validation", 60),
        ("qed_validation", 40), ("hotpot", 120),
    )):
        raise ValueError("Insufficient eligible source-backed pairs for the mixed curriculum")
    train, validation = squad_train + qed_train, squad_val + qed_val
    for split in (train, validation):
        groups = sorted({row["group"] for row in split})
        without_passage = set(rng.sample(groups, len(groups) // 4))
        for row in split:
            if row["group"] in without_passage:
                row["prompt"] = row["prompt"].partition("\nPassage:\n")[0]
                row["source_domain"] += "_question_only"
        rng.shuffle(split)
    return train, validation, holdout


def ragtruth(source, api, encode, seen, rng):
    retrieved = {row["source_id"]: row["source_info"]
                 for row in source_rows(source / "ragtruth-source.jsonl") if row["task_type"] == "QA"}
    groups = defaultdict(list)
    for row in source_rows(source / "ragtruth-response.jsonl"):
        if row["split"] == "test" and row["source_id"] in retrieved and row["quality"] == "good":
            groups[row["source_id"]].append(row)
    rows = []
    for key, choices in groups.items():
        source_question = retrieved[key]["question"]
        question_key = api["normalize"](source_question)
        if question_key in seen["questions"]:
            continue
        text = prompt(source_question, retrieved[key]["passages"])
        valid = [row for row in choices if not row["labels"]]
        conflicts = [row for row in choices if any(
            label["label_type"] == "Evident Conflict" and not label.get("implicit_true")
            for label in row["labels"]
        )]
        candidates = []
        for good in valid:
            for bad in conflicts:
                a, b = good["response"].strip(), bad["response"].strip()
                if min(len(a), len(b)) * 2 >= max(len(a), len(b)) and api["eligible"](text, a, b, CAP, encode):
                    candidates.append((abs(len(a) - len(b)), good["id"], bad["id"], a, b))
        if candidates:
            _, first, second, a, b = min(candidates)
            rows.append(api["pair"](text, a, b, "ragtruth", "human_evident_conflict",
                                    source_id=key, response_ids=[first, second]))
            seen["questions"].add(question_key)
    rng.shuffle(rows)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("sources", "squad", "tokenizer", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--prior-corpus", type=Path,
                        help="build the mixed curriculum with a fresh HotpotQA test disjoint from this earlier QED freeze")
    args = parser.parse_args()
    api = runpy.run_path(str(Path(__file__).with_name("prepare-general-qa-preferences.py")))
    for name, expected in INPUTS.items():
        api["pinned"](args.sources / name, expected)
    api["pinned"](args.squad, SQUAD_SHA)
    api["pinned"](args.tokenizer, api["TOKENIZER_HASH"])
    tok = Tokenizer.from_file(str(args.tokenizer))
    tok.no_padding()
    tok.no_truncation()
    encode = tok.encode_batch
    rng = random.Random(16341)
    seen = defaultdict(set)
    articles = json.loads(args.squad.read_bytes())["data"]
    rng.shuffle(articles)
    blocked = {api["normalize"](article["title"]) for article in articles}
    if args.prior_corpus:
        train, validation, holdout = mixed_corpus(args, api, encode, rng, seen, blocked)
    else:
        squad = squad_pairs(articles, rng, api, encode, seen, 160)
        rag = ragtruth(args.sources, api, encode, seen, rng)
        validation = qed_pairs(qed(args.sources / "qed-dev.jsonlines", blocked, api), 120, rng, api, encode, seen)
        train = qed_pairs(qed(args.sources / "qed-train.jsonlines", blocked | seen["qed-titles"], api), 660, rng, api, encode, seen)
        print(json.dumps({"train":len(train), "val":len(validation), "squad":len(squad), "ragtruth":len(rag)}))
        if len(train) < 480 or len(validation) < 80 or len(squad) < 100:
            raise ValueError("Insufficient eligible frozen source pairs")
        holdout = squad + rag
    rng.shuffle(holdout)
    manifest = {"family": "QUESTION_ANSWERING", "max_tokens": CAP, "tokenizer_sha256": api["TOKENIZER_HASH"],
                "input_sha256": {**INPUTS, "squad-dev-v2.0": SQUAD_SHA}, "splits": {},
                "sources": {
                    "qed": "https://github.com/google-research-datasets/QED/tree/2492920337122918bbfc7d12c1268b9af796c6cf",
                    "squad": "https://rajpurkar.github.io/SQuAD-explorer/",
                    "ragtruth": "https://github.com/ParticleMedia/RAGTruth/tree/c103204b9ce28d6bbad859304bf30de72b8ed8fe",
                },
                "scope": "Grounded short factual answers where the same candidate can be right or wrong for different questions. Human-labelled retrieval conflicts are an external diagnostic."}
    if args.prior_corpus:
        manifest["input_sha256"].update({"squad-train-v2.0": SQUAD_TRAIN_SHA, "hotpot-distractor-validation": HOTPOT_SHA})
        manifest["sources"]["hotpot"] = HOTPOT_SOURCE
        manifest["scope"] = "SQuAD and QED question reversals with and without passages. Independent HotpotQA test uses author-annotated supporting sentences and exact short answers."
    args.output.mkdir(parents=True, exist_ok=False)
    for name, rows in (("train", train), ("validation", validation), ("holdout", holdout)):
        blob = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
        (args.output / f"{name}.jsonl").write_bytes(blob)
        manifest["splits"][name] = {"pairs": len(rows), "sha256":sha256(blob).hexdigest(),
                                    "sources":dict(Counter(row["source_domain"] for row in rows))}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
