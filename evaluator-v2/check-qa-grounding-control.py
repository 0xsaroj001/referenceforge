"""Score a frozen QA split with and without the reference passage."""

import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import sys

import torch
from peft import PeftModel
from torch.utils.data import DataLoader
from transformers import AutoModelForSequenceClassification, AutoTokenizer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for path in ("corpus", "base", "kit"):
        parser.add_argument("--" + path, required=True, type=Path)
    parser.add_argument("--adapter", type=Path, help="evaluate a different saved PEFT checkpoint")
    parser.add_argument("--split", choices=("validation", "holdout"), default="holdout")
    parser.add_argument("--cpu", action="store_true", help="leave the GPU available for training")
    args = parser.parse_args()
    sys.path.insert(0, str(args.kit.resolve()))
    from float_runtime.train_adapter import PairCollator, pick_device

    manifest = json.loads((args.corpus / "manifest.json").read_bytes())
    raw = (args.corpus / f"{args.split}.jsonl").read_bytes()
    split_sha = manifest["splits"][args.split]["sha256"]
    if sha256(raw).hexdigest() != split_sha:
        raise ValueError(f"Frozen {args.split} digest changed")
    if sha256((args.base / "tokenizer.json").read_bytes()).hexdigest() != manifest["tokenizer_sha256"]:
        raise ValueError("Pinned tokenizer digest changed")
    rows = [dict(json.loads(line), margin=0.0) for line in raw.splitlines()]
    device, dtype = (torch.device("cpu"), torch.float32) if args.cpu else pick_device()
    base = AutoModelForSequenceClassification.from_pretrained(str(args.base), num_labels=1, torch_dtype=dtype,
        attn_implementation="eager", local_files_only=True)
    adapter = args.adapter or args.corpus / "pilot/adapter"
    model = PeftModel.from_pretrained(base, str(adapter), is_trainable=False).to(device)
    model.eval()
    tokenizer = AutoTokenizer.from_pretrained(str(args.base), local_files_only=True)
    collator = PairCollator(tokenizer, manifest["max_tokens"])

    def pair_wins(pairs):
        wins = []
        with torch.inference_mode():
            for batch in DataLoader(pairs, batch_size=4, collate_fn=collator):
                scores = []
                for key in ("chosen", "rejected"):
                    result = model(input_ids=batch[key + "_input_ids"].to(device),
                                   attention_mask=batch[key + "_attention_mask"].to(device))
                    scores.append(result.logits.squeeze(-1))
                wins.extend((scores[0] > scores[1]).cpu().tolist())
        return wins

    def matched_summary(pairs):
        wins = pair_wins(pairs)
        groups = defaultdict(list)
        slices = {"supported": {"correct": 0, "total": 0}, "unsupported": {"correct": 0, "total": 0}}
        for row, won in zip(pairs, wins, strict=True):
            groups[row["span"].casefold()].append(won)
            label = "supported" if row["answerable"] else "unsupported"
            slices[label]["correct"] += won
            slices[label]["total"] += 1
        if any(len(values) != 2 for values in groups.values()):
            raise ValueError("Split lost exact two-question pairing")
        return {"cases": len(wins), "correct": sum(wins),
                "matched_twins_both_correct": sum(all(values) for values in groups.values()),
                "matched_twins": len(groups), **slices}

    report = {"split": args.split, "split_sha256": split_sha}
    if "facts" in rows[0]:
        no_facts = [dict(row, prompt=f"Question: {row['question']}", chosen=row["chosen"].split("\n", 1)[0],
                         rejected=row["rejected"].split("\n", 1)[0]) for row in rows]
        answers_only = [dict(row, prompt="Assess the candidate answer.") for row in no_facts]
        report.update(pairs=len(rows), with_facts_correct=sum(pair_wins(rows)),
                      without_facts_correct=sum(pair_wins(no_facts)), answer_only_correct=sum(pair_wins(answers_only)))
    else:
        removed = [dict(row, prompt=f"Use only this passage: [passage removed]\nQuestion: {row['question']}")
                   for row in rows]
        report.update(with_passage=matched_summary(rows), without_passage=matched_summary(removed))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
