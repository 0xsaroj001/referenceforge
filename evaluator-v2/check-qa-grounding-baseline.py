"""Run lexical controls on the frozen grounded QA preferences."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from math import log
from pathlib import Path
import re


def load(corpus, manifest, split):
    raw = (corpus / f"{split}.jsonl").read_bytes()
    if sha256(raw).hexdigest() != manifest["splits"][split]["sha256"]:
        raise ValueError(f"Frozen split changed: {split}")
    return [json.loads(line) for line in raw.splitlines()]


def words(text):
    return set(re.findall(r"\w+", text.casefold()))


def overlap(row, document_frequencies, n_documents):
    question = words(row["question"]) - {"a", "an", "and", "did", "does", "for", "in", "is", "of", "the", "to", "was"}
    sentences = re.split(r"(?<=[.!?])\s+", row["context"])
    span = row["span"].casefold()
    anchors = [words(sentence) for sentence in sentences if span in sentence.casefold()]

    def weighted(tokens):
        return sum(1 + log((1 + n_documents) / (1 + document_frequencies[token])) for token in tokens)

    return max((weighted(question & sent) for sent in anchors), default=0) / max(1, weighted(question))


def evaluate(rows, score, threshold):
    guesses = [score(row) >= threshold for row in rows]
    wins = sum(guess == row["answerable"] for guess, row in zip(guesses, rows))
    return {"wins": wins, "pairs": len(rows), "accuracy": wins / len(rows)}


def cited_rationale_overlap(rows):
    wins = ties = 0
    for row in rows:
        rationale = words(row["chosen"].split("\nEvidence: ", 1)[1])
        gold, distractor = map(words, (row["correct_choice"], row["annotated_distractor"]))
        # Compare fractions of matched terms by cross-multiplying to preserve exact ties.
        left = len(gold & rationale) * len(distractor)
        right = len(distractor & rationale) * len(gold)
        wins += left > right
        ties += left == right
    return {"wins": wins, "ties": ties, "pairs": len(rows),
            "accuracy_with_ties_at_half": (wins + ties / 2) / len(rows)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    args = parser.parse_args()
    corpus = args.corpus
    manifest = json.loads((corpus / "manifest.json").read_bytes())
    train = load(corpus, manifest, "train")
    validation = load(corpus, manifest, "validation")
    holdout = load(corpus, manifest, "holdout")
    if "facts" in holdout[0]:
        print(json.dumps({"baseline": "Candidate overlap with its identical quoted rationale",
                          "validation": cited_rationale_overlap(validation),
                          "holdout": cited_rationale_overlap(holdout),
                          "holdout_prefix_60": cited_rationale_overlap(holdout[:60]),
                          "holdout_sha256": manifest["splits"]["holdout"]["sha256"]}, indent=2))
        return
    contexts = {row["context"] for row in train}
    frequencies = Counter(word for context in contexts for word in words(context))

    def score(row):
        return overlap(row, frequencies, len(contexts))

    validation_scores = [score(row) for row in validation]
    # Select the decision threshold on validation only, with a fixed tie-break.
    thresholds = sorted(set(validation_scores) | {1.001})
    threshold = max(thresholds, key=lambda t: (sum((v >= t) == r["answerable"]
                 for v, r in zip(validation_scores, validation)), -abs(t - 0.5)))
    question_counts = {True: Counter(), False: Counter()}
    for row in train:
        question_counts[row["answerable"]].update(words(row["question"]))
    vocabulary = set(question_counts[True]) | set(question_counts[False])
    denominators = {label: count.total() + len(vocabulary) for label, count in question_counts.items()}

    def question_score(row):
        terms = words(row["question"]) & vocabulary
        return sum(log((question_counts[True][term] + 1) / denominators[True])
                   - log((question_counts[False][term] + 1) / denominators[False]) for term in terms)

    print(json.dumps({"baseline": "IDF-weighted question overlap in sentences containing the proposed answer",
                      "threshold_selected_on_validation": threshold,
                      "validation": evaluate(validation, score, threshold),
                      "holdout": evaluate(holdout, score, threshold),
                      "holdout_prefix_60": evaluate(holdout[:60], score, threshold),
                      "question_only_unigram_probe": evaluate(holdout, question_score, 0),
                      "holdout_sha256": manifest["splits"]["holdout"]["sha256"]}, indent=2))


if __name__ == "__main__":
    main()
