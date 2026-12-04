# ReferenceForge demand expansion

The 6 November 2026, 14:01 IST read of Anjoman's 30-day endpoint covered 24 October through the snapshot time and scanned 8,099 signals. The category totals below use the dashboard's Intent family grouping across all rows returned by the API. [Demand data](https://anjoman.ai/api/demand?days=30)

| Rank by requests | Category | Requests |
| ---: | --- | ---: |
| 1 | AI & Machine Learning | 4,031 |
| 2 | Legal & Compliance | 1,868 |
| 3 | Trust & Safety | 563 |
| 4 | Blockchain & Web3 | 444 |
| 5 | Software / Engineering | 237 |
| 6 | Cybersecurity | 198 |

The busiest concrete Intents were sanctions screening (1,295), chat completion (1,025), web search (818), research query (552), corporate registry lookup (375), and news search (330). These are network request counts. For judging, each Miner–Intent pair needs its own evidence of correctness and a useful result that another developer can reproduce. [Intent catalogue](https://anjoman.ai/dashboard/explore/intents) · [Season II rules](https://hackathon.telegraphprotocol.com/rules)

| Live Intent | Latest recorded epoch | Score | Rank | Failure returned to evaluator |
| --- | ---: | ---: | ---: | --- |
| Weather forecast | 2024 | 0.991 | 1 | |
| Macro indicator | 2024 | 0 | 29 | Source HTTP error |
| Transaction lookup | 2024 | 0 | 19 | Unsupported chain. An earlier row also records RPC unavailability. |
| Wallet balance | 2024 | 0 | 19 | Numeric precision refusal. An earlier row reports an invalid address. |
| Current temperature | | | | The public score query returned no rows for this miner and Intent. |

These are the latest recorded epoch rows for the ReferenceForge slug at the snapshot. [Public score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Ten additional local Intents

The candidate contains the five live mappings, two earlier candidates, and the ten routes below. The route descriptions declare the source and input scope to Anjoman.

| Concrete Intent | Network requests in snapshot | Workflow and scope |
| --- | ---: | --- |
| `WEB_SEARCH_GENERAL` | 818 | Discover reference pages from English Wikipedia, with source links. |
| `CORPORATE_REGISTRY_LOOKUP_GENERAL` | 375 | Check a Norwegian organization by exact registry number and inspect its registry status. |
| `NEWS_SEARCH_GENERAL` | 330 | Find recent technology links indexed by Hacker News within seven days. Dates are submission dates. |
| `ACADEMIC_SEARCH_GENERAL` | 153 | Find Crossref journal articles by topic, title or author, with aligned DOI and title lists. |
| `REGULATORY_FILING_MONITOR_GENERAL` | 118 | Count one exact SEC form for one issuer and date range. An overlap with an older EDGAR index file returns a refusal. |
| `NEWS_HEADLINES_GENERAL` | 74 | Pull recent headlines from NASA's official Recently Published feed. |
| `CVE_LOOKUP_CVSS` | 45 | Retrieve the exact NVD primary CVSS v3.1 rating and its references. |
| `CRYPTO_YIELD_RATE_GENERAL` | 9 | Read the published base supply APY for the pinned Ethereum Aave V3 USDC pool. A sample older than 36 hours returns a refusal. |
| `DNS_RECORD_LOOKUP_GENERAL` | 8 | Verify public DNS record presence against Google and Cloudflare, including CNAME chains. |
| `TVL_LOOKUP_GENERAL` | 5 | Read DefiLlama total USD TVL for Aave V3, Compound V3 or Lido. The chain-specific field is omitted. |

Sanctions screening requires reliable entity matching across the required lists. General chat and research synthesis need separate quality benchmarks. A limited search wrapper would leave those use cases unproven. For the current entry, the score history makes live transaction and wallet failures higher-priority repair targets than the low-volume additions.

## Reproduce the checks

Run from the repository root with Node.js 24, the locked dependencies, and the prepared Census data described in the [mission expansion guide](MISSION_EXPANSION.md).

```powershell
node --test test/demand-expansion.test.mjs
node tools/check-mission-expansion.mjs --demand
```

The check refreshes twelve public contracts, runs the ten new routes with live sources inside the local Worker, and writes a 17-Intent candidate YAML and acceptance report under ignored `reports/mission-expansion/`. Running without `--demand` also exercises the two earlier candidates. All 19 checks in the full rerun passed. A prior Base gas quote returned a refusal when the RPCs disagreed. Anjoman platform acceptance of the gas and TVL mappings with omitted off-chain fields still needs checking. Hosted validation and an owner-signed registry update are required before the expansion can appear in live discovery.
