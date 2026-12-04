"""Prepare two grouped preference corpora from licensed public source files."""

import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import random
import re
from statistics import mean
import tarfile
from unicodedata import normalize
from zipfile import ZipFile

from tokenizers import Tokenizer


LIMIT = 160
SEED = 71120
SOURCE_FILES = {
    "qa-train.json": "68dcfbb971bd3e96d5b46c7177b16c1a4e7d4bdef19fb204502738552dede002",
    "qa-dev.json": "80a5225e94905956a6446d296ca1093975c4d3b3260f1d6c8f68bc2ab77182d8",
    "mqm-2020.tsv": "22acb4d5cc4dc0d8f2683e9251c179c917ae8589d71b1945d755c46d88d345e3",
    "mqm-2021.tsv": "122241f466e995eaf1bd0047ed0540e7fb676e48ca1bfa0afe6a9f8867334b03",
    "mqm-2022.tsv": "82acffc68ab61a5efeb98f7e09fec45bf49d9aaafba72c9b4cf378b7ec5dee85",
    "mqm-2023.tsv": "462f7d001fdf9b2a45904ae050899c52dcf41099476565139b218d588e421d5a",
}
TOKENIZER = "67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456"
UCI_SENTIMENT = "afc26626d710899948693e1a61405dce197f57ffa719fa1130d346b4cc095343"
SCICITE = "711ece2c4e61d116c8ae5bb07e9fbb2ee9ff7bba004b4cab7fbd0ac3af499193"


def compact(text):
    return " ".join(normalize("NFC", text).split())


def tokens(tokenizer, question, answer):
    return len(tokenizer.encode(f"### Task:\n{question}\n\n### Answer:\n{answer}").ids)


def group_bucket(name):
    return int(sha256(name.encode()).hexdigest()[:8], 16) % 5


def mkrow(prompt, chosen, rejected, group, label):
    return {"prompt": prompt, "chosen": chosen, "rejected": rejected, "group": group, "label": label}


def qa_pool(data, tokenizer, rng, group_filter, maximum):
    rows, used = [], set()
    articles = list(data["data"])
    rng.shuffle(articles)
    for article in articles:
        title = article["title"]
        if not group_filter(title):
            continue
        paragraphs = list(article["paragraphs"])
        rng.shuffle(paragraphs)
        for passage in paragraphs:
            text = compact(passage["context"])
            if not 25 <= len(tokenizer.encode(text).ids) <= 106:
                continue
            instances = []
            for item in passage["qas"]:
                counts = Counter(compact(alt["text"]) for alt in item["answers"])
                if item["is_impossible"] or not counts:
                    continue
                answer, votes = counts.most_common(1)[0]
                if votes * 2 <= sum(counts.values()):
                    continue
                if not 1 <= len(answer.split()) <= 6 or answer.casefold() in used or answer not in text:
                    continue
                question = compact(item["question"])
                if answer.casefold() in question.casefold():
                    continue
                instances.append((question, answer, set(counts)))
            pairs = list(combinations(instances, 2))
            rng.shuffle(pairs)
            for (q1, a1, gold1), (q2, a2, gold2) in pairs:
                if a1.casefold() in a2.casefold() or a2.casefold() in a1.casefold():
                    continue
                if (a1[0].isupper(), a1[0].isdigit()) != (a2[0].isupper(), a2[0].isdigit()):
                    continue
                if len(a1.split()) != len(a2.split()) or a1.casefold() in q2.casefold() or a2.casefold() in q1.casefold():
                    continue
                if any(a2.casefold() in alt.casefold() for alt in gold1) or any(a1.casefold() in alt.casefold() for alt in gold2):
                    continue
                p1 = f"Answer from the passage.\n{text}\nQuestion: {q1}"
                p2 = f"Answer from the passage.\n{text}\nQuestion: {q2}"
                if max(tokens(tokenizer, p, a) for p in (p1, p2) for a in (a1, a2)) > LIMIT:
                    continue
                rows.extend((mkrow(p1, a1, a2, title, "human_gold_with_passage_distractor"),
                             mkrow(p2, a2, a1, title, "human_gold_with_passage_distractor")))
                used.update((a1.casefold(), a2.casefold()))
                break
            if len(rows) >= maximum:
                return rows
    return rows


