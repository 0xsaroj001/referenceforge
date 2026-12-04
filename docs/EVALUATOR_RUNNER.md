# ReferenceForge Evaluator runner

The runner serves the ten Intent evidence checkers in the [Evaluator portfolio](EVALUATOR_PORTFOLIO.md). It runs against caller-supplied captures and canonical answer JSON. Each request returns accept, reject, or abstain. Replay checks evidence consistency. Source authenticity and Anjoman pool admission require separate proof.

## Reproduce locally

Use the repository's pinned Wrangler and Node.js 24. Build a fresh release in an unused local path, then stage its public assets.

~~~powershell
python tools/package-evaluator-portfolio.py reports/new-evaluator-release/ReferenceForge-H2-Ten-Evaluators.zip
python tools/prepare-evaluator-review-worker.py reports/new-evaluator-release/ReferenceForge-H2-Ten-Evaluators.zip
node node_modules/wrangler/bin/wrangler.js dev --config deploy/evaluator-review.wrangler.jsonc --local --ip 127.0.0.1 --port 8876
~~~

In a second terminal run `node tools/check-evaluator-review-worker.mjs http://127.0.0.1:8876`. The checker runs all 55 examples by GET and POST, checks the downloaded ZIP hash, and verifies invalid JSON, request limits and unknown routes.

## Reviewer API

- `GET /` lists direct links to all ten runnable checkers.
- `GET /catalog.json` lists the exact runnable paths and available examples.
- `GET /run/<INTENT>` runs a public success example. Add `?case=<id>` to run another example.
- `GET /examples/<INTENT>/<id>` returns the input needed to repeat an example using POST.
- `POST /run/<INTENT>` accepts `application/json` with `request`, `evidence` and `candidate`. Keep the candidate answer as a JSON string to preserve exact number tokens. The body limit is 64 KiB.
- `GET /ReferenceForge-H2-Ten-Evaluators.zip` downloads the pinned standalone replay package.

The hosted interface is for non-sensitive examples and reviewer inputs. It performs no source network calls during evaluation. For confidential inputs, run the same checker offline.

## Deployment target

The [public reviewer page](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/) and [runnable catalog](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/catalog.json) passed the complete HTTP readback on 20 November 2026. The release uses the repository's validated compatibility date and the reviewer ZIP as its sole static asset. The exact deployed archive SHA-256 is `63d7eeadf089b47946bbce6464b9e52f4224b6494b7eb4cfcbcb867aa7f30d28`.

For a subsequent authorized deployment, verify the signed-in identity and specify `--profile referenceforge-saroj` explicitly. The first attempt using only an isolated working-directory binding fell back to the default profile and Cloudflare rejected it. The explicit named profile deployed to the bound Saroj account. [Public verification report](../reports/evaluator-runner-2026-11-20/public-http.json)
