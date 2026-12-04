"""Assemble a local reviewer release from an explicitly pinned public-safe kit.

No private cases, trained adapters, account files, credentials or research are copied.
"""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_KIT = ROOT / "reports/evaluator-submission-2026-11-14/ReferenceForge-H2-Evaluator-Review.zip"
PUBLIC_SHA = "91ee7c24274bae271e16c52a5194a7809980978a9fb08457f0d3611e774e3160"
WASM_SHA = "2b56e8154600f04f6c42029c50cbf754eacb797482931fb463c11ea9435f44f0"
ALLOWED = {
    "README.md", "SHA256SUMS.txt", "contracts.json", "examples.json",
    "evaluator-v2/answer-envelope.mjs", "evaluator-v2/evidence.mjs",
    "evaluator-v2/exact-number-token.mjs", "evaluator-v2/replay-evidence.mjs",
    "evaluator-v2/strict-json.mjs", "evaluator-v2/transaction-evidence.mjs",
    "evaluator-v2/unemployment-evidence.mjs", "evaluator-v2/wallet-evidence.mjs",
    "evaluator-v2/weather-evidence.mjs", "src/decimal.mjs", "src/errors.mjs",
    "tools/lib/provider-tx-acceptance.mjs",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/package-evaluator-review.py <new-output.zip>")
    output = Path(sys.argv[1]).resolve()
    assert not output.exists(), "Refusing to overwrite an existing release"
    assert sha(PUBLIC_KIT.read_bytes()) == PUBLIC_SHA, "Pinned public kit changed"
    with zipfile.ZipFile(PUBLIC_KIT) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)) and set(names) == ALLOWED, "Unexpected archive member"
        files = {name: archive.read(name) for name in names if name != "SHA256SUMS.txt"}
    # Bind the release to the exact source that was tested in the workspace.
    for name, contents in files.items():
        if name.endswith(".mjs"):
            assert (ROOT / name).read_bytes() == contents, "Source drift: " + name
    wasm = (ROOT / "deploy/comparator-v2-public/referenceforge-comparator-v2.wasm").read_bytes()
    assert sha(wasm) == WASM_SHA, "Comparator artifact changed"
    files["comparator/referenceforge-comparator-v2.wasm"] = wasm
    for source, destination in [
        ("evaluator-v2/verify-reviewer-kit.mjs", "evaluator-v2/verify-reviewer-kit.mjs"),
        ("docs/EVALUATOR_SUBMISSION.md", "SUBMISSION.md"),
    ]:
        files[destination] = (ROOT / source).read_bytes()
    intro = (
        "# ReferenceForge complete reviewer package — 16 November 2026\n\n"
        "Four offline evidence evaluators and the already-registered Comparator v2. "
        "Start with `SUBMISSION.md` for current status, exact submission fields, limitations "
        "and the three-minute accessible demo. Registration 435 passed its recorded gate "
        "and is currently superseded; no duplicate registration is needed.\n\n"
        "Extract into an empty directory. With Node.js 24+, run:\n\n"
        "```powershell\nnode evaluator-v2/verify-reviewer-kit.mjs\n```\n\n"
        "Expected: 14 evidence examples, 612 comparator vectors repeated twice, "
        "and 32 isolated allocations. No installation, credentials, network calls or spending. "
        "Then follow the evidence walkthrough below. Edit a separate copy for experiments; "
        "the integrity verifier intentionally rejects altered or additional files.\n\n"
    )
    files["README.md"] = intro.encode() + files["README.md"]
    examples = json.loads(files["examples.json"])
    manifest = {
        "format": "referenceforge-evaluator-review-v1",
        "release_date": "2026-11-16",
        "examples": len(examples["cases"]),
        "intents": sorted({row["intent"] for row in examples["cases"]}),
        "origin_public_kit_sha256": PUBLIC_SHA,
        "files": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in sorted(files.items())},
    }
    files["manifest.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(name, (2026, 11, 16, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    digest = sha(output.read_bytes())
    output.with_suffix(".sha256").write_text(digest + "  " + output.name + "\n", encoding="utf-8")
    print(json.dumps({"path": str(output), "sha256": digest, "bytes": output.stat().st_size,
                      "files": len(files), "private_data_included": False}))


if __name__ == "__main__":
    main()