def mqm_pool(path, tokenizer, year, filters, rng):
    # WMT20 has three common ratings per comparison. The later released
    # subsets assign one annotator to both systems in almost every comparison.
    required_raters = 2 if year == 2020 else 1
    groups = defaultdict(lambda: defaultdict(dict))
    with path.open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE):
            system = row["system"]
            if not system or system.lower().startswith(("human", "ref")):
                continue
            source = compact(re.sub(r"</?v>", "", row["source"]))
            target = compact(re.sub(r"</?v>", "", row["target"]))
            if not source or not target:
                continue
            key = (row["doc"], row.get("seg_id") or row["globalSegId"], source)
            ratings = groups[key][target]
            rater = row["rater"]
            severity = row["severity"].lower()
            category = row["category"].lower()
            cost = {"major": 5, "minor": 1, "neutral": 0, "no-error": 0}.get(severity)
            if cost is None or "non-translation" in category:
                continue
            if severity == "minor" and category == "fluency/punctuation":
                cost = 0.1
            fidelity = severity == "major" and category.startswith(("accuracy/", "terminology/"))
            previous, flagged = ratings.get(rater, (0, False))
            ratings[rater] = (previous + cost, bool(flagged or fidelity))
    selected = {name: [] for name in filters}
    items = list(groups.items())
    rng.shuffle(items)
    used_source, used_target = set(), set()
    for (document, _, source), candidate_map in items:
        split = next((name for name, predicate in filters.items() if predicate(document)), None)
        if split is None or source.casefold() in used_source or len(candidate_map) < 2:
            continue
        prompt = f"Translate the English text into German.\n{source}"
        choices = list(combinations(candidate_map, 2))
        rng.shuffle(choices)
        for first, second in choices:
            if first.casefold() in used_target or second.casefold() in used_target:
                continue
            if abs(len(first.split()) - len(second.split())) > 1 or first.casefold() == second.casefold():
                continue
            a, b = candidate_map[first], candidate_map[second]
            raters = a.keys() & b.keys()
            if len(raters) < required_raters:
                continue
            left = mean(a[r][0] for r in raters)
            right = mean(b[r][0] for r in raters)
            if left > right:
                first, second, a, b, left, right = second, first, b, a, right, left
            if left > 1 or right - left < 3 or not any(b[r][1] for r in raters):
                continue
            if not all(b[r][0] >= a[r][0] for r in raters) or any(a[r][1] for r in raters):
                continue
            if max(tokens(tokenizer, prompt, a) for a in (first, second)) > LIMIT:
                continue
            row = mkrow(prompt, first, second, f"wmt{year}:{document}", "human_mqm_major_fidelity_error")
            row["common_raters"] = len(raters)
            selected[split].append(row)
            used_source.add(source.casefold())
            used_target.update((first.casefold(), second.casefold()))
            break
    return selected


def freeze(root, family, pools, minima, max_tokens=LIMIT):
    dest = root / family
    dest.mkdir(exist_ok=False)
    groups, prompts, answers = set(), set(), set()
    manifest = {"family": family, "seed": SEED, "max_tokens": max_tokens, "tokenizer_sha256": TOKENIZER, "splits": {}}
    for split, rows in pools.items():
        filtered = [row for row in rows if row["prompt"].casefold() not in prompts
                    and all(row[key].casefold() not in answers for key in ("chosen", "rejected"))]
        assert len(filtered) >= minima[split], (family, split, len(filtered))
        docs = {row["group"] for row in filtered}
        assert groups.isdisjoint(docs), (family, split, "group overlap")
        groups.update(docs)
        prompts.update(row["prompt"].casefold() for row in filtered)
        answers.update(row[key].casefold() for row in filtered for key in ("chosen", "rejected"))
        data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in filtered).encode()
        (dest / f"{split}.jsonl").write_bytes(data)
        manifest["splits"][split] = {"pairs": len(filtered), "groups": len(docs), "sha256": sha256(data).hexdigest()}
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest), flush=True)


