# ReferenceForge Provider submission candidate

## Live 0.11.32 Ethereum wallet symbols and NHL matchups

Worker version `2720f557-ea59-438a-804c-1c5060470791` reached 100% production traffic at `2026-11-29T13:06:21.460Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Wallet Balance accepts the Ethereum mainnet DAI and LINK symbols and checks their pinned contract address, symbol and 18 decimals. Their production balance reads matched an additional RPC at the same canonical block hash. The corresponding contract-address requests and chain-specific refusal controls also passed. [Sky Chainlog](https://chainlog.skyeco.com/api/mainnet/active.json) [Chainlink token contracts](https://docs.chain.link/resources/link-token-contracts)

This deployment also included the completed Game Result change from the other workspace chat. The route uses the NHL schedule to resolve a unique team matchup and date, then checks the official final score. The Edmonton and Florida matchup returned Florida's 2–1 win by name and abbreviation. The numeric game ID still worked and a same-team matchup was refused. [Official NHL game record](https://api-web.nhle.com/v1/gamecenter/2023030417/landing)

All 744 unit tests, 24 hosted contract checks and 217 hosted cases passed. There were 211 first-pass hosted successes. The broader local run passed 259 of 265, with source errors in historical weather, Polygon gas and Optimism transaction lookup. At the public score check, Wallet Balance and Game Result still showed pre-release zeroes from epoch 76. Separately, Agent Task ranked #1 with 0.16599 in epoch 78, before this rollout. [Hosted coverage](../reports/provider-portfolio/01132-hosted-coverage.json) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.31 CAISO settlement timestamps

Worker version `ac81c0db-d003-4a8b-a4b5-6a8508783eb3` reached 100% production traffic at `2026-11-28T18:40:44.963Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Grid Power Price accepts zoned timestamps with omitted seconds or zero fractional seconds when they denote an exact UTC settlement hour. Five formerly refused timestamp forms returned the same published CAISO prices as their canonical UTC equivalents across NP15, SP15 and ZP26. Inputs with a missing timezone, invalid hour or any nonzero sub-hour offset still fail validation. Controlled replays also checked that explicit daylight-saving offsets select distinct settlement hours. [CAISO OASIS API](https://www.caiso.com/documents/oasis-frequently-asked-questions.pdf) [RFC 3339](https://www.rfc-editor.org/rfc/rfc3339)

All 743 unit tests, 24 hosted contract checks and all ten hosted Grid Power Price cases passed. The original local coverage run passed 259 of 261 cases, with two CAISO source errors during concurrent probes. The release check now spaces successful-case CAISO requests. The broad hosted run passed 212 of 213 cases. Base USDC holder count returned `INVALID_SOURCE_RESULT` again on direct retry. [Hosted coverage](../reports/provider-portfolio/01131-hosted-coverage.json)

The latest Grid Power Price rows remained #13 with zero in epochs 73 and 74, before rollout. Wallet Balance reached #6 in epoch 74 after ranking #7 in epoch 72. No new Gas Price row was visible. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.30 Polygon and BNB gas quotes

Worker version `b5d1c8ee-c60d-4117-b221-2953d2dacb66` reached 100% production traffic at `2026-11-28T16:48:03.367Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Gas Price now accepts Polygon PoS and BNB Smart Chain mainnet names and chain IDs. Each served quote requires exact wei agreement from two independent operators with valid chain IDs and fresh heads. The 0.11.28 baseline refused all four tested input forms. Polygon passed on 0.11.29, while BNB's initial operator pair failed on hosted requests. Version 0.11.30 uses an alternate pair with the official BNB Chain endpoint as reserve. BNB passed both production replays using NodeReal and the reserve. Polygon and the testnet and unsupported chain controls also passed. [Polygon RPC reference](https://docs.polygon.technology/pos/reference/rpc-endpoints) [BNB Smart Chain RPC reference](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)

All 743 unit tests, 23 hosted contract checks and 203 hosted cases passed, with 202 first-pass successes. Gas Price's latest public row was #15 with zero in epoch 68 and reported `UNSUPPORTED_CHAIN`. The score feed did not identify the requested chain, and no ReferenceForge Gas Price row after deployment was published at the time of the check. [Hosted coverage](../reports/provider-portfolio/01130-hosted-coverage.json) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.28 Ethereum gas quote reliability

Worker version `8f6e0d06-cbb0-41eb-babc-99fef01893b4` reached 100% production traffic at `2026-11-28T14:39:34.791Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

When the two fresh Ethereum RPC quotes differ, Gas Price asks a third independent RPC operator for the same quote. It returns the price only when two operators agree exactly on the wei value and both report the expected chain and fresh heads. The baseline reproduced an Ethereum disagreement. The release returned 11 of 12 live quotes, including two confirmed recoveries through the third operator. The remaining request returned `RPC_UNAVAILABLE`. Controlled cases also cover a stale reserve head, a wrong chain and three different quotes.

All 743 unit tests and all 23 hosted contract checks passed. The broad local run passed 244 of 245 cases, and the broad hosted run passed 198 of 199. The two outstanding Base wallet and transaction RPC checks passed on direct production replays. [Hosted coverage report](../reports/provider-portfolio/01128-hosted-coverage.json)

The latest public Gas Price row was #15 with zero in epoch 68. Its failure code was `UNSUPPORTED_CHAIN`, distinct from the Ethereum RPC disagreement seen in direct requests. A score after the rollout had yet to appear. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.27 Telegraph onboarding answers

Worker version `71688081-7901-4eeb-a422-f1502c65a23a` reached 100% production traffic at `2026-11-28T12:41:45.741Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Telegraph Knowledge now answers questions about Telegraph, Anjoman, what the service does, and how to register and verify activation of a miner. Each answer cites the checked official documentation. Ten targeted hosted cases passed, including two refusals for out-of-scope questions. [Introduction](https://anjoman.ai/docs/introduction) [Request flow](https://anjoman.ai/docs/protocol/how-it-works) [Miner registration](https://anjoman.ai/docs/miners/miner-registration)

All 742 unit tests and 23 hosted contract checks passed. The local suite passed 244 of 245 cases, and the hosted suite passed 198 of 199. Both suites reported an Ethereum Gas Price RPC disagreement, which also reproduced on two direct hosted retries. [Hosted coverage report](../reports/provider-portfolio/01127-hosted-coverage.json)

The public leaderboard showed Wallet Balance at #7 with 0.182812 in epoch 72, up from #17 with zero in epoch 68. The epoch 72 result followed the 0.11.26 release. The public row does not identify the request's token. Telegraph Knowledge's last published ReferenceForge score was #10 on zero in epoch 68, before this rollout. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.26 WETH wallet balances

Worker version `04af8f0a-cc4d-4327-8a3a-4b5aa0c85a96` reached 100% production traffic at `2026-11-28T07:53:07.388Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Wallet Balance resolves the WETH symbol to its pinned contract on Ethereum, Base, OP Mainnet and Arbitrum One. The response checks the contract symbol and 18 decimals. All four hosted balances used exact agreement at one block hash and matched a third RPC read at that same block. Base Sepolia and an unpinned ticker returned refusals. [Ethereum and Arbitrum WETH](https://ethereum.org/wrapped-eth/) [Base contracts](https://docs.base.org/specifications/reference/base-contracts) [OP Stack WETH9](https://specs.optimism.io/protocol/predeploys.html#weth9)

All 742 unit tests, 236 local cases and 22 hosted contract checks passed. The broad hosted run passed 191 of 192 cases. The remaining Ethereum Gas Price case passed both direct retries after an initial RPC disagreement. [Hosted coverage report](../reports/provider-portfolio/01126-hosted-coverage.json)

Wallet Balance's latest public row was #17 with zero in epoch 68 and preceded this rollout. The same epoch scored Chat Completion and Business Identity at zero after their preceding releases. Its historical weather and storm alerts also remained at zero. The score feed identifies refusal codes and does not show the exact request inputs. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.25 DOI title replies

Worker version `3d8a4926-0112-4377-b0d6-dc56604300d0` reached 100% production traffic at `2026-11-27T19:59:39.443Z`. Miner 6170 was active on 103 Intents and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Chat Completion answers supported paper-title questions by exact DOI or DOI URL. It checks that the Crossref record's DOI matches the question and cites the work. Four hosted examples returned the deposited titles. Missing DOIs, requests for paper findings and unrelated URLs returned refusals. The existing Academic Search DOI lookup also passed a direct production check. [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)

All 742 unit tests, 231 local cases, 22 hosted contract checks and seven targeted production replays passed. The first broad hosted pass hit a client connection interruption. A fresh run passed 186 of 187 cases. The one remaining Optimism transaction replay returned `INVALID_RPC_DATA` again on direct retry and then returned HTTP 200. Chat Completion's latest public row remained #17 on zero from epoch 67, scored before deployment. [Hosted coverage report](../reports/provider-portfolio/01125-hosted-coverage.json) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.24 business identity release

Worker version `15f6259e-7f25-4f63-94c3-55cc70c2aafb` reached 100% production traffic at `2026-11-27T17:55:44.042Z`. Miner 6170 was active on 103 Intents. The hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Business Identity Enrichment accepts an exact Norwegian registered legal name. The name search must find a unique exact match and the organization record must confirm that name. Hosted replays for Equinor ASA, Telenor ASA and DNB Bank ASA matched the register's organization number, domain, published headcount and industry. The organization number path also passed, and wrong names, unsupported domains, foreign identifiers and invalid checksums returned refusals. [Brønnøysund Register Centre](https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/datasets-and-api/data-about-organisations/)

All 742 unit tests, 227 local cases, 22 hosted contract checks and eight targeted production replays passed. The broader hosted run passed 181 of 183 cases. The USDC and USDT holder-count checks returned source validation errors in that run and passed on both subsequent direct attempts. [Hosted coverage report](../reports/provider-portfolio/01124-hosted-coverage.json)

The most recent Business Identity score was #17 on zero in epoch 67 and preceded this rollout. Separately, Weather Forecast reached #1 with 0.9875 in epoch 67, up from #24 with zero in epoch 66. Historical Weather and Storm Alert had no new ReferenceForge score rows at the check. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.23 weather location release

Worker version `67653e7e-e405-4109-8108-d2de9b700b46` reached 100% production traffic at `2026-11-27T15:57:50.023Z`. Miner 6170 was active on 103 Intents, and the hosted YAML SHA-256 matched the registered hash. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Historical Weather accepts full state names and city and state strings without commas for its supported stations. Direct hosted replays verified Seattle and Miami, and Seattle paired with Oregon still returned a refusal. Storm Alert resolves exact Census places for contiguous U.S. alerts and includes the point in the response evidence. The hosted Seattle replay returned an NWS alert, and ambiguous Portland returned a refusal. [NWS Alerts Web Service](https://www.weather.gov/documentation/services-web-alerts)

All 742 unit tests, all 21 hosted contract checks, and 176 of 176 hosted cases passed. The local suite passed 216 of 218 cases. The Wallet Balance and Gas Price cases reported live RPC disagreements. The first score read after deployment found that both weather Intents still showed the zero scores from epoch 66. [Hosted coverage report](../reports/provider-portfolio/01123-hosted-coverage.json) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Live 0.11.22 yield and sentiment release

Worker version `7721255b-949c-41e1-8308-c75109fe0668` reached 100% production traffic at `2026-11-27T15:50:29.567Z`. Miner 6170 remains active and its hosted YAML hash matches the registration. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Crypto Yield adds pinned Aave V3 markets for Ethereum USDT and WETH and native USDC on Base and Arbitrum. Each response carries the underlying token, pool ID and observation timestamp. Direct hosted checks matched DefiLlama's observation for all four markets. Base APY is returned in basis points and excludes incentive rewards. [Aave market data](https://aave.com/docs/aave-v3/markets/data) [DefiLlama yield methodology](https://github.com/DefiLlama/yield-server#apy-methodology)

Sentiment Analysis now accepts direct service opinions and preferences, in addition to first-person adjective phrases. Live examples covered positive, negative and mixed sentiment. A factual delivery date without an opinion still returned `UNSUPPORTED_FEEDBACK`. All 742 unit tests and 197 local cases passed. The first leaderboard check after rollout still showed only pre-release rows for the two Intents. [Score snapshot](../reports/network-quality/01122-target-score-snapshot.json)

Production passed all 159 hosted cases across 19 contracts, with 156 first-pass successes. [Hosted coverage report](../reports/provider-portfolio/01122-hosted-coverage.json)

## Previous 0.11.21 extraction and supply release

Worker version `8e3a4e0a-b503-4ab2-ac63-bc8a3858b839` reached 100% production traffic at `2026-11-27T15:43:26.661Z`. Miner 6170 remains active on 103 Intents, and its hosted descriptor hash matches the registration. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Content Extraction accepts a single CSV record with a header and an optional JSON array of field names. The hosted replay preserved quoted commas, escaped quotes and exact decimal spelling. Duplicate normalized headers and mismatched columns still refuse. Token Supply accepts exact Ethereum contract addresses, including the `eip155:1:` prefix, when both operators agree on `totalSupply()` and `decimals()` at the same finalized block. LINK replay returned 1,000,000,000 whole units at block 26507425. [ERC-20](https://eips.ethereum.org/EIPS/eip-20) [Chainlink contracts](https://docs.chain.link/resources/link-token-contracts)

The release passed 741 unit tests, 175 local replay cases and all 141 hosted cases across 17 contract checks. Two hosted Research Query probes recovered on retry after source errors. The two previously refused examples passed direct production replay, alongside an additional CSV holdout and the duplicate-header refusal case. [Hosted coverage report](../reports/provider-portfolio/01121-hosted-coverage.json)

## Previous 0.11.20 transaction and research release

Worker version `c7ba5433-544f-4d12-9f2b-eabc1b26e296` reached 100% of production traffic at `2026-11-27T15:34:54.042Z`. Miner 6170 remains active and the hosted compact YAML matches its registered SHA-256. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

Transaction Lookup verifies mined OP Stack deposits on OP Mainnet and Base using two RPC operators, the matching receipt and canonical block membership. It reports the L2 execution outcome and preserves the deposit source hash and mint value. Both replayed Ecotone upgrade deposits confirmed at OP Mainnet block 117387812. The baseline refused the tested upgrade transaction with `UNSUPPORTED_TRANSACTION_TYPE`. [OP Stack deposits](https://specs.optimism.io/protocol/deposits.html) [Upgrade transaction](https://optimistic.etherscan.io/tx/0x91f762393442ac507c6852211b62445d82c9b58bae34726ecef2f10b4156f027)

Research Query sends clearly separable compound questions as conjunctive phrase searches and checks that each phrase appears in the returned title or abstract. The physical exercise and sleep quality question went from `NO_RESEARCH_EVIDENCE` to three attributed source records in the public replay. All 741 unit tests passed. An initial hosted deposit replay returned HTTP 503 and passed on recheck. Both latest published validator rows predated rollout, with Transaction Lookup at #3 on 0.500 and Research Query at #20 on zero in epoch 66. [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

The final 0.11.20 production replay passed all 129 cases and all 16 contract checks on the first pass. [Hosted coverage report](../reports/provider-portfolio/01120-hosted-coverage.json)

## Previous 0.11.15 ten Intent coverage release

Cloudflare deployed version `c6fffaec-df4d-4d7a-8512-2502dcdcccaf` at 100% traffic on 26 November 2026 at 09:12 IST. The live Worker reports `0.11.15`. Miner 6170 remains active on 103 Intents, and the hosted YAML bytes match the registered SHA-256. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registration](https://devnode.telegraphprotocol.com/api/miners/6170)

The ten priorities are stock price, delivery window, academic search, DNS lookup, transaction lookup, gas price, wallet balance, weather forecast, loan rate and token supply. This release expands the latter five. The hourly monitor tracks all ten and retains Agent Task as a secondary watch.

Arbitrum gas now uses the L2 execution base fee at a recent block agreed by two operators. Tenderly independently confirmed the returned base fee for one served block. The wallet accepts issuer-native USDC on Arbitrum and USDT on Ethereum. Ethereum USDT supply is verified at a finalized Ethereum block and returned in whole tokens. [Arbitrum execution and posting fees](https://docs.arbitrum.io/arbitrum-essentials/how-to-estimate-gas) [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) [Tether protocols](https://tether.to/en/supported-protocols/)

The forecast uses the Census internal point for an exact nationally unique U.S. place or an exact place and state, including state suffixes without a comma. Ambiguous names still require a state. `Seattle` and `Seattle WA` resolved to the same NWS point. The 15-year Freddie Mac benchmark from FRED matched Freddie Mac's published 6.54% observation for 25 November. [Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) [NWS forecast API](https://www.weather.gov/documentation/services-web-api) [Freddie Mac PMMS](https://www.freddiemac.com/pmms)

All 739 unit tests, 102 focused local checks on recheck and 80 hosted checks on the first pass passed. In the first local run, the two Optimism gas providers briefly disagreed. The same endpoint passed the complete recheck and hosted suite. A public Nasdaq comparison found all five scored stock tickers matched the regular-session closing quote exactly. The public epoch 58 stock score of 0.200 has no recorded failure reason. [Hosted coverage](../reports/provider-portfolio/01115-hosted-coverage.json)

The initial board after rollout showed Loan Rate at #2 in partial epoch 58. Delivery Window at #2 and Token Supply at #4 were the latest rows from epoch 57. No target row in the comparison had a publication timestamp after 0.11.15. [Leaderboard](https://devnode.telegraphprotocol.com/leaderboard/miners) [Score snapshot](../reports/network-quality/provider-top-ten-01115.json)

## Previous 0.11.14 academic and delivery release

Cloudflare deployed version `2d8fc742-20eb-4bc9-972b-629a38a06f36` to 100% of traffic on 26 November 2026 at 00:40 IST. Miner 6170 remains active, and the hosted compact YAML still matches the registered hash for 103 Intents. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Miner 6170](https://devnode.telegraphprotocol.com/api/miners/6170)

Academic Search now accepts a quoted citation title with an optional author and year. It verifies the deposited title, author credit and publication year when requested. Author searches filter out profiles and reviews with different author credits. A scoped result reports the count of matches within its bounded candidate set. Delivery Window now supports FedEx 2Day, 2Day A.M. and Express Saver for contiguous U.S. state pairs. Express routes involving Alaska or Hawaii require address-specific data. [Crossref REST API](https://api.crossref.org/) [FedEx Ship API](https://developer.fedex.com/api/en-se/catalog/ship/docs.html)

All 737 unit tests, 87 local HTTP cases and 67 hosted HTTP cases passed. The hosted suite passed entirely on the first run. A separate Lamport citation probe initially returned HTTP 503 and resolved to the publisher-deposited DOI on replay. [Hosted coverage](../reports/provider-portfolio/01114-hosted-coverage.json) [Lamport DOI](https://doi.org/10.1145/359545.359563)

Partial epoch 56 recorded Academic Search at #2 of 19 with 0.9573 after 0.11.13, and stock at #1 of 11 with 0.945. Both preceded 0.11.14. The hourly monitor uses the new deployment boundary and also rotates through the verified citation and Express Saver fixtures. [Leaderboard](https://devnode.telegraphprotocol.com/leaderboard/miners) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Previous 0.11.13 five Intent release

Cloudflare deployed version `140e5b0f-337c-4cc3-90e4-5af4a89f42fe` to 100% of traffic on 25 November 2026 at 23:48 IST. The public Worker reports `0.11.13`. Miner 6170 remains active on 103 Intents, and the hosted compact YAML matches its registered SHA-256. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) [Registered YAML](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio-compact.yaml) [Miner 6170](https://devnode.telegraphprotocol.com/api/miners/6170)

FedEx Home Delivery now returns the 2026 U.S. guide's estimate of 1 to 5 business days for the contiguous U.S. when the live Ship API documentation corroborates the wider service range. Ground and Home Delivery accept full state names and use the published 3 to 7 business day range between the contiguous U.S. and Alaska or Hawaii. Exact DOI queries resolve a single Crossref record. Public DNS accepts internationalized names and reverse IPv4 and IPv6 queries. Arbitrum One transaction lookups require agreement on the transaction, receipt and canonical block across two operators. The five scored stock tickers agreed with same-minute Nasdaq quotes within 2 basis points before rollout. [FedEx service map](https://www.fedex.com/grd/maps/ShowMapEntry.do) [Crossref REST API](https://api.crossref.org/) [Arbitrum One RPC](https://docs.arbitrum.io/chain-info)

All 736 regression tests and 80 focused local HTTP cases passed. The hosted run passed 10 contract checks and 59 of 60 HTTP cases, including every case on the five priority Intents. Two Base Sepolia gas sources briefly disagreed. Three repeat calls agreed and returned HTTP 200. Reproduce with `node tools/check-intent-expansion.mjs --portfolio --compact --coverage-only`. Add `--hosted` for public verification. [Hosted coverage log](../dist/top-five-0.11.13-hosted.log)

The first post-deploy leaderboard read showed stock rank 1 of 11 in partial epoch 56, scored before the rollout. The latest rows for delivery, academic search, DNS and transaction lookup were from epochs 54 and 55. The hourly monitor watches these five Intents and compares each score timestamp to the verified deployment time. [Leaderboard](https://devnode.telegraphprotocol.com/leaderboard/miners) [Score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

## Previous 0.11.12 coverage release

Cloudflare deployed Worker version `8a56f29d-2725-43fd-ae89-030c4ef69eea` at 100% traffic on 25 November 2026 at 19:04 IST. The public health endpoint reports `0.11.12`. Miner 6170 is active on 103 Intents. Its registered compact descriptor and the hosted bytes share SHA-256 `67e22b7569adaeaf06c20f9004c6c5c9975a334b6db3c3b1435422c0ee487cb9`. [Public health](https://referenceforge-submission.sarojyadav123001.workers.dev/health/portfolio) · [Registry](https://devnode.telegraphprotocol.com/api/miners/6170)

The first 0.11.9 rollout served Ethereum USDC balances, longer US forecasts, and the repaired prime-rate routes. Six Optimism cases returned HTTP 503 during the initial hosted replay. Later Worker logs recorded BlockPI returning HTTP 429. Version 0.11.12 starts Optimism reads with Tenderly and dRPC, the pair that passed the production replay. One unavailable operator can be replaced once within the request deadline. A replacement runs chain and head checks again, and both operators must corroborate the result. Wallet and gas requests use PublicNode as their reserve. Transaction requests use the OP Mainnet public RPC as their reserve because archive receipt access on PublicNode requires a personal token.

All 734 regression tests, 46 targeted local HTTP checks and 11 original public replay cases passed for 0.11.12. Transaction lookup also verifies a created contract address against both receipts, the sender and the nonce. The targeted contract-creation case checks the mined address and 4.07 ETH endowment. [Public replay receipt](../reports/provider-portfolio/01112-public-release.json) · [Transaction](https://etherscan.io/tx/0xba709e47ec94d43db909e2b7d0b4c39d4bd540e4eb4161736c26514398dc3c76)

Reproduce locally with `node tools/check-intent-expansion.mjs --portfolio --compact --coverage-only`. Add `--hosted` to check the public deployment. These direct Provider cases exercise the published request and response contracts. Fresh Engine scoring for the affected Intents remains to be observed. [Leaderboard](https://devnode.telegraphprotocol.com/leaderboard/miners)

## Historical 0.11.5 Telegraph payment replay

Cloudflare deployed Worker version `0ce0371b-33dd-4a65-be8a-99fcd3ed8fcc` on 23 November 2026 IST. It receives 100% of traffic and reports `0.11.5`. Miner 6170 remains active on 103 Intents, and the hosted compact YAML matches the registered SHA-256. All 103 hosted contract checks and 364 of 366 hosted cases passed in the full run. Two vulnerability metadata lookups returned HTTP 503 after the retry and returned HTTP 200 in a later targeted recheck. [Miner 6170](https://devnode.telegraphprotocol.com/api/miners/6170) · [Registered YAML](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio-compact.yaml)

One owner-authorized Engine direct call returned HTTP 200 and a receipt for registration 6170 and `ONCHAIN_TX_LOOKUP_GENERAL`. The raw answer matched the Ethereum mainnet USDC sample at receipt log 16. The hosted checker rejected an expected amount one base unit higher. The Engine call consumed 0.01 Base Sepolia test USDC. Two RPC operators agreed on the settlement block and transfer, and the hash re-derived from the public signal payload matched the Engine response. The call used the native request form to retain the raw receipt event, and is evidence of a targeted delivery. The local capture and verification are under `reports/provider-acceptance/`. [Public Engine signal](https://devnode.telegraphprotocol.com/engine/v1/signal/0x6b6dd7dcd6b363ddc51dce3bf9ba232cb58177236c2e79ef98c31c30d4afeb92) · [Base Sepolia settlement](https://sepolia.basescan.org/tx/0x2290056409ac2abf0750be947b0d3e5cdadebd5144c6ef040fd99b76a3f31f33)

## Ethereum payment workflow in 0.11.5

The gas route estimates the USD execution cost of a simple 21,000-gas native Ethereum transfer using exact wei and a corroborated ETH/USD price. If price retrieval, freshness or agreement fails, it still returns the verified gwei quote with the reason the USD estimate is unavailable. An ERC-20 transfer has its own execution cost. Base responses continue to expose execution gas and exact wei. [Ethereum gas](https://ethereum.org/developers/docs/gas/)

The transaction route decodes ERC-20 `Transfer` events from a receipt agreed by two RPC operators. The payment checker compares the caller’s expected token contract, recipient and exact base-unit amount against a single event, with an optional payer. It reports distinct verdicts for a unique match, mismatch, multiple exact matches, reverted execution and unverified evidence. The matching rule covers observed receipt events and canonical inclusion. Token authenticity, net balances and settlement finality require separate evidence. [ERC-20 standard](https://eips.ethereum.org/EIPS/eip-20)

~~~powershell
node tools/check-payment-workflow.mjs --local --chain ethereum `
  --tx 0xc41b41fb1c3eea59ea87b9e90edf476fb202e8daf02f19f469cdf497adbc76e0 `
  --token 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 `
  --recipient 0xf9dec5642e2b51ba67c695144d3360fab966f5a3 `
  --payer 0x978e75381d64fb18af7112e42fa76a211a773456 --amount-raw 700062020
node tools/compare-fx-references.mjs --currency EUR
node tools/compare-fx-references.mjs --currency CAD
~~~

The sample matched Ethereum receipt log 16 at block 25,920,000. Blockscout returned the same USDC contract, payer, recipient and amount. To test an amount mismatch, rerun with `700062021`. The FX tool reports each rate in quote currency per USD and records the Kraken trade time, Coinbase retrieval time and ECB publication date. EUR differed by 38.22 basis points from the ECB daily reference and 5.75 from Coinbase spot in one live sample. The sample does not identify the epoch’s reference. [Payment sample](https://eth.blockscout.com/tx/0xc41b41fb1c3eea59ea87b9e90edf476fb202e8daf02f19f469cdf497adbc76e0) · [ECB publication policy](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)

Local verification passed all 103 live contract comparisons, 572 Worker cases on the first pass and 726 regression tests. The compact descriptor remains byte-identical to the active registration. The `transfer_fee_usd` field and decoded events are part of the direct response. The registered mapping still exposes the existing fields. The offline receipt checker accepts the v4 contract for registration 6170 and checks the descriptor hash and six mapped fields. Its current v4 evidence is an offline fixture and a direct hosted capture. The targeted native Engine delivery described above verifies the raw transaction output.

## Epoch 44 follow-up

On 23 November 2026 IST, the public Explorer returned two rows for epoch 44 at the time of review. `FX_NOW_EUR` scored 0.54 at rank 15, down from 0.86 at rank 14 in epoch 43. `FX_NOW_SEK` scored 1.00 at rank 6, up from 0.94 at rank 7. The EUR score carried no public failure reason. A spot comparison found the current Kraken midpoint close to Coinbase's contemporary spot estimate, while the ECB daily reference differed. That sample does not identify the scoring reference or explain the drop. [Public score history](https://anjoman.ai/api/explorer/scores?miner=referenceforge-numeric&limit=100&offset=0)

Epoch 43 had 85 rows, including 64 zeroes and 60 HTTP 422 responses. Transaction and gas lookup returned `UNSUPPORTED_CHAIN`; wallet balance returned `INVALID_ADDRESS`. The log does not expose the exact request values. Version `0.11.4` expands these three existing routes to Ethereum mainnet and accepts on-chain `.eth` wallet names. The two RPC operators must agree on the verified Ethereum transaction and canonical block or on the wallet's exact balance and optional ENS address at the same block hash. The ENS route does not follow off-chain gateways. Gas quotes still require exact agreement from two fresh RPC reads. [ENS Universal Resolver](https://docs.ens.domains/resolution/) · [Hash-pinned Ethereum reads](https://eips.ethereum.org/EIPS/eip-1898)

The 103 live contracts matched and all 572 local cases passed on the first run. All 723 regression tests passed. Three public-input comparisons changed from HTTP 422 on the hosted release to HTTP 200 in the local Worker. The mined Ethereum sample took 0.86 seconds and matched all six mapped fields and exact wei against Blockscout. The `.eth` wallet case took 1.71 seconds and a third RPC matched its balance at the same block hash. The Ethereum gas case took 0.53 seconds. These are direct service checks. The currently indexed YAML retains its original scope descriptions and exact bytes. [Portfolio check](../reports/provider-portfolio/0114-local-compact-acceptance.json) · [Payment replay](../reports/provider-portfolio/epoch-44-payment-replay.json) · [Blockscout reference](https://eth.blockscout.com/tx/0xb7d8f7c1db7b5c58b86142b3431464cc2e91bf80376b68188f189265b97aa564)

## Earlier 0.11.2 registration and local quality update

On 23 November 2026 IST, the public node reported miner **6170 active on 103 Intents**. The hosted Worker reported version `0.11.2`. Its compact YAML matched the registry SHA-256 `67e22b7569adaeaf06c20f9004c6c5c9975a334b6db3c3b1435422c0ee487cb9` and the locally generated bytes. The 51-Intent releases below are historical. [Miner 6170](https://devnode.telegraphprotocol.com/api/miners/6170) · [Registered YAML](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio-compact.yaml)

Local Worker `0.11.3` rejects malformed query encoding, oversized queries and ill-formed JSON strings before source access. An upstream error or fallback result cannot be returned as a successful mapped answer. The model-origin route verifies longer Unicode and multiline text against its exact signed digest. Both signed URL verdicts accept longer URLs with intact attestations. The registered descriptor remains byte-identical.

The hosted baseline passed 318 of 319 cases. The research lookup timed out on both attempts. In the final local run, the same request returned three attributed results via PubMed in 8.9 seconds. A separate replay with a simulated Europe PMC outage reached the real PubMed search and abstract APIs and returned three cited results in 1.9 seconds. The fallback uses the PMC Open Access filter, requires matching PubMed IDs and checks fetched records for retractions. The response identifies which index supplied the excerpts. [PMC Open Access Subset](https://pmc.ncbi.nlm.nih.gov/tools/openftlist) · [NCBI E-utilities](https://www.ncbi.nlm.nih.gov/sites/books/NBK25499/)

~~~powershell
node --test --test-concurrency=1 test/*.test.mjs
node tools/check-intent-expansion.mjs --portfolio --compact
~~~

All 719 regression tests and 568 local Worker cases passed. The first-pass run matched all 103 live contracts with 143 successful requests across the full portfolio. It tested each required parameter in isolation and each route for duplicate parameters and malformed encoding. Wrangler built the `0.11.3` bundle in dry-run mode. The run details are in `reports/provider-portfolio/0113-local-compact-acceptance.json` and `reports/provider-portfolio/research-outage-replay.json`. The update is local. Engine delivery and independent mission use still need evidence for these changes.

## Historical rollout

The expansion uses the current Sepolia deployment. The first hosted test covered 55 candidate Intents, and the release scope is 51 after removing four routes with recurring upstream failures. [Current deployment parameters](https://anjoman.ai/docs/protocol/addresses-and-params)

## Entry

| Field | Value |
| --- | --- |
| Project | ReferenceForge |
| Track | Miners / Providers |
| Registry | [Miner 6145](https://devnode.telegraphprotocol.com/api/miners/6145) was active with 51 Intents and the matching descriptor hash on 21 November 2026 IST. |
| Previous registrations | [6130](https://devnode.telegraphprotocol.com/api/miners/6130), 51 Intents, and [6025](https://devnode.telegraphprotocol.com/api/miners/6025), five Intents |
| Release scope | 51 canonical mappings, including the previous five and 46 additions |
| YAML | [Hosted descriptor](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-provider.yaml) |
| SHA-256 | `0x31d3630f5fd0502124cc5df3df8b807a8f4394d1275c37af7d9795aed10ef9a5` |
| Worker | `referenceforge-submission`, version `67bed5c7-2e72-4b6d-93c0-2a03c8ea1b0c` (`/health` version `0.9.5`) |
| Authentication | `none` |
| Read-only chain and bond report | `reports/provider-submission/sepolia-usdc-preflight.json` |
| Reproduction reports | `reports/provider-submission/local-acceptance.json` and `reports/provider-submission/hosted-acceptance.json` |

ReferenceForge provides verifiable results for selected blockchain, logistics, weather and compliance workflows. Each endpoint declares its supported inputs. The Worker records the data source, observation or retrieval time, and any relevant block, data digest or decision rule. For caller-supplied records it discloses the comparison rule. Out-of-scope requests and inconsistent upstream results return explicit errors.

The Worker uses public data and deterministic checks. Hosting capacity depends on the Workers plan and upstream limits. The active miner advertises a 0.01 USDC floor. Use public or synthetic inputs for reproduction. Cloudflare query-string redaction is enabled for logs and traces.

## Expanded portfolio with 103 Intents

The new portfolio adds 38 mappings to the earlier 65-Intent candidate. The generated descriptor is `reports/provider-portfolio/referenceforge-portfolio.yaml`. It documents exact accepted inputs for each mapping. The 51-Intent descriptor remains at its registered SHA-256.

The focused run matched all 38 live contracts and passed 117 cases on the first attempt. It includes a finalized Ethereum reserve reading agreed by two RPC operators. Wrangler built the release bundle in dry-run mode. The wider contract check detected version changes and an optional year for the World Bank lookup. The candidate SHA-256 after alignment is `26c8fa531e84c495ccec87a538dd30e608e633890f193cd3eeafcebd86ce43c2`.

The final run matched all 103 node contracts and passed all 319 local Worker cases on the first attempt. All 717 regression tests passed. Cloudflare release `fc688673-4634-4245-ac5a-611a4a92bcde` hosts the expanded YAML byte for byte. The hosted run matched 103 contracts and passed 313 of 319 cases. Six upstream requests returned HTTP 503 after the automatic retry. A later targeted recheck returned HTTP 200 for the positive CI regression and PubMed cases. Public registry readback still confirms miner 6145 with the 51-Intent YAML and its exact registered hash. [Hosted portfolio YAML](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio.yaml)

The repaired Cloudflare release `09c08e86-c07a-40ba-a8b0-2fa0f613eed1` serves the new upload URL. Its verified SHA-256 is `384ade52c0f626d9e011cb9a4ee3e06672076ea51db8f88ee7785420febcd70c`. The two earlier descriptor URLs still serve their original bytes. The six previously failing cases returned their expected statuses against the new release. The separate ETH/USDC quote had a transient source failure in the first new full run and returned HTTP 200 on two later calls. [Repaired 103-Intent YAML](https://referenceforge-submission.sarojyadav123001.workers.dev/referenceforge-portfolio-v2.yaml)

GitHub Actions verification can read the public run summary when the REST API is unavailable. It validates the exact run, commit and workflow path. Holder counts can use the Blockscout token page or Etherscan and identify the index that supplied the count. CoinGecko and CoinLore can provide market capitalization and volume when CoinPaprika is unavailable. Coinbase still checks the price independently, and the response labels CoinLore’s timestamp as retrieval time. Europe PMC can supply study-design counts when PubMed is unavailable. The response names the index used for both study-design groups.

Cloudflare release `78b0c865-20d6-46e8-8a7f-ef64ba85c561` adds a SushiSwap quote via LI.FI when either original swap quote fails. A comparison still requires two quotes on the same input and chain. Both fallback paths passed with a simulated primary outage and live backup quotes. The final hosted run passed 319 of 319 cases on the first attempt, and all 103 contract checks passed. The upload URL and its SHA-256 are the ones listed above.

| Workflow | What the added routes verify |
| --- | --- |
| Market and public data | The ECB USD/SEK reference cross-rate, WBTC Chainlink reserve at an agreed finalized Ethereum block, a scoped US equity quote, NWS storm alerts, Sentinel-2 scene metadata, and the USPS flat-rate envelope tariff. |
| Publication and media | Exact title metadata for a Crossref DOI, published npm advisories, a self-declared Bluesky bot label, current and historical Commons file hashes, and PNG chunk structure. |
| Operational records | Signed sales and purchase orders, stock and shelf-price snapshots, power telemetry, carrier milestones, hotel and flight quotes, and booking holds. |
| Risk and provenance | Signed supplier results for exact product serials, opaque liveness sessions, disputes and settlement controls, venue self-trades, model text origin, and URL, file hash and threat indicator scans. |
| Bounded text tasks | Draft an invoice reminder or receipt request, interpret explicit support feedback, flag credential patterns in public support messages, and review TypeScript strictness options. |

The signed-record routes prove that the exact bytes match the key chosen by the caller, and that the payload satisfies the endpoint’s date, freshness, identity and value checks. Before relying on a record, the caller obtains the issuer's Ed25519 public key from a trusted channel and compares it to the key in the request. The compatibility tests use disposable synthetic issuers. They do not establish that a hotel, airline, merchant or identity service has integrated with the miner. Availability checks require a signed supplier record and do not search live booking inventory.

Signed payloads have the exact form `TYPE|FIELDS|ISSUED|EXPIRES`. The unsigned fields and allowed record types are described by each endpoint. Times are Unix seconds. Ed25519 signs the UTF-8 bytes of `ReferenceForge operational record v1`, a single newline, and the payload. The request encodes the raw public key and signature as unpadded base64url in `KEY~PAYLOAD~SIGNATURE` form. The acceptance checker generates new synthetic signatures and checks failure cases whenever it runs.

The live catalogue had 136 canonical names. It exposed neither a request nor a response schema for 28. Of the 43 additional Intents with contracts, this portfolio implements 38. The port source publishes a median while the protocol requests an average. The card-prefix request cannot prove the full card checksum required by its response contract. General deepfake detection and X search still lack a qualified source. Sanctions retains its separately verified OFAC snapshot and requires its dedicated refresh binding.

~~~powershell
node tools/check-intent-expansion.mjs --portfolio --latest-only
node tools/check-intent-expansion.mjs --portfolio
~~~

## 21 November expansion candidate

The previous candidate covered 65 Intents. The Worker keeps the portfolio on a distinct path so the existing registration continues to resolve to its exact original bytes. The production endpoint still serves the 51-Intent release.

The 65-Intent candidate matched all live contracts and passed all 201 local Worker checks on the first attempt. The focused run passed 46 checks across the 14 additions. Wrangler packaged the Worker in dry-run mode. The candidate YAML SHA-256 is `59caa9f842bfd265c5a5331eb7d654f15622abd007a0f5c0037f10bc48e9753d`. The published 51-Intent YAML still matches the registry hash. The Optimes profile was unavailable for the live Cloudflare account check, so the candidate remains local.

| Added or recovered workflow | Exact scope |
| --- | --- |
| Loan benchmark and benchmark comparison | FRED US bank prime and Freddie Mac 30-year fixed rate, with the latest observation date for each series. |
| Carrier serviceability and delivery window | FedEx Home Delivery coverage by contiguous US state and the published Ship API regional estimate in business days. |
| Fare rule verification | Directly booked Amtrak Flex refunds and changes before departure. |
| Power pricing | Published hourly CAISO day-ahead price for NP15, SP15 or ZP26. |
| Execution quote comparison | Gross USDC output for one ETH on Ethereum at KyberSwap and Velora. No execution. |
| Financial data | BTC, ETH or SOL capitalization and volume from CoinPaprika with an underlying USD spot cross-check at Coinbase. |
| Task completion and result evaluation | Exact-cent invoice allocation and explicit payment-record consistency checks. |
| Chat completion | Source-cited reply to an explicit supported fact check. |
| Holder counts and CI checks | Public Ethereum holder totals, plus exact public GitHub Actions patch and regression run readbacks. |

The existing corporate registry route adds exact Norwegian legal names and GLEIF LEI records, separating legal-entity status from LEI renewal status. Fact check accepts exact LEI status claims alongside SEC and NVD checks. Event outcome resolution adds six completed men’s FIFA World Cup finals. Web search returns contextual excerpts from its matching Wikipedia results. Research reports excerpts against individual studies and rejects retracted records. The separate sanctions runtime checks both OFAC releases with expiry and completeness checks. General model chat still requires a Workers AI binding and source-backed hosted validation. The sanctions route requires its own storage and refresh qualification.

The catalogue contained 136 active names when checked. Of 85 outside the current registration, 28 had no request or response contract. Several remaining contracts need transactional, private or fresh external data that this candidate cannot reproduce. A larger mapping count alone adds little evidence for the intelligence-quality and technical-impact criteria. [Telegraph Season II judging rules](https://hackathon.telegraphprotocol.com/rules)

~~~powershell
node tools/check-intent-expansion.mjs --portfolio --additions-only
node tools/check-intent-expansion.mjs --portfolio
node tools/prepare-sanctions-snapshot.mjs --check
~~~

## Reproduce and review

Use Node.js 24, the repository's locked dependencies, and the prepared Census data from [US place weather](US_PLACE_WEATHER.md). Run these from the repository root in PowerShell.

~~~powershell
npm test
node tools/check-intent-expansion.mjs
npx --no-install wrangler deploy --config deploy/intent-expansion.wrangler.jsonc --dry-run --outdir ../dist/provider-submission-51 --minify
node tools/check-intent-expansion.mjs --hosted
node tools/preflight-intent-submission.mjs --hosted
~~~

The checker compares the YAML against live request and response contracts, matches the served bytes, and tests each supported route plus failure cases. It records first-pass failures and retries. Forecast defaults to 24 hours and currency conversion defaults to 1 USD. Historical weather can use the NOAA station file when the Daily Summaries API is unavailable. Readback still requires agreement with the NWS CF6 report. [NOAA station file format](https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt)

On 19 November 2026 IST, all 51 contract checks and 89 hosted checks passed. The research query required one retry after a source 503. A separate Base transaction probe returned 503 before the passing full hosted run. The local Miniflare run could not reach Kraken reliably, so the hosted run is the reproduction evidence for the market routes. The regression suite passed all 690 tests.

Anjoman parsed the exact descriptor and reached all 51 routes. Each generated probe returned HTTP 422 under the declared input restrictions. The direct hosted checks supplied supported inputs and verified the returned data. [Anjoman sandbox result semantics](https://anjoman.ai/docs/miners/validation-api)

The hosted 55-Intent trial reported recurring source failures for CoinGecko market data, Ethereum holder counts and both public CI routes. Its evidence remains under `reports/provider-submission-55/`. The previous read-only preflight was captured before 6130 was registered. Confirm node indexing for 6130 and the exact Intent set when collecting Engine evidence. [Anjoman activation guide](https://anjoman.ai/docs/miners/miner-registration)

## 20 November compatibility and reliability checks

The pre-change hosted run matched 49 of 51 contracts and passed 85 of 89 cases. Telegraph now reports version 1 for both request and response on vendor verification and NHL event resolution. Base transaction lookup and Ethereum token supply still failed after a retry on the published Worker. The pre-change report is `reports/provider-submission/hosted-acceptance-before-all-intents.json`.

The 20 November release aligns both version pairs, checks required inputs and mapped outputs for every registered Intent, bounds POST body reads, and retries eligible transient HTTP responses within bounded upstream deadlines. Blockchain verification still requires two operators to agree. Before deployment, 694 regression tests, all 51 live contract checks and 139 of 140 local Worker cases passed. Both failing blockchain cases and all 51 missing-parameter cases passed locally. The Europe PMC search exceeded its deadline in both local attempts. The public Worker serves the registered YAML byte for byte.

The post-deployment run matched all 51 live contracts and passed 140 of 140 hosted checks, including a successful request and a missing-parameter refusal for each Intent. The Uniswap liquidity case passed on a second request after an RPC failure. Base transaction lookup, Ethereum token supply, and Europe PMC search passed. The Anchorage weather workflow also passed with the node's active registration and descriptor hash verified.

## Precision and finality improvements

Currency conversion multiplies by the exact bid/ask midpoint ratio and rounds once to cents. Three targeted fixtures reproduced errors in the previous two-step conversion. A half-cent case went from 1.00 to 1.01, and the two large-amount cases corrected 0.49 discrepancies in opposite directions. The response exposes the rate ratio for independent recomputation. Uniswap liquidity values the two exact reserve integers using the original decimal price strings.

The transaction route now checks the reported index against the transaction list from both RPC operators. It emits six-decimal ETH while retaining exact transferred wei. The unemployment route uses the same rounding precision and preserves the source percentage. The prior Worker refused the Base transaction below for JSON precision loss. The updated Worker returned 0.081914 ETH with exact evidence of 81913861216990144 wei, and the reference checker matched all six fields and both refusal cases.

~~~powershell
node tools/mission-tx-acceptance.mjs --submission --chain base --tx 0xfcbf679e664f439b1d83575cd77440a92c2b8969f628e7cea2850217173885ef
~~~

The Beacon validator route can use the earlier of two recent finalized checkpoints after both sources confirm its block root and state root. Conflicting roots, unfinalized data and lags beyond two epochs still fail. Checkpoint transitions were tested with fixtures. The live smoke test checks the actual finalized state and validator response.

All 701 regression tests and all 144 local Worker cases passed. The hosted run matched all 51 live contracts and passed 139 cases on the first attempt and 142 of 144 after its automatic retry. Historical Ethereum balance and the PubMed evidence map passed on separate targeted rechecks. The PubMed study counts and all six citations matched direct NCBI queries. The targeted report is `reports/provider-submission/precision-targeted-readback.json`.

## RPC latency and reliability

Use two source reads to establish the finalized Ethereum block once per Worker isolate for up to 20 seconds. The cache holds the block header and its original RPC evidence. Each Ethereum supply or Uniswap request checks live state against the same hash on both RPC operators. Warm responses disclose when the block proof was first checked and count the RPC calls actually made for that request. Uniswap starts price lookup while the chain reads run. At a checkpoint transition the later operator checks the earlier block, which the earlier operator has already verified.

Base transaction verification uses two batches of three reads per operator. The receipt and both canonical block queries share the second batch. A stalled batch gets one retry with the same operator inside the 4.5-second batch deadline. Base mainnet lookup uses Alchemy and dRPC, with Allnodes PublicNode in reserve. If one operator becomes unavailable, the replacement pair repeats the full verification within the original 11-second request budget. Conflicting responses still cause refusal. Ethereum state reads use dRPC and Alchemy. The source qualification matched three Base transactions, four Ethereum balances from block 10,000,000 onward, and hash-pinned USDC state. Separate services can still share infrastructure, and public endpoints can fail. [Alchemy Ethereum endpoints](https://www.alchemy.com/rpc/ethereum)

~~~powershell
node tools/benchmark-provider-latency.mjs review 6
~~~

The benchmark runs Base transaction lookup, Ethereum token supply and Uniswap pool liquidity as a sequence. It checks response data and both witnesses and logs failures, wall time, successful median, maximum observed attempt, reused proofs and RPC call counts.

| Route | Previous release, passed | 0.9.2, passed | 0.9.2 median | 0.9.2 slowest |
| --- | ---: | ---: | ---: | ---: |
| Base transaction | 1/6 | 6/6 | 509 ms | 1,235 ms |
| Ethereum token supply | 0/6 | 6/6 | 311 ms | 418 ms |
| Uniswap pool liquidity | 0/6 | 6/6 | 354 ms | 437 ms |

Both public samples used the Singapore Cloudflare edge and ran minutes apart. The first deployment restored Ethereum reads but the Base public RPC failed from Cloudflare after succeeding locally. The final deployment recovered all tested routes. Successful transaction responses used four RPC requests, down from five in the prior release. Eleven of the twelve successful Ethereum responses reused the header proof and used two live RPC requests each. The standby operator was exercised with an injected failure. The sample does not measure long-run availability. The reports are `reports/provider-submission/latency-before-anchor.json`, `latency-after-anchor.json` and `latency-after-reserve.json` in that directory.

Release 0.9.2 passed all 706 regression tests, all 51 live contracts and all 144 hosted cases on the first attempt. The hosted YAML matched the generated bytes and the hash of active registration 6130. The separate Base payment check compared all six transaction fields and exact wei to two reference RPC operators and checked both refusal cases. The PubMed evidence map was the slowest successful hosted check at 3.62 seconds.

For H2, replay a Base payment reconciliation or pool validation workflow with a reviewer-selected input, then inject a source failure in a local run. Include correct answers, recovery within the app deadline and the Telegraph receipt if the Engine delivers the request. More labels would consume review time with little evidence of additional mission impact. [H2 Provider judging rules](https://hackathon.telegraphprotocol.com/rules)

## Historical filing, weather and public-source improvements

Filing lookup, fact checking and accession verification read up to three EDGAR archive files named by the issuer’s official index that overlap the requested date range. The Worker validates file identity, advertised date bounds, row count and repeated accession metadata. Microsoft’s archive showed that a valid file can end short of the date advertised in the index. The Worker checks every row is inside the advertised interval. Missing or contradictory evidence returns an error. Archive responses cite the downloaded files. Apple’s 2010 and Microsoft’s 2003 Form 10-K are reproduction cases. The old release returned `ARCHIVED_FILING_PERIOD` for all five original Apple requests, including matching and mismatching date and accession claims. [SEC data API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

The NHL score and winner-condition Intents can reuse the same final result within the upstream cache lifetime, capped at 30 seconds. The response preserves the original fetch time and source digest and identifies a cache hit. Historical weather tries the compressed NOAA station archive if Daily Summaries is down or returns an empty list for a station-day present in CF6. It retains the fixed-width station file as a second NOAA download option. Both archives used for an answer still have to agree. Bitcoin hashprice can replace one unavailable explorer with a read from BlockCypher. The two successful sources still have to agree on the exact block hash and difficulty. [NOAA compressed station format](https://www.ncei.noaa.gov/pub/data/ghcn/daily/by_station/readme-by_station.txt) and [BlockCypher block-height API](https://www.blockcypher.com/dev/bitcoin/)

In a direct provider replay, an injected empty Daily Summaries result recovered the Miami station-day through the actual compressed NOAA file and CF6, returning 158.8 mm in 12.4 seconds. The full uncompressed download missed the deadline on the earlier replay. The Worker runtime separately passed a padded gzip fixture, and the regression suite covers wrong flags and duplicate measurements. With an injected Mempool explorer outage, two actual Bitcoin sources reproduced hashprice 49506.33367 at block 900000. These are author-run fault tests with live backup sources.

Release 0.9.5 passed 709 regression tests, 51 live contract checks and all 150 hosted cases on the first attempt. The hosted descriptor matched the generated bytes and the registered hash of active miner 6130. The hosted SEC checks covered both historical filings, a true and false date-range claim, and a correct and incorrect accession. Public epoch scores are a separate source of evidence. [Hosted acceptance](../reports/provider-submission/hosted-acceptance.json)

## Weather workflow reproduction

~~~powershell
node tools/check-provider-weather-mission.mjs --submission --direct-only --location 'Anchorage, AK'
node tools/check-provider-weather-mission.mjs --submission --direct-only --location 'Miami, FL'
~~~

On 19 November 2026 IST, Anchorage reported 2 °C and a six-hour minimum of −3.889 °C, triggering the example 8 °C alert. Miami reported 27 °C and a six-hour minimum of 23.889 °C, leaving the alert clear. Separate reads of the two NWS station observations matched the timestamps, Celsius units and current temperatures. The checker reproduced forecast extrema and peak hourly precipitation probability, validated the contiguous forecast window and rejected unsupported requests. Use `--submission --registration 6130` in place of `--submission --direct-only` to require the node's active registration and descriptor match. The author-run checks use direct HTTP. Telegraph Engine delivery and independent app use remain unverified.

## Demo or reviewer walkthrough

1. Inspect the generated descriptor and compare it with the public bytes.
2. Run Bitcoin hashprice at blocks 800000 and 900000. Recompute the cited subsidy and compact target, then try an out-of-domain block parameter.
3. Request the Ethereum Uniswap V2 USDC/WETH pool reserves. Inspect the common finalized block, the two price sources, and the public index comparison in the smoke report.
4. Reconcile two exact invoice amounts or verify a historical official weather threshold. Try a mismatched invoice ID or an unsupported station.
5. After owner admission, attach the matching Engine receipt and applicable accounting evidence. Use only reproduced results when describing verified coverage or mission delivery.

The owner selects showcase permissions and buyer introductions in the H2 form. Final submission completion requires the official receipt. [Season II rules](https://hackathon.telegraphprotocol.com/rules)
