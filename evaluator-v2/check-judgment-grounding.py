"""Measure a trained adapter with candidate rationales made identical."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

import torch
from peft import PeftModel
from transformers import AutoModelForSequenceClassification, AutoTokenizer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--kit", type=Path, required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.kit.resolve()))
    from float_runtime.train_adapter import Hyperparams, evaluate, pick_device, read_pairs_jsonl

    corpus = args.corpus.resolve()
    manifest = json.loads((corpus / "manifest.json").read_bytes())
    assert manifest["family"] in {"SENTIMENT_ANALYSIS", "TEXT_CLASSIFICATION"}
    holdout = (corpus / "holdout.jsonl").read_bytes()
    assert sha256(holdout).hexdigest() == manifest["splits"]["holdout"]["sha256"]
    assert sha256((args.base / "tokenizer.json").read_bytes()).hexdigest() == manifest["tokenizer_sha256"]
    rows = read_pairs_jsonl(corpus / "holdout.jsonl")
    controlled = []
    for row in rows:
        copy = dict(row)
        for side in ("chosen", "rejected"):
            answer = json.loads(row[side])
            answer["reason"] = "The judgment is based on the supplied text."
            copy[side] = json.dumps(answer, ensure_ascii=False)
        controlled.append(copy)

    device, dtype = pick_device()
    precision = dtype if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float32
    base = AutoModelForSequenceClassification.from_pretrained(
        str(args.base), num_labels=1, torch_dtype=precision, attn_implementation="eager", local_files_only=True)
    model = PeftModel.from_pretrained(base, str(corpus / "pilot" / "adapter"), is_trainable=False).to(device)
    tok = AutoTokenizer.from_pretrained(str(args.base), local_files_only=True)
    hp = Hyperparams(max_length=manifest["max_tokens"], eval_batch=4, gate_min_acc=0.70)
    original = evaluate(model, tok, rows, hp)
    result = evaluate(model, tok, controlled, hp)
    print(json.dumps({"family": manifest["family"], "pairs": len(rows), "ordinary_accuracy": original["pairwise_accuracy"],
                      "equal_generic_rationale_accuracy": result["pairwise_accuracy"],
                      "scope": "Same held-out prompts and labels, with identical generic rationales on both answers."}, indent=2))


if __name__ == "__main__":
    main()
