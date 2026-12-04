# V2 candidate and owner handoff

> Historical owner handoff for the retired Diamond. Use the new deployment for current verification. [19 November network status](NETWORK_STATUS.md)

Latest live status, 3 November 2026 at 14:12 UTC: public runtime **0.7.0** and active miner **4889** serve the place descriptor's five concrete Intents; hosted and indexed SHA-256 agree. Registration 45 is now **superseded**, with its 1120-case/zero-mismatch gate preserved; temperature remains routed through WEATHER_CHECK, currently champion 59. Read [live status](LIVE_STATUS_2026-11-03.md), [current deployment](DEPLOYMENT.md) and [admission/review](ADMISSION_AND_REVIEW.md) first. The following dated 0.6.0 evidence is retained as history; do not repeat its completed upload/funding/registration steps.

## Verified public release, 30 October

Cloudflare version: `ddc3670b-40d5-40bf-84ab-2e732c5bde9c`. Public origin: https://referenceforge.0xsaroj001.workers.dev. Hosted descriptor: https://referenceforge.0xsaroj001.workers.dev/referenceforge-v2.yaml, SHA-256 `0x4e9c7fc3f73d392041fbbca8ac8bf873478f25549def29c0bf9b02ee22ad8492`.

The release repeated 505 tests, local runtime gates, descriptor validation, dry build and the 14-module/10-asset boundary audit. The initial post-upload smoke timed out before completing; that failure remains preserved. A separate bounded public recheck passed all five source-backed workflows, all ten hashes, required-input failures and private-path checks. No second upload was needed. These direct checks establish hosted behavior, not authenticated node shaping, sustained uptime, independent quality or network admission.

Two owner-terminal attempts failed at Cloudflare service-metadata authentication with code10000. The agent's explicitly authorized execution succeeded against the same fixed account and Worker; the session difference's cause remains unestablished. The Cloudflare target was not changed. No registry transaction, wallet signature, evaluator-corpus upload or H2 submission occurred. Current local receipt: `reports/v2-provider/authorized-release-2026-10-30.json`; public checks: `public-worker-smoke-live.json`. Reports remain local.

## Implemented compatibility slice

| Concrete intent | Candidate endpoint | Tested subset |
|---|---|---|
| MACRO_ECONOMIC_INDICATOR_GENERAL | `/v2/macro` | Annual World Bank unemployment only; ISO country code and exact year |
| ONCHAIN_TX_LOOKUP_GENERAL | `/v2/tx` | Base/Base Sepolia mined inclusion; native ETH, no contract creation, pending or unknown fabricated numbers |
| WALLET_BALANCE_CHECK_GENERAL | `/v2/wallet` | Base/Base Sepolia native ETH, hex address; no ENS or token metadata |
| WEATHER_CHECK_TEMPERATURE | `/v2/weather/current` | NWS US land coordinates; recent nearby actual observation |
| WEATHER_FORECAST_GENERAL | `/v2/weather/forecast` | Narrow coordinate-only US subset, complete 1..48 future hourly windows |

The forecast contract describes city/place names and permits 240 hours. This candidate's explicit coordinate subset does not establish full intent coverage. Token tickers, ENS and ERC20 symbols are refused rather than invented. Lossy JSON numeric conversion is refused. Canonical fields are returned at the root with original source evidence under `evidence`; node shaping and `field_status` are not fabricated by our handler.

All ten original service families remain in legacy routes/source. Five incompatible or unverified families are excluded from the candidate's advertised list: daily FX, daily currency conversion, typed transfer verification with absent live schema, chainless block metric verification and numeric storm-risk prediction. Exclusion is not deletion of the existing implementation.

