# Three new ReferenceForge comparator packages

Local release: 19 November 2026 (updates the 16 November packages). **Built and tested locally; not deployed, registered or accepted by Anjoman.** The existing WEATHER_CHECK registration is unchanged. These packages are deterministic evaluators, not trained judgment adapters.

## Closing status, 19 November 2026

Local implementation, testing and packaging are complete for all three families below. The full repository suite passed **689 tests, zero failures**. Each rebuilt ZIP was extracted into a fresh folder and passed its standalone verifier over actual loopback HTTP: **868 numeric cases repeated twice and four domain fixtures**. All three also rejected a deliberately modified identity file; the original files were restored after this check.

The release ZIPs are in `reports/three-evaluators-local/packages/`: `CRYPTO_PRICE.zip`, `CURRENCY_EXCHANGE.zip`, and `SSL_VERIFICATION.zip`. Their checksums and artifact identities are recorded in that folder's `release.json` and `SHA256SUMS.txt`. Evidence is local under `reports/three-evaluators-review-2026-11-19/`: `full-tests.txt`, `official-differential.json`, `workerd-check.txt`, and `clean-package-results.json`.

**Public submission links ready: zero for these three new packages.** No Cloudflare login, deployment, new registration or submission was completed in this local phase. The next phase is verified account login, deployment of the three tested packages, public byte/endpoint verification, and preparation of the exact submission fields. Network admission and owner submission remain unverified. Work stops here at the user's request; no background deployment or training is scheduled.

This closing status updates workspace documentation only. The verified ZIPs retain their packaged README and recorded checksums; they have not been regenerated for this documentation-only update.

The 19 November reliability review reproduced and fixed two defects: a supplied abort signal was ignored while waiting for the request body, and the endpoint identity changed when its caller mutated the original identity object. The executor now honors abort, releases the reader without waiting for a stalled cancellation hook, and snapshots its identity. Each family endpoint admits at most eight simultaneous scoring requests per executor; excess requests receive HTTP 503 with `Retry-After: 1`. Health checks remain available, and success, error and cancellation all restore capacity. This is a per-executor safeguard, not a distributed traffic limit or a load-test throughput claim. It reacts to cancellation when the hosting runtime signals it.

A separate execution of the published MIT-licensed Go reference at official commit `1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd` checked all three binaries. Each has **807 exact matches, zero in-domain mismatches, and 61 explicit refusals** in the 868-case suite. Those refusals cover zero truth and the declared unsafe signed-overflow domains; they are not matches to the reference's wrapping arithmetic. The WASM hashes and scoring behavior are unchanged. The ZIPs change because the runnable reliability fixes and documentation changed. Old ZIPs and the reproduced failures remain archived locally.

| Registration family | Concrete Intent covered | What is compared |
|---|---|---|
| `CRYPTO_PRICE` | `CRYPTO_PRICE_USD` | An already-scaled USD price against the node's reference |
| `CURRENCY_EXCHANGE` | `CURRENCY_EXCHANGE_CONVERT` | An already-scaled converted amount against the reference |
| `SSL_VERIFICATION` | `SSL_VERIFICATION_CERT` | The node-encoded certificate-validity result |

Current public node readback confirms all three families are deterministic and use comparison code 0 with tolerance 0. Each package also implements all documented comparison codes for the node's correctness gate. The arithmetic is shared with original ReferenceForge Comparator v2. The extra executable `referenceforge_family_id` export binds a package to its intended endpoint; the endpoint rejects a wrong-family artifact. It is a packaging integrity feature, not extra judgment intelligence. The binaries have different hashes because their executable family identities differ.

Adding three registrations alone has weak demonstrated hackathon winning value: existing comparators already pass the prescribed reference rule. This release establishes reproducible packaging and compatibility tests. It does not establish better measurement accuracy, independent usage, a missing mission capability or awards. No hidden test results or current-champion superiority are claimed.

## Verify an extracted ZIP

Extract each ZIP into a separate empty folder. Install Node.js 24+ if needed; no npm packages, account or key are needed for these commands:

```powershell
node verify.mjs
node serve.mjs 8811
```

`verify.mjs` checks the package manifest, starts an ephemeral loopback HTTP server, verifies downloaded WASM bytes, and runs 868 numeric vectors twice plus four family fixtures. It then closes the server. It makes no external requests. `serve.mjs` keeps a local server running; choose different ports (8811, 8812, 8813) if running all three at once. Ctrl+C stops it.

Local routes are `/health`, `/run` (POST JSON), and `/<FAMILY>.wasm`. These loopback URLs are for testing and **cannot be submitted to Anjoman**. `identity.json` identifies the family, SHA-256 and keccak256. `examples.json` contains the exact request body string and expected response. Changing original package files deliberately fails the manifest check; use a copy for experiments.

