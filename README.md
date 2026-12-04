# ReferenceForge

ReferenceForge is a source-backed weather, blockchain and numerical Provider with a separate evidence-evaluation toolkit. The planned Season II entries are **Miners / Providers** and **Evaluators**. The deadline is **1 December 2026 at 23:59 UTC / 2 December at 05:29 IST**.

Start with the [official-rule summary](docs/SEASON_II_RULES.md), [submission fields](docs/H2_SUBMISSION_FIELDS.md) and [checklist](docs/SUBMISSION_CHECKLIST.md).

| Entry | Latest verified status |
|---|---|
| Miners / Providers | Hosted current temperature passed the current Telegraph contract. Hosted forecast reports schema versions 3/3 and the live contract expects 4/4. A current active owned registration is unverified after the Sepolia Diamond change. |
| Evaluators | The [public reviewer page](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/) includes ten runnable checkers. All 55 replay cases passed over HTTP. Comparator 435 is historical evidence. |
| GitHub eligibility | The required bounties repository star is publicly visible for `0xsaroj001`. |
| H2 submission | Final receipts remain unverified. |

See the [network evidence](docs/NETWORK_STATUS.md), [Evaluator handoff](docs/EVALUATOR_SUBMISSION.md) and [documentation index](docs/INDEX.md).

## Reproduce locally

Install Node.js 24 or newer and the locked dependencies.

~~~powershell
npm ci
npm test
node tools/check-provider-weather-mission.mjs --direct-only
~~~

The weather check records live direct results, schema checks and controlled refusals. It uses public HTTP endpoints without an account or Telegraph credits. For offline evaluation, use the ten-checker ZIP in the [Evaluator handoff](docs/EVALUATOR_SUBMISSION.md), extract it and run `node evaluator-v2/verify-portfolio.mjs`.

Historical release receipts and private research live in ignored folders. For network operations, start with the current deployment and owner readback. Earlier signing and bond walkthroughs apply to their recorded deployments.
