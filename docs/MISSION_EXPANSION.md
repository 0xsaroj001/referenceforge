# Provider mission expansion

Two opt-in local routes extend the existing five-Intent Provider candidate. The candidate Worker also includes the ten routes in the [demand expansion](DEMAND_EXPANSION.md). The routes can contribute evidence to a mission app, with end-to-end delivery and independent reproduction evaluated separately under the [Season II rules](https://hackathon.telegraphprotocol.com/rules).

| Local route | Concrete Intent | Workflow to reproduce |
| --- | --- | --- |
| `/v2/weather/history` | `WEATHER_FORECAST_VERIFY_GENERAL` | Check whether an observed daily precipitation threshold was crossed at a pre-agreed station for a retrospective agricultural weather report. |
| `/v2/gas-price` | `GAS_PRICE_GENERAL` | Check the execution component of a 21,000-gas Base native transfer against a configured wei budget before a ledger workflow proceeds to full fee estimation. |

## Reproduce locally

Run these commands from the project root with Node.js 24, the locked dependencies installed, and the pinned places data prepared by `python tools/prepare-us-places.py`.

```powershell
node --test test/mission-expansion.test.mjs
node tools/check-mission-expansion.mjs
node tools/check-mission-expansion.mjs --weather "Miami, FL" 2024-06-13
```

The second command refreshes the candidate node contracts, runs the Worker locally against public sources, and writes the exact descriptor bytes and acceptance report under ignored `reports/mission-expansion/`. The descriptor targets the existing ReferenceForge origin for owner review.

### Observed weather

Use `location=Miami, FL` with `date=2024-06-12`. The result is 158.8 mm at Miami International Airport, so a threshold of 100 mm is crossed. The Austin Camp Mabry sample on 2024-08-21 returns zero millimetres. Missing dates, invalid calendar dates, wrong stations, quality flags, and conflicting measurements fail closed.

The only locations are Miami, FL (International Airport), Austin, TX (Camp Mabry), and Boston, MA (Logan Airport). The answer describes the named station's reported calendar day. Station records can share underlying observations across archives. The weather condition field reports the source's CF6 phenomenon codes. Trace precipitation is explicitly marked in evidence even when the numeric amount is zero. NOAA's archive can lag preliminary reports by several days, so the route requires both sources and is intended for retrospective use. The official Resources and Agriculture and Commodities examples use this Intent family for broader workflows. [Resources and Agriculture](https://hackathon.telegraphprotocol.com/missions/resources-and-agriculture) · [Commodities](https://hackathon.telegraphprotocol.com/missions/commodities) · [NOAA daily data](https://www.ncei.noaa.gov/access/search/documentation/data-service/) · [NWS CF6 archive API](https://mesonet.agron.iastate.edu/json/cf6.py?help=)

### Base execution gas

Use `chain=base` or `chain=base-sepolia`. Compare `evidence.execution_fee_wei_21000` with an explicit execution-only budget. The endpoint checks both chain IDs, requires recent heads, and refuses conflicting quotes. The canonical field is rounded to six decimals in gwei, while evidence retains exact wei. The quote can change between calls. Base's L1 data fee and any other fee components are outside the calculation. The candidate omits the off-chain `transfer_fee_usd` field, so authenticated platform acceptance of this partial mapping remains a release gate. [Stablecoin expense-ledger example](https://hackathon.telegraphprotocol.com/missions/stablecoin) · [Base network fees](https://docs.base.org/specifications/transactions/network-fees)

Before updating the live miner, validate the hosted descriptor through Anjoman, verify shaped Engine responses for both Intents, and record an independent reproduction of the proposed workflow. Use the existing owner and release controls for the registry update. Local samples establish implementation behavior within the stated coverage.
