# ReferenceForge network status

Checked 19 November 2026 IST. Use this page for current network claims and the [Season II rules](SEASON_II_RULES.md) for competition requirements.

## Ethereum Sepolia deployment

Anjoman switched Diamonds on 17 November. The live Diamond is `0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b` on Ethereum Sepolia (`11155111`). The previous `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b` is retired. Its escrow balances do not carry over. The node URL remains `https://devnode.telegraphprotocol.com`. Treat all older Base and pre-switch Sepolia signing, allowance and release instructions as historical. [Anjoman deployment parameters](https://anjoman.ai/docs/protocol/addresses-and-params)

Public RPC reads at block **12169833** confirmed test USDC `0xcc194e1a843B658526D0D5C431f670028582Ae17`, six decimals, and a zero MACHINA token address on the new Diamond. `minerBondParams()` returned `[1000000, 100000, 70000, 9, 172800]` and `entityBonds()` returned `[5000000, 1000000, 5000000, 1000000]`. These are dated reads. Refresh the live quote for an exact candidate before any owner action.

## Miners / Providers

| Evidence | 19 November result |
|---|---|
| [Former miner 4889](https://devnode.telegraphprotocol.com/api/miners/4889) | HTTP 404 |
| [Miner 5239](https://devnode.telegraphprotocol.com/api/miners/5239) | HTTP 200, bound ReferenceForge owner and fee address, status `superseded` |
| [Catalogue and Intent listing](https://devnode.telegraphprotocol.com/engine/v1/intents/WEATHER_CHECK_TEMPERATURE/miners) | ReferenceForge appears as descriptor ID `1900999000`. Its registry-detail lookup returns 404. Current active owned registration remains unverified. |
| [Hosted descriptor](https://referenceforge.0xsaroj001.workers.dev/referenceforge-places-v2.yaml) | HTTP 200, SHA-256 `431fe66212568d452c647c69c9c3c26f464bc0babbac79ff83e03f74a860a168` |
| `WEATHER_CHECK_TEMPERATURE` | Direct HTTP 200. Request v3 / response v1 passed the current contract check. |
| `WEATHER_FORECAST_GENERAL` | Direct HTTP 200. Hosted v3 / v3 fails the current v4 / v4 version check. |

The Resources & Agriculture example used Kansas City coordinates and an illustrative 8 °C threshold. It returned 17 °C current and a six-hour minimum of 18.333 °C with a `no_alert` decision. An unsupported location and a 49-hour window returned the expected HTTP 422 errors. These are author-run, direct HTTP checks. Engine delivery, ranking, accounting and independently verified mission use remain open. The [submission draft](H2_SUBMISSION_FIELDS.md) records the claims the evidence supports.

Prioritize current-temperature registration reconciliation and reproduction. Bring the forecast descriptor and response into conformance before claiming the two-Intent workflow as an admitted integration. Confirm wallet ownership, descriptor hash, exact pairs and admission against the current deployment before any fresh action. The 15- and 55-Intent work remains candidate evidence.

## Evaluators

On 23 November, the ReferenceForge wallet's ten demo-link registrations all returned `rejected`. Nine failed the validator batch POST before file download. The remaining temperature registration was rejected because new custom comparators are retired. These records establish an interface failure. They give no accuracy result for either learned adapter. [Evaluator submission handoff](EVALUATOR_SUBMISSION.md) · [Telegraph adapter rules](https://anjoman.ai/docs/scoring/build-a-scoring-module)

The expanded offline release was prepared on 20 November. It covers ten Intents and its local ZIP replayed 55/55 cases. See the [submission handoff](EVALUATOR_SUBMISSION.md) for reviewer access and the separate historical network results below.

The [public reviewer ZIP](https://referenceforge-h2-reviewer.sarojyadav123001.workers.dev/ReferenceForge-H2-Evaluator-Review.zip) returned HTTP 200. Its pinned SHA-256 matched and all 14 examples passed from a fresh extraction. All four kit Intents still match the previously captured public request and response contracts. Use the [Evaluator handoff](EVALUATOR_SUBMISSION.md) for offline review and the fair baseline limitations.

[Former comparator 435](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/435) returned HTTP 404. The recorded 1,120-case zero-mismatch gate belongs to the previous deployment. The crypto, currency and SSL packages have [local compatibility evidence](THREE_EVALUATORS_LOCAL.md) and no verified admission. The older numerical IDs can refer to different owners on the current deployment. Check owner, artifact identity and Intent together when evaluating a registration.

No H2 submission receipt or independent developer activation was verified in this review.