def sentiment_pool(path, tokenizer, rng):
    assert sha256(path.read_bytes()).hexdigest() == UCI_SENTIMENT
    members = {"amazon": "amazon_cells_labelled.txt", "yelp": "yelp_labelled.txt", "imdb": "imdb_labelled.txt"}
    pools = {"train": [], "validation": [], "holdout": []}
    seen = set()
    with ZipFile(path) as archive:
        for domain, file in members.items():
            raw = archive.read("sentiment labelled sentences/" + file)
            text_file = raw.decode("latin-1" if domain == "yelp" else "utf-8")
            buckets = defaultdict(list)
            for line in text_file.split("\n"):
                if not line.strip():
                    continue
                text, marker = line.rsplit("\t", 1)
                quote = compact(text)
                key = quote.casefold()
                if key in seen or not 4 <= len(quote.split()) <= 25:
                    continue
                assert marker.strip() in ("0", "1")
                positive = marker.strip() == "1"
                prompt = f"Classify the overall sentiment conveyed by the review as Positive, Negative, Neutral, or Mixed.\nReview: {quote}"
                def answer(label):
                    return json.dumps({"sentiment": "Positive" if label else "Negative",
                                       "score": 0.8 if label else -0.8,
                                       "reason": f"The review states: {quote}"}, ensure_ascii=False)
                good, bad = answer(positive), answer(not positive)
                if max(tokens(tokenizer, prompt, choice) for choice in (good, bad)) > 112:
                    continue
                seen.add(key)
                buckets[positive].append((prompt, good, bad))
            for positive, rows in buckets.items():
                rng.shuffle(rows)
                for index, (prompt, good, bad) in enumerate(rows[:80 if domain == "imdb" else 150]):
                    split = ("holdout" if domain == "imdb" else
                             "validation" if index >= 120 else "train")
                    group = f"uci:{domain}:{index // 15:02d}:{int(positive)}"
                    pools[split].append(mkrow(prompt, good, bad, group, "human_binary_sentiment"))
    for rows in pools.values():
        rng.shuffle(rows)
    return pools


