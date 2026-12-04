"""Measure evidence dependence on frozen Transaction Lookup preferences."""

import argparse
from collections import defaultdict
from hashlib import file_digest, sha256
import json
import math
from pathlib import Path
import sys


def frozen_rows(directory, name, expected):
    raw = (directory / f"{name}.jsonl").read_bytes()
    if sha256(raw).hexdigest() != expected["sha256"]:
        raise ValueError(f"Frozen {name} digest changed")
    rows = [json.loads(line) for line in raw.splitlines()]
    if len(rows) != expected["pairs"]:
        raise ValueError(f"Frozen {name} pair count changed")
    return rows


def score(rows, model, tokenizer, render, limit, device):
    import torch

    results = []
    with torch.inference_mode():
        for offset in range(0, len(rows), 2):
            texts = [
                render(row["prompt"], row[side])
                for row in rows[offset:offset + 2]
                for side in ("chosen", "rejected")
            ]
            features = tokenizer(texts, padding=True, return_tensors="pt").to(device)
            if features.input_ids.shape[1] > limit:
                raise ValueError(f"Input exceeds the frozen {limit}-token cap at offset {offset}")
            scores = model(**features).logits.flatten().cpu().tolist()
            if not all(map(math.isfinite, scores)):
                raise ValueError(f"Non-finite reward at offset {offset}")
            results.extend((first > second, first == second) for first, second in zip(scores[::2], scores[1::2]))
    return results


def summarize(rows, results):
    total = {"pairs": 0, "wins": 0, "ties": 0}
    slices = defaultdict(lambda: dict.fromkeys(total, 0))
    for row, (win, tie) in zip(rows, results, strict=True):
        for count in (total, slices[row["negative_type"]]):
            count["pairs"] += 1
            count["wins"] += win
            count["ties"] += tie
    return {**total, "by_negative_type": dict(slices)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("corpus", "base", "kit", "output"):
        parser.add_argument(f"--{name}", required=True, type=Path)
    parser.add_argument("--cpu", action="store_true")
    parser.add_argument("--receipt-order-audit", type=Path,
                        help="directory containing the separate receipt-order diagnostic and its digest")
    args = parser.parse_args()

    manifest = json.loads((args.corpus / "manifest.json").read_bytes())
    if manifest["family"] != "ONCHAIN_TX_LOOKUP":
        raise ValueError("Expected a frozen Transaction Lookup corpus")
    if sha256((args.base / "tokenizer.json").read_bytes()).hexdigest() != manifest["tokenizer_sha256"]:
        raise ValueError("Pinned tokenizer digest changed")
    holdout = frozen_rows(args.corpus, "holdout", manifest["splits"]["holdout"])
    diagnostics = {
        name: frozen_rows(args.corpus, name, record)
        for name, record in manifest["diagnostics"].items()
    }
    if args.receipt_order_audit:
        audit = json.loads((args.receipt_order_audit / "prompt-only-baseline.json").read_bytes())
        diagnostics["receipt_order_swapped"] = frozen_rows(
            args.receipt_order_audit, "receipt_order_swapped", audit["metrics"]["receipt_order_swapped"]
        )
    inverted = diagnostics["evidence_inverted"]
    for original, replaced in zip(holdout, inverted, strict=True):
        if (original["chosen"], original["rejected"], original["negative_type"]) != (
            replaced["rejected"], replaced["chosen"], replaced["negative_type"]
        ):
            raise ValueError("Replacement control must invert the preference for the same two answers")

    import torch
    from peft import PeftModel
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    sys.path.insert(0, str(args.kit.resolve()))
    from float_runtime.train_adapter import render

    device = "cuda" if not args.cpu and torch.cuda.is_available() else "cpu"
    base = AutoModelForSequenceClassification.from_pretrained(
        str(args.base), num_labels=1, torch_dtype=torch.float32,
        attn_implementation="eager", local_files_only=True
    )
    adapter = args.corpus / "pilot" / "adapter"
    model = PeftModel.from_pretrained(base, str(adapter), local_files_only=True).to(device).eval()
    tokenizer = AutoTokenizer.from_pretrained(str(args.base), local_files_only=True)
    with (adapter / "adapter_model.safetensors").open("rb") as file:
        checkpoint_hash = file_digest(file, "sha256").hexdigest()
    report = {"device": device, "dtype": "float32", "checkpoint_sha256": checkpoint_hash,
              "holdout_sha256": manifest["splits"]["holdout"]["sha256"],
              "max_tokens": manifest["max_tokens"], "results": {}}
    all_outcomes = {}
    for name, rows in {"holdout": holdout, **diagnostics}.items():
        outcomes = score(rows, model, tokenizer, render, manifest["max_tokens"], device)
        all_outcomes[name] = outcomes
        report["results"][name] = summarize(rows, outcomes)
    report["matched_original_and_inverted"] = summarize(holdout, [
        (original_win and replaced_win, original_tie and replaced_tie)
        for (original_win, original_tie), (replaced_win, replaced_tie)
        in zip(all_outcomes["holdout"], all_outcomes["evidence_inverted"], strict=True)
    ])
    with args.output.open("x", encoding="utf-8") as file:
        json.dump(report, file, indent=2)
        file.write("\n")
    print(json.dumps(report["results"], indent=2))


if __name__ == "__main__":
    main()
