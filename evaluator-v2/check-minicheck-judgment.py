"""Compare a MiniCheck PEFT checkpoint and the live generic package on frozen pairs."""

import argparse
import gc
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

KIT_REVISION = "a2f02cd52bff4e2969d5db01658806a2daa22cf5"
BASE_MODEL = "lytang/MiniCheck-DeBERTa-v3-Large"
BASE_REVISION = "2f2d01a54fa022a7ffadb76260e1ea8bc88c82bb"
BASE_SHA = "32ced784f4831d5f324a072e43b96d4072cac4bf41042bc42243605ffbbccbdf"
FOUNDATION_SHA = "675c4647469e021e184631ad5bf2b68ca518fcdc192100eee439a420a757300c"
TOKENIZER_SHA = "8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4"
GENERIC_SHA = "195401ddfdb2a8970a2c9490bfc8bfdfae8ada1e5de5e8c6abff20380eb3caa9"
PROJECTIONS = {"attn.query": "query_proj", "attn.value": "value_proj"}


def generic_weights(package, model):
    import torch
    from peft import LoraConfig, TaskType, get_peft_model, get_peft_model_state_dict, set_peft_model_state_dict
    from safetensors import safe_open

    with safe_open(str(package), framework="pt", device="cpu") as opened:
        meta = opened.metadata()
        actual = (meta["intent"], meta["class"], meta["abi"], meta["foundation_hash"], meta["tokenizer_hash"])
        if actual != ("GENERIC", "judgment", "lora-v2", FOUNDATION_SHA, TOKENIZER_SHA):
            raise ValueError("Generic adapter has incompatible metadata")
        if set(json.loads(meta["target_modules"])) != PROJECTIONS.keys():
            raise ValueError("The generic package's projections changed")
        wrapped = get_peft_model(model, LoraConfig(task_type=TaskType.SEQ_CLS, r=int(meta["rank"]),
            lora_alpha=float(meta["alpha"]), target_modules=list(PROJECTIONS.values()), modules_to_save=["classifier"]))
        bindings = {"base_model.model.classifier.weight": ("head.weight", True),
                    "base_model.model.classifier.bias": ("head.bias", False)}
        for layer in range(model.config.num_hidden_layers):
            for key, proj in PROJECTIONS.items():
                for letter in ("A", "B"):
                    path = f"base_model.model.deberta.encoder.layer.{layer}.attention.self.{proj}.lora_{letter}.weight"
                    bindings[path] = (f"lora.{layer}.{key}.{letter}", True)
        if set(opened.keys()) != {name for name, _ in bindings.values()}:
            raise ValueError("Generic package tensor keys changed")
        tensors = {}
        for destination, (source, transpose) in bindings.items():
            tensor = opened.get_tensor(source)
            tensors[destination] = tensor.T.contiguous() if transpose else tensor

    expected = get_peft_model_state_dict(wrapped)
    if tensors.keys() != expected.keys() or any(
        value.shape != expected[name].shape or not torch.isfinite(value).all() for name, value in tensors.items()
    ):
        raise ValueError("Generic package differs from the expected PEFT layout")
    result = set_peft_model_state_dict(wrapped, dict(tensors))
    if result.unexpected_keys:
        raise ValueError("PEFT rejected some generic tensors")
    loaded = get_peft_model_state_dict(wrapped)
    if any(not torch.equal(loaded[name].cpu(), value) for name, value in tensors.items()):
        raise ValueError("PEFT changed a loaded generic tensor")
    return wrapped, int(meta["max_tokens"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("corpus", "kit", "hub-cache", "generic", "candidate", "output"):
        parser.add_argument(f"--{flag}", type=Path, required=True)
    args = parser.parse_args()
    check = runpy.run_path(str(Path(__file__).with_name("check-qa-recovery.py")))
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=args.kit, text=True).strip() != KIT_REVISION:
        raise ValueError("Unexpected MiniCheck kit revision")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=args.kit, text=True).strip():
        raise ValueError("Unexpected modifications to the official kit")
    manifest, rows = check["read_frozen"](args.corpus, "holdout")
    snapshot = args.hub_cache / "models--lytang--MiniCheck-DeBERTa-v3-Large" / "snapshots" / BASE_REVISION
    tokenizer_path = snapshot / "tokenizer.json"
    digest = check["digest"]
    if (digest(snapshot / "pytorch_model.bin") != BASE_SHA or digest(tokenizer_path) != TOKENIZER_SHA
            or digest(args.generic) != GENERIC_SHA or manifest["foundation_sha256"] != FOUNDATION_SHA
            or manifest["tokenizer_sha256"] != TOKENIZER_SHA):
        raise ValueError("Foundation, tokenizer, generic adapter or corpus identity changed")
    sys.path.insert(0, str(args.kit.resolve()))
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
    import torch
    from peft import PeftModel
    from tokenizers import Tokenizer
    from transformers import AutoModelForSequenceClassification, AutoTokenizer
    from float_runtime.train_adapter import _reward, check_tokenizer, render

    check_tokenizer(AutoTokenizer.from_pretrained(snapshot, local_files_only=True))
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    device = "cuda" if torch.cuda.is_available() else "cpu"
    def load_base():
        return AutoModelForSequenceClassification.from_pretrained(snapshot, num_labels=2, torch_dtype=torch.float32,
                                                                   attn_implementation="eager", local_files_only=True)
    report = {"runtime": "MiniCheck PyTorch, float32, unpadded", "device": device,
              "holdout_sha256": manifest["splits"]["holdout"]["sha256"], "models": {}}
    outcomes = {}

    def measure(name, trained, cap):
        trained = trained.eval().to(device)

        def reward(ids, mask):
            return _reward(trained, ids, mask)

        result, truncated = check["score"](reward, tokenizer, [], rows, cap, device, render)
        if truncated:
            raise ValueError(f"{name} truncated {truncated} inputs")
        outcomes[name] = result
        results = {"all": check["summarize"](rows, result), "max_tokens": cap}
        if manifest["family"] == "SENTIMENT_ANALYSIS":
            fresh = [(row, value) for row, value in zip(rows, result, strict=True) if str(row["gold_label"]) not in ("0", "1")]
            results["four_class_transfer"] = check["summarize"](
                [dict(row, source_domain=row["gold_label"]) for row, _ in fresh], [value for _, value in fresh]
            )
        report["models"][name] = results
        print(name, json.dumps(results), flush=True)

    candidate = PeftModel.from_pretrained(load_base(), args.candidate, is_trainable=False)
    measure("candidate", candidate, manifest["max_tokens"])
    del candidate
    gc.collect()
    if device == "cuda":
        torch.cuda.empty_cache()
    generic, generic_cap = generic_weights(args.generic, load_base())
    measure("generic_900112", generic, generic_cap)
    report["candidate_paired_improvement"] = check["paired_improvement"](
        rows, outcomes["candidate"], outcomes["generic_900112"]
    )
    with args.output.open("x", encoding="utf-8") as file:
        json.dump(report, file, indent=2)
        file.write("\n")


if __name__ == "__main__":
    main()
