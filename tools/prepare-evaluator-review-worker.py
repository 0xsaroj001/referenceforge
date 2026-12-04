"""Stage only the verified public reviewer ZIP and its example data."""
from hashlib import sha256
import json
from pathlib import Path
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
NAME = "ReferenceForge-H2-Ten-Evaluators.zip"


def prepare(path):
    contents = path.read_bytes()
    digest = sha256(contents).hexdigest()
    assert digest == path.with_suffix(".sha256").read_text(encoding="utf-8").split()[0]
    with zipfile.ZipFile(path) as release:
        manifest = json.loads(release.read("manifest.json"))
        assert manifest["format"] == "referenceforge-evaluator-portfolio-v1"
        assert len(manifest["intents"]) == 10 and manifest["cases"] == 55
        assert len(release.namelist()) == len(manifest["files"]) + 1
        assert set(release.namelist()) == set(manifest["files"]) | {"manifest.json"}
        for name, expected in manifest["files"].items():
            data = release.read(name)
            assert sha256(data).hexdigest() == expected, "Changed member: " + name
            if name.endswith(".mjs"):
                assert (ROOT / name).read_bytes() == data, "Code differs from the staged ZIP: " + name
        examples = json.loads(release.read("examples.json"))
    assert len(examples["cases"]) == manifest["cases"]
    assert sorted({case["intent"] for case in examples["cases"]}) == manifest["intents"]
    assert all(len(case["id"]) <= 100 and all(c.isascii() and (c.isalnum() or c == "-") for c in case["id"])
               for case in examples["cases"])

    public = ROOT / "deploy/evaluator-review-public"
    public.mkdir(exist_ok=True)
    assert all(child.name == NAME and child.is_file() for child in public.iterdir()), "Unexpected static asset"
    (public / NAME).write_bytes(contents)
    generated = ROOT / "dist/evaluator-review-data.json"
    generated.parent.mkdir(exist_ok=True)
    generated.write_text(json.dumps({"archive_sha256": digest, "examples": examples}), encoding="utf-8")
    print(json.dumps({"intents": len(manifest["intents"]), "examples": manifest["cases"], "archive_sha256": digest}))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python tools/prepare-evaluator-review-worker.py <reviewer.zip>")
    prepare(Path(sys.argv[1]))