Example POST body, using already-scaled integers:

```json
{"batch":[{"ground_truth_value":1000000,"miner_value":1000000,"spec":[0,0]},{"ground_truth_value":1000000,"miner_value":1000001,"spec":[0,0]}]}
```

Expected result:

```json
{"results":[{"score":10000},{"score":0}]}
```

The comparator never fetches a quote, performs a currency conversion, or checks a certificate. The node supplies the reference and normalized candidate values. The family fixtures exercise exact matches, one-unit errors, scale errors, inverted conversion values and encoded-boolean disagreement; they are synthetic protocol examples. Decimal scaling and boolean encoding belong to the node, not this service. Zero truth is explicitly refused per the documented ABI. Signed overflow domains retain the prior explicit refusal behavior.

## Local checks completed

- Each WASM: no imports, five expected exports (four protocol exports plus our identity), 32 independent live allocations, exhaustion, invalid-pointer refusal, zeroization and 2 MiB memory bound.
- Each artifact: 868 reference vectors, repeated twice; all four numeric comparison codes, low-32-bit code interpretation, signed extremes, saturating arithmetic, zero truth and seeded stress cases. Four additional family fixtures.
- Each executor: exact int64 JSON, concurrent requests, malformed/duplicate JSON, invalid ranges, content types, methods and one-MiB request limit.
- Lifecycle regressions: already-aborted and subsequently aborted inputs, stalled cancel hooks, eight-request admission limit, recovery after abort/errors, separate executor capacity and caller mutation of identity. The cancellation/capacity probe also passes in the actual local workerd runtime.
- Each actual Worker bundle: project-pinned Wrangler dry build, local workerd HTTP scoring repeated twice, static WASM readback, HEAD support, concurrent scoring and private-path refusal. Only allowlisted source modules and the single WASM asset are bundled.
- Original frozen weather artifact and historical evaluator data are preserved. Private corpora, raw source captures, session state and credentials are outside these ZIPs and Worker assets.

The pinned Wrangler is 4.152.0. Its workerd supports compatibility dates through 2026-10-26, so that date is explicitly retained for these packages. An initial check with today's date failed to start; the failure is preserved locally. No dependency was silently upgraded, and the same supported date is used by the tested deployment configurations.

## Rebuild in the source workspace

Prerequisites: installed project dependencies, Rust with `wasm32-unknown-unknown`, Node.js 24+, and Python 3. Builds use offline Cargo and a generated dependency-free lockfile.

```powershell
node tools/build-three-evaluators.mjs
node --test test/family-comparator.test.mjs
node tools/check-three-evaluators.mjs
python tools/package-three-evaluators.py
```

From a standalone ZIP the Rust artifact can be reproduced with:

```powershell
$env:RUSTFLAGS='-C link-arg=--max-memory=2097152 -C link-arg=-zstack-size=65536'
cargo build --offline --locked --manifest-path source/Cargo.toml --release --target wasm32-unknown-unknown
```

Compiler version and exact original build command are in `BUILD.json`. Build/test output inside the extracted folder adds files; perform source rebuilds in a separate copy from the manifest-verified kit.

## Deployment and submission — later phase

The three configs target the previously specified Saroj Cloudflare account ending `34b5` and three new Worker names. Before any deployment, verify the visible `sarojyadav123001@gmail.com` profile and service identity under the repository's account lock. Do not use the older account ending `71ca`. There are no secrets or external service bindings in these Workers. Only the WASM in `public/` is served as an asset.

After verified Cloudflare login, deploy each package using the project-pinned Wrangler and its own `wrangler.jsonc`. Do not deploy the original weather Worker. Then run the source workspace's `node tools/verify-three-evaluators-public.mjs`. That command performs anonymous public checks and emits exact submission fields only if all three artifacts, identities and runnable outputs pass. Until it passes, there are **no verified public submission links for this release**.

The intended Worker names are `referenceforge-crypto-price`, `referenceforge-currency-exchange`, and `referenceforge-ssl-verification`. Planned URLs are intentionally not presented as working links. Node admission, duplicate-hash checks, fresh bond/allowance requirements and owner registration remain separate from local success. The form must preserve the runnable URL; if it offers no runnable field, do not submit an incomplete registration.

Use the family name from the first column at [Anjoman Evaluators](https://anjoman.ai/dashboard/eval), not the concrete child name. The intended payout wallet remains `0xfec66e0f5c64296ff190edced88c781eeedfd9d3`; verify the connected wallet before signing. No signature, transaction, registration, pool upload, spending or deployment is performed by the local build, test or packaging commands.

References: [Anjoman comparator ABI, family registration and runnable requirements](https://anjoman.ai/docs/scoring/build-a-scoring-module), [Cloudflare configuration](https://developers.cloudflare.com/workers/wrangler/configuration/).
