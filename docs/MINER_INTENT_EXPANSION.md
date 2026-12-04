# ReferenceForge miner status and Intent expansion

> Pre-switch expansion history. Miner 5239 now reports superseded. [19 November network status](NETWORK_STATUS.md)

This is the earlier 33-mapping checkpoint. See [the 55-mapping candidate handoff](PROVIDER_55_HANDOFF.md) for the current artifact and commands.

## Live status on 16 November 2026 IST

Miner **5239** is active for the ReferenceForge wallet. It superseded 4889 on 14 November at 22:29 IST. The production Worker reports version 0.7.0, and its place descriptor matches the indexed SHA-256. The active five mappings are macroeconomic indicators, on-chain transaction lookup, wallet balance, current temperature and weather forecast. [Registry record](https://devnode.telegraphprotocol.com/api/miners/5239) · [Production health](https://referenceforge.0xsaroj001.workers.dev/health)

| Intent | Latest public epoch | Rank | Score | Recorded failure |
| --- | ---: | ---: | ---: | --- |
| Macroeconomic indicator | 2107 | 15 | 1.0000 | |
| Weather forecast | 2107 | 4 | 0.9708 | |
| On-chain transaction lookup | 2105 | 25 | 0.0000 | Unsupported chain |
| Wallet balance | 2099 | 13 | 0.5247 | |
| Temperature | | | | No row in the public score response |

The score query is keyed by miner slug. [ReferenceForge public score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

The separate candidate Worker reports version 0.8.2 and 15 mappings. Its OFAC snapshot expired on 14 November. The 16 November status read reported timeouts fetching the SDN and alias files. The screening route fails closed. [Candidate health](https://referenceforge-ready.sarojyadav123001.workers.dev/health) · [Sanctions freshness](https://referenceforge-ready.sarojyadav123001.workers.dev/sanctions-status)

## Expansion inventory

The target is **50 additional canonical Intents beyond the five active mappings**. The local descriptor contains 33 mappings, including the original five. Its 28 additions comprise 10 previously hosted candidates, seven earlier local routes, and 11 new routes developed in this pass. The remaining 22 have identified source or acceptance gates. The demand counts below describe observed network traffic across miners.

Previously hosted candidates include `ACADEMIC_SEARCH_GENERAL`, `CHAT_COMPLETION_GENERAL`, `CORPORATE_REGISTRY_LOOKUP_GENERAL`, `FACT_CHECK_GENERAL`, `GAS_PRICE_GENERAL`, `NEWS_SEARCH_GENERAL`, `RESEARCH_QUERY_GENERAL`, `SANCTIONS_SCREENING_MATCH_GENERAL`, `TEXT_GENERATION_GENERAL`, and `WEB_SEARCH_GENERAL`.

Earlier local routes include `CRYPTO_YIELD_RATE_GENERAL`, `CVE_LOOKUP_CVSS`, `DNS_RECORD_LOOKUP_GENERAL`, `NEWS_HEADLINES_GENERAL`, `REGULATORY_FILING_MONITOR_GENERAL`, `TVL_LOOKUP_GENERAL`, and `WEATHER_FORECAST_VERIFY_GENERAL`.

| New local Intent | Supported input or source |
| --- | --- |
| `ONCHAIN_METRIC_VERIFY_GENERAL` | Two hash-pinned Ethereum mainnet native balance reads at an explicit block |
| `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` | USDC or WETH supply on Ethereum at a common finalized block |
| `VALIDATOR_PERFORMANCE_VERIFY_GENERAL` | Ethereum validator effective balance at a common finalized beacon state |
| `MINING_HASHPRICE_VERIFY_GENERAL` | Bitcoin subsidy-only hashprice from corroborated block difficulty, checked across two subsidy epochs |
| `LIQUIDITY_DEPTH_VERIFY_GENERAL` | Finalized USDC/WETH reserves of one Ethereum Uniswap V2 pool valued at corroborated USD spot prices |
| `CRYPTO_PRICE_USD` | BTC, ETH or SOL Coinbase USD spot reference checked against a recent Kraken trade |
| `FINANCIAL_DATA_GENERAL` | CoinGecko market capitalization and 24-hour volume for BTC, ETH or SOL |
| `INVOICE_LEDGER_RECONCILE_GENERAL` | Two supplied invoice and ledger records with exact reference, currency and amounts |
| `CONTENT_EXTRACTION_GENERAL` | Exact requested fields from an inline field=value record |
| `VENDOR_VERIFY_GENERAL` | Norwegian public VAT status for a specific legal name and organization number |
| `EMAIL_SECURITY_GENERAL` | Agreement on public DNS MX or TXT lookup response codes |

Run `node tools/check-intent-expansion.mjs` after installing the locked dependencies and preparing the Census data as described in [US place weather](US_PLACE_WEATHER.md). It refreshes the 33 node contracts, builds the Worker for local workerd, checks the 11 new routes and writes the local descriptor and case-by-case evidence under `reports/intent-expansion/`. The descriptor points to a loopback origin. Anjoman endpoint shaping, platform validation, and owner admission remain release gates. Resolve the live registration from the owner record before generating any new release transaction, since earlier tooling refers to 4889.

The 16 November run passed 33 of 33 node-contract checks, 25 of 25 local Worker cases, and all 669 tests in the full suite. The Worker cases cover the 11 new routes with supported inputs and refusals. The hosted sanctions route returned HTTP 503 with `SANCTIONS_SNAPSHOT_UNAVAILABLE`.

The hashprice route follows the official comparator's subsidy-only convention. The 800,000 anchor rounds to the comparator's documented 233,214 satoshis per PH/s per day. The result at 900,000 uses the post-halving subsidy. [Official comparator](https://github.com/telegraphprotocol/telegraph-wasm-baseline/blob/main/pkg/scoring/comparator/mining_hashprice_verify.go) · [Blockstream API](https://github.com/Blockstream/esplora/blob/master/API.md#blocks)

The Uniswap route uses one verified pool address and compares the sum of the two USD-valued reserves with the public Dexscreener index during smoke testing. The sources can observe different blocks or prices. [Uniswap pool mechanics](https://developers.uniswap.org/docs/protocols/v2/concepts/pools) · [Dexscreener API](https://docs.dexscreener.com/api/reference)

## 22 remaining candidates

Every row names a concrete Intent present in the 16 November node catalog with request and response schemas. The observed request column aggregates exact Intent names in the public demand response from 24 October through 16 November. Prioritize the acceptance gap and mission value alongside request count. [Intent catalog](https://devnode.telegraphprotocol.com/engine/v1/intents) · [Public demand](https://anjoman.ai/api/demand?days=30)

| Candidate | Requests | Evidence needed before implementation or admission |
| --- | ---: | --- |
| `TOKEN_HOLDER_COUNT_GENERAL` | 612 | Block-pinned distinct positive-balance holder index with reorg handling and a reproducible cross-check |
| `WASH_TRADING_DETECTION_GENERAL` | 532 | Labeled trades, defined volume window, and a defensible control for legitimate repeated trades |
| `TELEGRAPH_KNOWLEDGE_GENERAL` | 178 | Ground responses in current official docs and score on previously unseen integration questions |
| `GRID_POWER_PRICE_GENERAL` | 159 | Verify CAISO day-ahead total LMP for an exact node and UTC settlement interval, including missing intervals |
| `RESEARCH_SYNTHESIS_GENERAL` | 110 | Compare citation entailment and conflicting-study handling against an extractive baseline |
| `STOCK_PRICE_US_EQUITY` | 104 | Authorized US equity quote feed with timestamps and explicit handling of market hours and stale quotes |
| `FX_NOW_EUR` | 102 | Timestamped USD/EUR mid-market feed with direction and freshness checks |
| `GAME_RESULT_GENERAL` | 73 | Official league schedule/event IDs with postponed and incomplete games covered |
| `TRAVEL_DISRUPTION_GENERAL` | 69 | Official operator disruption status matched to the supplied route or departure |
| `RETURN_POLICY_VERIFY_GENERAL` | 63 | Official retailer policy, publication date and clear treatment of item-specific exceptions |
| `LANGUAGE_GENERATION_GENERAL` | 58 | Supported language and format list with separate native-speaker evaluation |
| `ASSET_RESERVE_ATTESTATION_GENERAL` | 56 | Issuer attestation matched to circulation at the same date and asset scope, using the canonical unit |
| `LIVE_PORT_CONGESTION_GENERAL` | 54 | Public port data with a defined and timestamped wait-time measure |
| `CONTENT_VERIFICATION_GENERAL` | 42 | Exact authoritative publisher artifact and test cases for edits, missing originals and ambiguity |
| `EVENT_OUTCOME_RESOLUTION_GENERAL` | 41 | Explicit resolution rules, final authoritative evidence and postponement or ambiguity handling |
| `FX_NOW_CAD` | 22 | Timestamped USD/CAD mid-market feed with direction and freshness checks |
| `STORM_ALERT_GENERAL` | 19 | Calibrated storm-risk score with an independently reproducible reference and realistic adverse-weather cases |
| `LANGUAGE_TRANSLATION_GENERAL` | 15 | Bounded translation runtime and independent adequacy tests for an explicit language pair |
| `CURRENCY_EXCHANGE_CONVERT` | 13 | Timestamped current-rate source plus platform clarification of the response schema's fixed US$100 wording |
| `PURCHASE_ORDER_VERIFY_GENERAL` | 10 | An authorized vendor or procurement dataset keyed to the supplied order ID |
| `TEXT_CLASSIFICATION_GENERAL` | 8 | Defined categories and held-out labeled examples for a distinct customer workflow |
| `FX_NOW_SEK` | 3 | Timestamped USD/SEK mid-market feed with direction and freshness checks |

The Provider rubric gives 35 points to independently tested intelligence quality and 10 to verified Intent coverage and application enablement. The highest-priority release work is to reproduce and fix the scored transaction-chain failure, then verify one real mission workflow with a canonical Engine receipt. The expanded routes still need comparable baselines and independent workflow evidence before inclusion in an H2 entry. [Season II rules](https://hackathon.telegraphprotocol.com/rules)