def citation_pool(path, tokenizer, rng):
    assert sha256(path.read_bytes()).hexdigest() == SCICITE
    labels = ("background", "method", "result")
    pools = {}
    assigned_papers = set()
    seen = set()
    with tarfile.open(path, "r:gz") as archive:
        for split, original, cap in (("train", "train", 132), ("validation", "dev", 35), ("holdout", "test", 60)):
            member = archive.getmember(f"scicite/{original}.jsonl")
            assert member.isfile() and member.size <= 10 * 1024**2
            with archive.extractfile(member) as stream:
                records = [json.loads(line) for line in stream]
            rng.shuffle(records)
            buckets = defaultdict(list)
            local_papers = set()
            for record in records:
                label = record["label"]
                paper = record.get("citingPaperId")
                text = compact(record["string"])
                if label not in labels or not paper or paper in assigned_papers or text.casefold() in seen:
                    continue
                if (len(buckets[label]) >= cap or not 8 <= len(text.split()) <= 46 or
                        (split == "train" and (record.get("label_confidence") or 0) < 0.67)):
                    continue
                negative = tuple(x for x in labels if x != label)[len(buckets[label]) % 2]
                prompt = "Classify the role of the cited work using Background, Method, or Result.\nCitation context: " + text
                snippet = " ".join(text.split()[:12])
                def candidate(category):
                    return json.dumps({"category": category.title(),
                                       "reason": "Citation context: " + snippet,
                                       "confidence": 0.8}, ensure_ascii=False)
                chosen, rejected = candidate(label), candidate(negative)
                if max(tokens(tokenizer, prompt, answer) for answer in (chosen, rejected)) > 112:
                    continue
                seen.add(text.casefold())
                local_papers.add(paper)
                buckets[label].append(mkrow(prompt, chosen, rejected, "scicite:" + paper, "human_citation_intent"))
            assigned_papers.update(local_papers)
            balanced = min(len(buckets[label]) for label in labels)
            pools[split] = [row for label in labels for row in buckets[label][:balanced]]
            rng.shuffle(pools[split])
    return pools


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--family", choices=("QUESTION_ANSWERING", "LANGUAGE_TRANSLATION", "SENTIMENT_ANALYSIS",
                                               "TEXT_CLASSIFICATION"), required=True)
    args = parser.parse_args()
    sources = args.root / "sources"
    prefix = {"QUESTION_ANSWERING": "qa-", "LANGUAGE_TRANSLATION": "mqm-", "SENTIMENT_ANALYSIS": "sentiment-",
              "TEXT_CLASSIFICATION": "scicite-"}[args.family]
    for name, digest in SOURCE_FILES.items():
        if name.startswith(prefix):
            assert sha256((sources / name).read_bytes()).hexdigest() == digest, name
    assert sha256(args.tokenizer.read_bytes()).hexdigest() == TOKENIZER
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_truncation()
    rng = random.Random(SEED)
    if args.family == "TEXT_CLASSIFICATION":
        corpus = args.root / "corpora-scicite-v1"
        corpus.mkdir(exist_ok=True)
        freeze(corpus, args.family, citation_pool(sources / "scicite.tar.gz", tokenizer, rng),
               {"train": 390, "validation": 84, "holdout": 138}, max_tokens=112)
        return
    if args.family == "SENTIMENT_ANALYSIS":
        corpus = args.root / "corpora-uci-v1"
        corpus.mkdir(exist_ok=True)
        freeze(corpus, args.family, sentiment_pool(sources / "sentiment-uci.zip", tokenizer, rng),
               {"train": 450, "validation": 100, "holdout": 140}, max_tokens=112)
        return
    if args.family == "QUESTION_ANSWERING":
        train = json.loads((sources / "qa-train.json").read_text(encoding="utf-8"))
        dev = json.loads((sources / "qa-dev.json").read_text(encoding="utf-8"))
        qa = {
            "train": qa_pool(train, tokenizer, rng, lambda title: group_bucket(title) != 0, 512),
            "validation": qa_pool(train, tokenizer, rng, lambda title: group_bucket(title) == 0, 88),
            "holdout": qa_pool(dev, tokenizer, rng, lambda _title: True, 120),
        }
        corpora = args.root / "corpora-v1"
        corpora.mkdir(exist_ok=True)
        freeze(corpora, args.family, qa, {"train": 380, "validation": 48, "holdout": 64})
        return
    corpora = args.root / "corpora-mqm-v3"
    corpora.mkdir(exist_ok=True)
    splits = {"train": lambda doc: group_bucket(doc) != 0, "validation": lambda doc: group_bucket(doc) == 0}
    mqm = {name: [] for name in splits}
    for year in (2020, 2022, 2023):
        rows = mqm_pool(sources / f"mqm-{year}.tsv", tokenizer, year, splits, rng)
        for name, group in rows.items():
            mqm[name].extend(group)
    mqm.update(mqm_pool(sources / "mqm-2021.tsv", tokenizer, 2021, {"holdout": lambda _doc: True}, rng))
    for rows in mqm.values():
        rng.shuffle(rows)
    freeze(corpora, args.family,
           {name: rows[:limit] for (name, rows), limit in zip(mqm.items(), (512, 85, 140), strict=True)},
           {"train": 120, "validation": 20, "holdout": 30})


if __name__ == "__main__":
    main()