The descriptor uses native canonical inputs and actual response paths. Numeric output units exactly match the captured official contracts in `contracts/v2-intents.json`; for example, whole native/token units, never a guessed ETH-to-wei conversion. See the [official mapping grammar](https://anjoman.ai/docs/miners/yaml-config).

## Checks and limits

The full local suite passes **505/505** tests after RPC, validation, release-guard, bond and Evaluator baseline additions. This includes 49 Evaluator code/harness tests, 12 bond cases, 11 new RPC cases and eight release/validation cases. Tests cover real parsers with mocked source transports, source disagreement, exact units, strict inputs, refusal behavior, shared Worker concurrency and private-file boundaries.

Pinned Wrangler 4.152.0 compiled the candidate in dry-run mode. Bundle audit passed 14 allowed original modules and ten assets. All eight previously public artifacts retain their downloaded bytes. No research, evaluator question catalogue, wallet code or credential is bundled. The old comparator artifact is preserved for URL compatibility, not reactivated as a new Evaluator contribution.

Local workerd verified health, all ten asset hashes, required-input errors, legacy route retention and private-path refusal. After replacing the faulty anonymous source with official Base RPC, **all five live-source workflows passed canonical response-field checks**, including native wallet and a real mined zero-value transaction. See [the exact RPC diagnosis](V2_RPC_VERIFICATION.md). Original dRPC error27 and the first conformance-checker's incorrect uniform-evidence assumption remain preserved separately. A subsequent 30 October public check also passes all five V2 cases on the configured deployment; it remains distinct from platform shaping/admission.

Original local release receipt: `reports/v2-current/release-check.txt`; local live conformance: `reports/v2-provider/worker-smoke-live.json`; package: `prepared.json` and `bundle-audit.json`. The 30 October public release evidence is identified above. Historical reports/failures remain. These checks do not establish platform acceptance, admission, scores, H2 adoption or submission. The [Cloudflare dry-run reference](https://developers.cloudflare.com/workers/wrangler/commands/workers/) defines compilation without public deployment.

Platform verification: the old documented validation URL returned 404. Current official Earn JavaScript calls `POST https://anjoman.ai/api/registrations/validate`; an anonymous request returned 401. Login is required. No authenticated browser session is connected for the agent, and no bypass or operator secret is used. Owner platform validation remains required after upload. `node tools/validate-v2.mjs --local` checks canonical mappings and units; it does not claim the platform's full private schema passed.

## Reproduce without signing

From the project directory:

```powershell
npm test
node tools/verify-v2-deployment.mjs --intent-count 5
node tools/prepare-v2-deployment.mjs
npm run build:v2:worker
node tools/audit-v2-bundle.mjs
```

Preparation fetches our existing eight public assets and health once, checks their immutable pins, then renders the two candidate assets locally. It uploads nothing. In one terminal run `npm run dev:v2:worker`; in another run `node tools/smoke-v2.mjs`. Optional `--live` performs five bounded source workflows with canonical field/version/range checks. It fails if any fails and preserves results. These samples are not sustained availability or independent quality benchmarks.

## Owner-only deployment, then validation

The tested all-in-one local release check is:

```powershell
cd "C:\Users\hyada\OneDrive\Documents\Work-Related\Hackathons\Telegraph hackathon sarojyadav"
node tools/release-v2.mjs --check
```

This runs all tests, pinned preparation, local contract validation, dry-run build and bundle audit, stopping on failures. The separate explicit upload mode is `node tools/release-v2.mjs --deploy`. It repeats these gates, targets the existing account/Worker with `--keep-vars`, verifies hosted bytes and runs direct public V2 live checks. The agent executed it on 30 October only after the owner's direct request to handle deployment. It performs no wallet, approval, registration or token operation. The first smoke timeout prevented the helper's final owner-run receipt from being written; the separate authorized-release receipt documents the actual upload and successful bounded recheck accurately.

The 30 October authorized upload is complete, and `https://referenceforge.0xsaroj001.workers.dev/referenceforge-v2.yaml` now has verified hosted bytes matching the hash above. Do not redeploy merely to continue onboarding. Run authenticated platform schema/sandbox validation before registration.

There is deliberately no new signing command yet. Exact bond semantics are now verified in [the bond report](V2_BOND_REQUIREMENTS.md): this five-intent replacement required **0.088021503623520837 MACHINA**, not the full five-intent quote. Amounts can change. The owner still has zero MACHINA/allowance. Obtain free test MACHINA through the authenticated [official faucet](https://anjoman.ai/dashboard/faucet), subject to eligibility/pool availability, then run `node tools/inspect-v2-bond.mjs`. Platform acceptance, fresh owner review, separate token approval and duplicate-safe execution remain required. Do not run old Base repair/update tools.

## Other track

The original [Evaluator contribution](../evaluator-v2/README.md) now includes frozen baseline comparisons:16 separate response-format pairs (14 strict wins,2 ties, matching shape-only), plus20 balanced evidence controls (20 correct versus12 for chain/status-only, which made8 unsafe accepts).49 code/harness tests pass. Extra finality and invoice-payment claims remain genuine blind spots; the audit was not tuned on the frozen holdout. All examples remain synthetic/local. No current same-Intent serving adapter resolved for a real model comparison. This is not a trained adapter, admitted pool, independent accuracy proof or submission; the old comparator remains stopped.
