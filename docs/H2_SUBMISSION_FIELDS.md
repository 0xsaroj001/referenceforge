# ReferenceForge Season II submission fields

Working drafts checked 19 November 2026 IST. The common deadline is **1 December at 23:59 UTC / 2 December at 05:29 IST**. Use the existing Saroj team registration. Include **0xsaroj001** as the GitHub username that starred the required bounties repo. Its star was confirmed through the public stars list. The guest dashboard still says the final form opens later. Final submission and permissions remain owner actions. [Official rules](https://hackathon.telegraphprotocol.com/rules) · [H2 dashboard](https://anjoman.ai/dashboard/hackathon) · [Public stars](https://github.com/0xsaroj001?tab=stars)

## Miners / Providers

On 24 November IST, miner 6170 was active with the registered compact YAML and 103 mapped Intents. The shortlist below reflects the reproducible workflows demonstrated so far. [Miner 6170](https://devnode.telegraphprotocol.com/api/miners/6170)

| Field | Draft |
|---|---|
| Project and track | ReferenceForge · Miners / Providers |
| Mission leads | Stablecoin payment verification and Resources & Agriculture temperature alerts |
| Payment pair | `ONCHAIN_TX_LOOKUP_GENERAL` with one owner-run Engine delivery and a verified Base Sepolia x402 receipt |
| Weather pairs | `WEATHER_CHECK_TEMPERATURE` and `WEATHER_FORECAST_GENERAL`, with live contract and direct workflow checks |
| Working link | [Registered descriptor](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio-compact.yaml) |
| Demo | [Payment Engine signal](https://devnode.telegraphprotocol.com/engine/v1/signal/0x6b6dd7dcd6b363ddc51dce3bf9ba232cb58177236c2e79ef98c31c30d4afeb92), [current observation](https://referenceforge-submission.sarojyadav123001.workers.dev/v2/weather/current?location=Des%20Moines%2C%20IA) and [six-hour forecast](https://referenceforge-submission.sarojyadav123001.workers.dev/v2/weather/forecast?location=Des%20Moines%2C%20IA&window_hours=6) |

**Public summary draft.** ReferenceForge returns attributed US National Weather Service observations and hourly forecasts. In the Resources & Agriculture example, an operator checks a location against an illustrative 8 °C threshold. The response includes station or forecast provenance and timing. Current observations use a nearby station within 50 km, and forecasts cover complete hourly windows of 1 to 48 hours at supported US land points.

**Reproduction.** With Node.js 24 and project dependencies, run `node tools/check-provider-weather-mission.mjs --submission --registration 6170 --location "Des Moines, IA"`. It checks the registered descriptor, live schemas, source attribution, the six-hour window and two refusal cases. The 24 November IST replay found 0 °C current and a six-hour minimum of −3.333 °C, yielding an alert. Reviewers can use any supported city/state or another US coordinate. Weather is an author-run direct HTTP workflow. The payment example looked up an existing Ethereum mainnet USDC transfer through the Engine for 0.01 Base Sepolia test USDC. [Payment reproduction](PROVIDER_55_HANDOFF.md)

**Reviewer walkthrough.** Run the expected payment, wrong amount and reverted transaction cases against miner 6170. The example demonstrates when an expense ledger can accept an observed receipt event and when it should leave the invoice open. [Payment walkthrough](PROVIDER_TX_ACCEPTANCE.md#reviewer-walkthrough-for-miner-6170)

**Evidence still needed.** Independent replay of reviewer-selected cases. Add evidence of a named H2 mission app consuming the answers, repeat use and ranked routing if verified. The current demos provide specific working examples and one paid delivery. Independent use and award eligibility remain unverified.

## Evaluators

Use the [Evaluator submission handoff](EVALUATOR_SUBMISSION.md) for the **ReferenceForge Evidence Evaluators** entry. The public reviewer page links all ten runnable URLs, each verified with GET and POST. All 55 worked examples passed online and from a clean ZIP extraction. Use the page as the working link and the catalog to show exact endpoints. Historical comparator proof belongs to the previous deployment. [Reviewer page](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/) · [Runnable catalog](https://referenceforge-h2-evaluators.sarojyadav123001.workers.dev/catalog.json)

## Both entries

Provide a 2–5 minute demo or accessible equivalent, beginner-friendly steps, costs and known limitations. Put original H2 tutorial or update, integration sample and any verified independent activation links in the public summary or evidence field. Attach confidential supporting proof privately when appropriate. The owner chooses showcase and buyer-introduction permissions and saves the official receipt for each entry.
