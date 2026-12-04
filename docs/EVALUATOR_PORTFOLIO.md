# ReferenceForge Evidence Evaluators

Telegraph Season II reviewer material dated 20 November 2026.

This package contains ten offline checkers for Telegraph answers. Given a request, a dated evidence record and a candidate answer, each checker returns accept, reject or abstain. Reviewers can reproduce the checks without an account, dependency installation, network traffic or payment. [Season II rules](https://hackathon.telegraphprotocol.com/rules)

## Reproduce

Extract the archive into an empty folder. From that folder, run with Node.js 24 or later.

~~~powershell
node evaluator-v2/verify-portfolio.mjs
~~~

The verifier checks file hashes, contract snapshot coverage for all ten Intents, and all 55 expected decisions. It reports a same-case comparison against a baseline that checks field names, types and bounds. The evidence checkers also bind the answer to the reference's subject, observation or block, and units.

To try a new input, copy `examples.json`, change one candidate or source record, and run:

~~~powershell
node evaluator-v2/replay-evidence.mjs my-examples.json
~~~

Keep edits in a separate extract. The integrity verifier expects the exact release files. Replay exits with a failure status when any observed decision differs from its expected label.

## Evidence and scope

| Intent | Reference method and scope |
|---|---|
| `ONCHAIN_TX_LOOKUP_GENERAL` | Two supplied Base RPC captures. Compare transaction identity, block membership, receipt and native ETH value. A reverted transfer moves zero native ETH. |
| `WALLET_BALANCE_CHECK_GENERAL` | Two supplied block-pinned native ETH balances. Compare raw wei represented by the exact JSON number, address, chain and time. |
| `MACRO_ECONOMIC_INDICATOR_GENERAL` | World Bank ILO-modelled unemployment series `SL.UEM.TOTL.ZS`. Compare the exact country and year with a valid release date. |
| `WEATHER_CHECK_TEMPERATURE` | NWS station and grid captures. Check nearby station identity, freshness, measurement quality and the exact reported decimal. |
| `WEATHER_FORECAST_GENERAL` | NWS captures for Kansas City and New York. Compare complete hours from the next whole UTC hour for up to 48 hours. `when` is the start/end interval and `condition` names the first hour. Peak precipitation probability is the largest hourly probability. |
| `WEATHER_FORECAST_VERIFY_GENERAL` | NOAA NCEI Daily Summaries for Central Park station `USW00094728`. Compare station date, highs, lows and measurable precipitation. Trace or flagged data causes abstention. |
| `SENSOR_TELEMETRY_VERIFY_GENERAL` | USGS instantaneous parameter `00060`. Compare the freshest supplied gauge discharge within three hours of capture, in ft³/s with approved or provisional status. |
| `INVOICE_LEDGER_RECONCILE_GENERAL` | Three synthetic USD pairs. Compare exact cents from one unique posting. Discrepancy is invoice total minus ledger total. Expected explanations are provided in the examples. |
| `ONCHAIN_METRIC_VERIFY_GENERAL` | Two Ethereum mainnet RPCs at the same block hash. Compare balance in Gwei rounded to six decimals, requested block, address and nonce. |
| `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` | Two Ethereum mainnet RPCs reading `totalSupply()` and `decimals()` at the same hash. Compare whole-token units at the captured block. |

The examples include public reference extracts and author-constructed wrong-answer and ambiguous-evidence controls. The invoice records are synthetic. The original kit also includes synthetic chain and station examples. Offline review checks consistency against the supplied records. Independent label review, unseen accuracy, source authenticity during replay and protocol admission remain unverified.

## Three-minute walkthrough

1. Run the verifier and show coverage and outcomes for ten Intents.
2. Inspect `forecast-0-window` and `forecast-0-fahrenheit` for the same captured six-hour window. The second candidate labels Fahrenheit as Celsius.
3. Inspect `erc20-supply-hash-pinned` and `erc20-supply-source-disagreement`. Show the block tag, decimal normalization and abstention.
4. Inspect `regression-weather-sub-double-precision`. The answer differs below JavaScript's floating-point precision. The checker compares the raw number token.
5. Try a new control and decide what the evidence warrants before assigning the expected decision.

[Telegraph evaluation material](https://anjoman.ai/docs/bounties/evaluation-material) · [NWS API](https://www.weather.gov/documentation/services-web-api) · [NOAA Daily Summaries](https://www.ncei.noaa.gov/access/search/data-search/daily-summaries/) · [USGS Instantaneous Values](https://waterservices.usgs.gov/docs/instantaneous-values/instantaneous-values-details/) · [Ethereum block-hash selectors](https://eips.ethereum.org/EIPS/eip-1898)
