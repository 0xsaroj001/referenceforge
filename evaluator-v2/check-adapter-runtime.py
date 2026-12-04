"""Run a private holdout through a local Telegraph adapterexec process."""

import argparse
from collections import defaultdict
import hashlib
import json
import math
import os
from pathlib import Path
import re
import socket
import struct
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from tokenizers import Tokenizer


def input_root(batch):
    # Match BatchInputRoot in the pinned kit's pkg/wasm/remote/remote.go.
    leaves = []
    for index, question in enumerate(batch):
        ids = question["tokens"]
        encoded = json.dumps({"input_ids": ids, "attention_mask": [1] * len(ids)}, separators=(",", ":"))
        leaves.append(f"{index}:{hashlib.sha256(encoded.encode()).hexdigest()}")
    return hashlib.sha256("\n".join(sorted(leaves)).encode()).hexdigest()


def check(executor: Path, root: Path, family_dir: Path, limit: int | None, run_label: str,
          first_batch_pairs: int, reference_package: Path | None = None):
    family = family_dir.name
    run = family_dir / ("native-reference" if reference_package else "pilot")
    if reference_package:
        run.mkdir(exist_ok=True)
    package = reference_package or run / (family + ".safetensors")
    spec = json.loads((root / "foundation.json").read_text(encoding="utf-8"))
    holdout = (family_dir / "holdout.jsonl").read_bytes()
    manifest = json.loads((family_dir / "manifest.json").read_text(encoding="utf-8"))
    tokenizer_path = root / "tokenizer.json"
    assert hashlib.sha256(tokenizer_path.read_bytes()).hexdigest() == spec["tokenizer_hash"]
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    # Each request item is a single token sequence. The executor treats every
    # supplied token as attended, so batch padding would become model input.
    tokenizer.no_padding()
    max_tokens = manifest.get("max_tokens", 256)
    assert isinstance(max_tokens, int) and 1 <= max_tokens <= 512
    tokenizer.enable_truncation(max_length=max_tokens)
    assert hashlib.sha256(holdout).hexdigest() == manifest["splits"]["holdout"]["sha256"]
    rows = [json.loads(line) for line in holdout.splitlines()]
    if limit is not None:
        rows = rows[:limit]
    assert rows
    adapter_hash = subprocess.check_output(
        ["node", "--input-type=module", "-e",
         "import {keccak256} from 'ethers'; import {readFileSync} from 'node:fs';"
         "console.log(keccak256(readFileSync(process.argv[1])).slice(2));", str(package)],
        text=True
    ).strip()
    from float_runtime.train_adapter import render
    tokens = tokenizer.encode_batch([
        render(row["prompt"], row[side]) for row in rows for side in ("chosen", "rejected")
    ])
    first_batch_size = min(first_batch_pairs * 2, len(tokens))
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]

    env = os.environ.copy()
    env.update(FOUNDATION_MODEL_PATH=str(root / spec["onnx"]),
               FOUNDATION_MODEL_HASH=spec["foundation_hash"],
               FOUNDATION_ENGINE_WASM_PATH=str(root / "foundation_engine.wasm"),
               FOUNDATION_ENGINE_WASM_HASH=hashlib.sha256((root / "foundation_engine.wasm").read_bytes()).hexdigest())
    with (run / f"{run_label}.log").open("w", encoding="utf-8") as log, subprocess.Popen(
        [str(executor), "--package", str(package), "--listen", f"127.0.0.1:{port}"],
        env=env, stdout=log, stderr=log
    ) as server:
        def ask(batch):
            questions = [{"tokens": token.ids} for token in batch]
            root_hash = input_root(questions)
            request = Request(f"http://127.0.0.1:{port}/", data=json.dumps({
                "batch": questions,
                "foundation_hash": spec["foundation_hash"],
                "tokenizer_hash": spec["tokenizer_hash"],
                "adapter_hash": adapter_hash,
                "input_root": root_hash,
            }).encode(), headers={"Content-Type": "application/json"})
            start = time.monotonic()
            with urlopen(request, timeout=1800) as response:
                result = json.load(response)
            elapsed = time.monotonic() - start
            assert result["foundation_hash"] == spec["foundation_hash"]
            assert result["tokenizer_hash"] == spec["tokenizer_hash"]
            assert result["adapter_hash"] == adapter_hash and len(result["results"]) == len(batch)
            assert result["input_root"] == root_hash
            for item in result["results"]:
                assert isinstance(item["score"], int) and 0 <= item["score"] <= 0xFFFFFFFF
                assert math.isfinite(struct.unpack("<f", struct.pack("<I", item["score"]))[0])
            return result, elapsed

        try:
            deadline = time.monotonic() + 45
            while True:
                try:
                    first, elapsed = ask(tokens[:first_batch_size])
                    break
                except HTTPError:
                    raise
                except URLError:
                    if server.poll() is not None or time.monotonic() >= deadline:
                        raise
                    time.sleep(0.5)
            repeated, repeat_elapsed = ask(tokens[:first_batch_size])
            assert first == repeated
            values = [
                struct.unpack("<f", struct.pack("<I", item["score"]))[0]
                for item in first["results"]
            ]
            for offset in range(first_batch_size, len(tokens), 8):
                result, _ = ask(tokens[offset:offset + 8])
                for item in result["results"]:
                    score = struct.unpack("<f", struct.pack("<I", item["score"]))[0]
                    assert math.isfinite(score)
                    values.append(score)
        finally:
            server.terminate()

    wins = sum(a > b for a, b in zip(values[::2], values[1::2]))
    ties = sum(a == b for a, b in zip(values[::2], values[1::2]))
    slices = defaultdict(lambda: {"pairs": 0, "wins": 0, "ties": 0})
    for row, chosen, rejected in zip(rows, values[::2], values[1::2], strict=True):
        if "negative_type" in row:
            result = slices[row["negative_type"]]
            result["pairs"] += 1
            result["wins"] += chosen > rejected
            result["ties"] += chosen == rejected
    report = {
        "family": family, "local_only": True, "holdout_sha256": manifest["splits"]["holdout"]["sha256"],
        "package_sha256": hashlib.sha256(package.read_bytes()).hexdigest(), "adapter_hash": first["adapter_hash"],
        "pairs": len(rows), "wins": wins, "ties": ties, "accuracy": wins / len(rows),
        "reference_package": reference_package is not None,
        "by_negative_type": dict(slices),
        "max_tokens": max_tokens, "first_batch_repeat_bit_exact": True,
        "first_batch_items": first_batch_size, "first_batch_seconds": round(elapsed, 2),
        "first_batch_repeat_seconds": round(repeat_elapsed, 2), "input_root_echo_verified": True,
        "scope": "Native Foundation Model reward logits on the recorded local holdout subset."
    }
    (run / f"{run_label}-result.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--executor", type=Path, required=True)
    parser.add_argument("--foundation", type=Path, required=True)
    parser.add_argument("--reference-package", type=Path, help="score the same frozen slice with a baseline package")
    parser.add_argument("--limit", type=int, help="score the first N pairs of the frozen holdout")
    parser.add_argument("--run-label", default="executor", help="name for the output log and report")
    parser.add_argument("--first-batch-pairs", type=int, default=1, choices=range(1, 16), metavar="1-15",
                        help="pairs in the first repeated HTTP batch")
    parser.add_argument("family_dir", type=Path, nargs="+")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", args.run_label):
        parser.error("--run-label must contain lowercase letters, digits, or single hyphens between words")
    for family_dir in args.family_dir:
        check(args.executor.resolve(), args.foundation.resolve(), family_dir.resolve(),
              args.limit, args.run_label, args.first_batch_pairs,
              args.reference_package.resolve(strict=True) if args.reference_package else None)
