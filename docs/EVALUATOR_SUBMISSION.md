# ReferenceForge Evaluators submission handoff

**Use this handoff for H2 Evaluation Material only.** Registrations 189 through 198 were rejected when the demo input and runner were entered as adapter URLs. Nine received HTTP 400 before the node downloaded any file. The temperature registration used a deterministic Intent, which the node scores with its built-in checker. For a learned adapter, use the [registration verification steps](JUDGMENT_ADAPTERS.md#verify-a-hosted-release).

On 24 November the public node classified the other nine demo Intents as judgment. All nine met the contributor minimum reported by their pool API. Each would require its own trained and verified LoRA package before it could be registered. Transaction lookup has the strongest immediate case among the three candidates checked for demand and routing. It had 32 listed miners and eight eligible pool contributors with generic fallback scoring. Start with the existing [public adapter releases](JUDGMENT_ADAPTERS.md#public-adapter-urls) and use the transaction evidence checks as a baseline for any later specialized model. [Transaction lookup contract](https://devnode.telegraphprotocol.com/engine/v1/intents/ONCHAIN_TX_LOOKUP_GENERAL) · [Adapter rules](https://anjoman.ai/docs/scoring/build-a-scoring-module)

Updated 23 November 2026 IST. **All ten evidence evaluators are publicly runnable.** Use the [public reviewer page](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/) as the working link for one H2 Evaluators entry. The guest H2 dashboard says the final form opens later. [Official rules](https://hackathon.telegraphprotocol.com/rules) · [H2 dashboard](https://anjoman.ai/dashboard/hackathon)

The reviewer HTTP runner passed local and public GET and POST checks for all ten Intents and 55 examples. It supports new non-sensitive inputs and serves the exact archive used for offline review. [Runner instructions](EVALUATOR_RUNNER.md) · [23 November verification report](../reports/evaluator-runner-2026-11-20/public-http-2026-11-23.json)

Separate [learned judgment adapter candidates](JUDGMENT_ADAPTERS.md) cover English review sentiment and citation-role classification. Their training results and compatible public-host requirements are recorded in the linked handoff.

| Item | Value |
|---|---|
| Project | ReferenceForge Evidence Evaluators |
| Track | Evaluators |
| Contribution | One evaluation-material entry with ten reference checks tied to current Intent contracts |
| Primary Intent | `ONCHAIN_TX_LOOKUP_GENERAL` |
| Required GitHub username | `0xsaroj001`, bounties repository star verified publicly |
| Team and contact | Existing Saroj H2 entry and bound contact |
| Working link | [Ten-evaluator reviewer page](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/) |
| Primary runnable demo URL | [Run the transaction lookup check](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/run/ONCHAIN_TX_LOOKUP_GENERAL) |
| Runnable URL list | [Catalog with all ten endpoints and examples](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/catalog.json) |
| Main attachment | [Ten-evaluator reviewer ZIP](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/ReferenceForge-H2-Ten-Evaluators.zip) and [SHA-256 file](../reports/evaluator-runner-2026-11-20/ReferenceForge-H2-Ten-Evaluators.sha256) |
| Demo | Three-minute walkthrough in [reviewer guide](EVALUATOR_PORTFOLIO.md) |
| Cost | Public HTTP demo with no account or Telegraph payment. Offline Node.js 24 replay makes zero network requests. |
| Deadline | 1 December 2026 at 23:59 UTC / 2 December at 05:29 IST |

## Public summary draft

ReferenceForge evaluates claims against dated evidence. A reviewer can replay ten domains covering transaction lookup, wallet balance, unemployment, current temperature, hourly forecast, historical daily weather, streamflow, invoice reconciliation, historical Ethereum balance and ERC-20 supply. Each checker binds the candidate to the relevant source, time, subject and units, then accepts, rejects or abstains. A reviewer can replay all examples and try new candidate answers offline.

## Exact Intents

| Improved original | Added |
|---|---|
| `ONCHAIN_TX_LOOKUP_GENERAL` | `WEATHER_FORECAST_GENERAL` |
| `WALLET_BALANCE_CHECK_GENERAL` | `WEATHER_FORECAST_VERIFY_GENERAL` |
| `MACRO_ECONOMIC_INDICATOR_GENERAL` | `SENSOR_TELEMETRY_VERIFY_GENERAL` |
| `WEATHER_CHECK_TEMPERATURE` | `INVOICE_LEDGER_RECONCILE_GENERAL` |
| | `ONCHAIN_METRIC_VERIFY_GENERAL` |
| | `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` |

## Evidence statement

The completed ZIP passed **55/55** author-labeled cases from a clean extraction across ten public Telegraph contract snapshots. Each Intent has accept, reject and abstain cases. A schema-only baseline got **16/55** on those same cases. The previous public kit accepted six cases with ambiguous transaction membership, equivalent source aliases, unsupported macro scope, invalid release dates or a temperature error hidden by floating-point rounding. The updated policies handled all six correctly and retained the **49/49** previously frozen replay results.

The cases use public upstream records and constructed controls. Invoice records are synthetic. The six added policies include NWS forecast captures, NOAA daily station records, USGS streamflow and two public RPC readbacks pinned to the same Ethereum mainnet height and hash. Their stored results support reproducibility. Independent labels, hidden accuracy, current network ranking, app consumption and pool admission remain unverified. [Reviewer methods and scope](EVALUATOR_PORTFOLIO.md)

Comparator 435 is historical support from the previous Sepolia deployment. Its old record documented 1,120 comparisons with zero mismatches, and the old endpoint returned HTTP 404 on 19 November. The three family-specific comparator packages are separate local compatibility work. [Network status](NETWORK_STATUS.md) · [Local comparator packages](THREE_EVALUATORS_LOCAL.md)

## Form and reviewer follow-up

Use the public reviewer page and catalog in the final H2 form. Include the existing starring username, exact scope and any verified technical tutorials, independent review or activation links. The owner sets showcase and contact permissions and retains the official receipt. Independent reproduction on new source records is the strongest remaining evidence for the measurement-validity rubric. Extra registrations alone have weak judging value.
