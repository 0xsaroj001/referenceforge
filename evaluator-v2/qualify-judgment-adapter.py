"""Export a passing held-out run with the official Telegraph kit and smoke its executor."""

import argparse
from hashlib import file_digest
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from tokenizers import Tokenizer


KIT_REVISION = "1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd"
BASE_SHA = "340ac08b74eef0d7bdec2d7981a6a3d4249bf0e6aab60634b72ad02c2b8023a9"
FOUNDATION_FILES = {
    "foundation.json": "f7de64b999acd3f735118fbe5999abf251fdf188f9797e3a4e36c54ee9e4dbbe",
    "foundation_lora_fp32.onnx": "0a49b325304bb4cf292e683929689d0457966be264f60bfc94d0072b614bf8e6",
    "foundation_engine.wasm": "77643d6e1176ab8744801cef93ccb844d0136ed32b8daa865d541f37d13292de",
    "tokenizer.json": "67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456",
}


def digest(path):
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def normalized_tokenizer(path):
    tokenizer = Tokenizer.from_file(str(path))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    return json.loads(tokenizer.to_str())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("corpus", "foundation", "executor", "kit", "hub-cache"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--export-only", action="store_true", help="defer the memory-intensive runtime check")
    args = parser.parse_args()
    corpus, foundation, executor, kit, hub_cache = map(
        Path.resolve, (args.corpus, args.foundation, args.executor, args.kit, args.hub_cache))
    run = corpus / "pilot"
    manifest = json.loads((corpus / "manifest.json").read_text(encoding="utf-8"))
    result = json.loads((run / "result.json").read_text(encoding="utf-8"))
    family = manifest["family"]
    assert family == result["intent"] == corpus.name
    assert result["verdict"] == "PASS" and result["gate_split"] == "test" and result["pairwise_accuracy"] >= 0.70
    assert result["beats_length_baseline"] and result["n_eval"] == manifest["splits"]["holdout"]["pairs"]
    assert result["base_model_sha256"] == BASE_SHA
    assert result["tokenizer_sha256"] == manifest["tokenizer_sha256"] == FOUNDATION_FILES["tokenizer.json"]
    for split, record in manifest["splits"].items():
        assert digest(corpus / f"{split}.jsonl") == record["sha256"], split
    for name, expected in FOUNDATION_FILES.items():
        assert digest(foundation / name) == expected, name
    assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=kit, text=True).strip() == KIT_REVISION
    assert not subprocess.check_output(["git", "status", "--porcelain"], cwd=kit, text=True).strip()

    adapter = run / "adapter"
    tokenizer = foundation / "tokenizer.json"
    assert normalized_tokenizer(adapter / "tokenizer.json") == normalized_tokenizer(tokenizer)
    staged = run / "export-input"
    staged.mkdir(exist_ok=False)
    for name in ("adapter_config.json", "adapter_model.safetensors", "reward_head.pt"):
        shutil.copyfile(adapter / name, staged / name)
    shutil.copyfile(tokenizer, staged / "tokenizer.json")

    env = dict(os.environ, HF_HUB_OFFLINE="1", HF_HUB_CACHE=str(hub_cache))
    package = run / (family + ".safetensors")
    subprocess.run([
        sys.executable, "-m", "float_runtime.export_adapter", "--adapter", str(staged),
        "--intent", family, "--class", "judgment", "--foundation", str(foundation / "foundation.json"),
        "--max-tokens", str(manifest["max_tokens"]), "--out", str(package)
    ], cwd=kit, env=env, check=True)
    # The pinned exporter serializes the metadata separately for its log and the file.
    print(f"On-disk package SHA-256 {digest(package)}", flush=True)
    if args.export_only:
        return
    evaluator_dir = Path(__file__).resolve().parent
    runtime_check = evaluator_dir / "check-adapter-runtime.py"
    sys.path.insert(0, str(kit))
    from runpy import run_path
    sys.argv = [str(runtime_check), "--executor", str(executor),
                "--foundation", str(foundation), "--limit", "15", str(corpus)]
    run_path(str(runtime_check), run_name="__main__")


if __name__ == "__main__":
    main()
