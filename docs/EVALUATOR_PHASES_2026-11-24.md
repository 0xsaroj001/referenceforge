# Telegraph Season II learned evaluator phases

Public network readback captured on 24 November 2026 IST. Recheck routing and pool eligibility before a release. The node's live contributor minimum was three. Benchmarks, RPC captures and training logs are kept under ignored local reports.

## Phase 1 · Transaction Lookup

The concrete `ONCHAIN_TX_LOOKUP_GENERAL` intent uses the `ONCHAIN_TX_LOOKUP` judgment prefix. It had 32 listed miners and eight eligible contributors. The 902-row active pool snapshot had 463 qualification and 439 ranking rows. Generic adapter #900005 served the intent. The older ReferenceForge registration #189 used a demo runner and was rejected before file download. [Intent contract](https://devnode.telegraphprotocol.com/engine/v1/intents/ONCHAIN_TX_LOOKUP_GENERAL) · [Pool](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=ONCHAIN_TX_LOOKUP_GENERAL) · [Registry](https://devnode.telegraphprotocol.com/api/wasm?intent=ONCHAIN_TX_LOOKUP&resolve=ONCHAIN_TX_LOOKUP_GENERAL)

The frozen benchmark uses 330 Base mainnet blocks, checked at both Base's public RPC and PublicNode. The capture binds the receipt and transaction to the supplied block and transaction index. Three disjoint block windows supply 380 training, 120 validation and 120 holdout preferences. Candidate assertions cover execution status, selecting the right receipt when an unrelated receipt is present, and zero native value transferred after a revert despite nonzero attempted value. Correct labels come from the receipt and the transaction value. The preference alternatives and the abbreviated prose formats are constructed. Scope is Base mainnet mined transactions with recipient addresses. The benchmark has no pending, unknown, contract-creation, token-transfer or full canonical JSON cases. [Base RPC documentation](https://docs.base.org/get-started/connect-to-base) · [PublicNode](https://www.publicnode.com/)

The pinned official kit passed the dataset gate. The length baseline was 60/120, a last-receipt and attempted-value baseline was 84/120, and both the exact dual-source checker and a prompt-only receipt matcher reached 120/120. A receipt formatting shortcut can also solve all 48 original mismatch cases because receipt position correlates with rendering style. Swapping receipt order breaks that shortcut on all 48. The separate order audit was frozen after the corpus and after the first training launch. The main holdout remained unchanged.

Test evidence removal, counterfactual reversal of the receipt result, foreign receipt rejection, and the hash-only request separately. On-chain truth cannot be recovered from the hash input by the network-isolated adapter. The canonical intent accepts only `tx_hash` and `chain`. A release therefore needs evidence of useful, robust ordering under inputs Telegraph can actually deliver. High accuracy on receipt excerpts alone establishes a local workflow result. [Evaluator runtime](https://anjoman.ai/docs/scoring/build-a-scoring-module)

### Release decision

Keep this candidate as a local experiment. The selected checkpoint tied the exact receipt matcher on the original holdout and missed every case when the two intact receipt excerpts changed order. The hash-only result was 64/120. A release would add a scorer that cannot establish chain truth from the live request and loses the existing checker's evidence binding on a realistic control. Use the existing evidence checker for the H2 payment-verification example.

The laptop's first training attempt ran out of memory. A smaller-batch run was interrupted before saving a checkpoint. The completed run used the unmodified official kit at `1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd`, Foundation-matched ModernBERT, rank-8 LoRA and a two-pair GPU microbatch. Validation accuracy over the four epochs was 71/120, 67/120, 109/120 and 119/120. The fourth checkpoint had the lowest validation loss at 0.0097. The pinned trainer wrote the checkpoint and official PASS report before its known final print raised a NameError.

| Frozen comparison | Learned FP32 | Prompt-only receipt matcher |
|---|---:|---:|
| Grounded holdout | 120/120 | 120/120 |
| Evidence removed, retaining original preference for diagnosis | 61/120 | 120 ties |
| Evidence replaced to invert the preference | 117/120 | 120/120 |
| Foreign receipt only, correct response abstains | 103/120 | 120/120 |
| Matching receipt present, correct response answers | 89/120 | 120/120 |
| Full transaction hash without evidence | 64/120 | 120 ties |
| Original receipts in swapped order | 0/48 | 48/48 |

[Training result](../reports/judgment-tx-2026-11-24/ONCHAIN_TX_LOOKUP/pilot/result.json) · [Evidence controls](../reports/judgment-tx-2026-11-24/ONCHAIN_TX_LOOKUP/pilot/grounding-results.json) · [Prompt-only and shortcut audit](../reports/judgment-tx-2026-11-24/baseline-audit/prompt-only-baseline.json)

The official parser validated all 178 tensors in the 6,776,908-byte `lora-v1` package. The Keccak-256 of the exported bytes is `38d62e8433f7e080c289a71910e285923794b731111ed5ff8fef369714bf5785`. The canonical executor ordered **29/30** on the predeclared six-stratum holdout prefix. The serving generic adapter #900005 scored **16/30** and the prompt-only receipt matcher scored **30/30** on those same pairs. The native candidate lost one receipt-mismatch pair that the FP32 checkpoint won. Its first 30-input POST repeated bit for bit with matching identity echoes in 57.92 and 60.05 seconds. The export and native replay are local evidence for the release decision. [Package parser](../reports/judgment-tx-2026-11-24/ONCHAIN_TX_LOOKUP/pilot/official-package-parser.json) · [Candidate native replay](../reports/judgment-tx-2026-11-24/ONCHAIN_TX_LOOKUP/pilot/candidate-native-prefix-30-result.json) · [Generic native replay](../reports/judgment-tx-2026-11-24/ONCHAIN_TX_LOOKUP/native-reference/current-generic-prefix-30-result.json)

## Phase 2 · Candidate order

The feed check counted 1,127 successful user-tagged rows among 1,200 sampled records, using the latest 500 and seven 100-row windows at the same UTC time on earlier days. Counts represent observed testnet requests in those windows. Commercial demand and independently funded use require separate evidence. Miner counts represent listed supply. [Public feed method](https://anjoman.ai/docs/using/daemon-signals) · [Local sample](../reports/judgment-phase-plan-2026-11-24/public-user-demand-sample.json)

Every row below was a judgment intent with an active pool at capture. The order prioritizes evidence the shipped evaluator can see, the prospect of beating a fair baseline and a concrete H2 workflow. [H2 missions](https://hackathon.telegraphprotocol.com/missions) · [Judging and delivery rules](https://hackathon.telegraphprotocol.com/rules)

| Order | Intent | Listed miners | Sampled requests | Contributors | Scoring | Label and workflow fit |
|---:|---|---:|---:|---:|---|---|
| 1 | `INVOICE_LEDGER_RECONCILE_GENERAL` | 16 | 0 | 4 | Generic | The request has strings for the invoice and ledger references. Verify what scoring gets to see. Municipal check registers offer real amounts and links for expense-ledger tests. |
| 2 | `WALLET_BALANCE_CHECK_GENERAL` | 26 | 25 | 5 | Generic | Strongest observed request volume in this set. Block-pinned RPC labels are available for treasury checks. The canonical input lacks the reference balance and observation block, so start only if a useful judgment task survives the hash-only lesson from Phase 1. |
| 3 | `TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL` | 30 | 8 | 6 | Generic | Same-block supply and decimals are independently checkable for token listing. The request contains a token identifier and the response is numeric, leaving little judgment work without source data. |
| 4 | `WEATHER_FORECAST_GENERAL` | 28 | 4 | 4 | Generic | Archived forecasts and observations can support operational planning. Separate accuracy, time window and forecast freshness. A credible study needs archived vintages and a strong persistence or forecast-source baseline. |
| 5 | `MACRO_ECONOMIC_INDICATOR_GENERAL` | 30 | 2 | 6 | Generic | Public World Bank and release-vintage series support economic due diligence. A single published number is checked best by series, date and exact value. |
| 6 | `SENSOR_TELEMETRY_VERIFY_GENERAL` | 24 | 1 | 3 | Generic | Public USGS time series can support streamflow and equipment alert workflows. A reading and its timestamp need a bound observation. |
| 7 | `ONCHAIN_METRIC_VERIFY_GENERAL` | 46 | 0 | 6 | Generic | Exact block-pinned balance and nonce labels are available for treasury audits. It overlaps wallet checks and offers little extra learned coverage for a numeric response. |
| 8 | `WEATHER_FORECAST_VERIFY_GENERAL` | 28 | 2 | 7 | Adapter #120 | NOAA station-date labels are available for operational audit. A challenger needs a comparable benchmark against the serving adapter. |

Temperature is deterministic. Its evidence checker remains H2 material.

Invoice Reconciliation is the first Phase 2 feasibility candidate. Begin with extractable ledger records and exact-cent arithmetic, then test whether a learned model improves the evaluation of explanations across held-out issuers and report layouts. Cook County exposes invoice and check links but labels its amount as the total check, including checks paying several invoices. The Lynden and Manassas public registers expose invoice and check amount columns, with Manassas also showing discounts. Verify aggregation semantics before using these rows as labels. Independent sources and error types, a comparable deterministic baseline and evidence-ablation tests matter more than a larger number of registrations. [Invoice intent](https://devnode.telegraphprotocol.com/engine/v1/intents/INVOICE_LEDGER_RECONCILE_GENERAL) · [Cook County](https://datacatalog.cookcountyil.gov/Finance-Operations/Cook-County-Check-Register/4h27-5s9x) · [Lynden register](https://mccmeetingspublic.blob.core.usgovcloudapi.net/lynden-meet-925f01affd8544b4a5b5365a76d6846a/ITEM-Attachment-001-3289efc62a72461e9a08e8ff7aafd1e8.pdf) · [Manassas register](https://d3n9y02raazwpg.cloudfront.net/manassascity/fd103c82-75d0-11ef-9b71-005056a89546-79cc938a-93ab-438f-aff8-7968e3a6790d-1751374465.pdf)

### Invoice training decision

The initial audit found supporting examples for routine matches and split postings, with insufficient independently adjudicated exceptions for a frozen multi-issuer holdout. Among 589 sampled Louisville check groups, 554 matched their distribution totals and 35 had an unresolved arithmetic residual or varying check total. Those 35 need source interpretation before assigning a discrepancy cause. Across 448 parsed Lynden account rows no invoice and payment totals differed. Across 37 Manassas check totals 17 included multiple allocations, and no sampled check had a nonzero discount. A Pennsylvania audit documented one duplicate followed by a credit. [Louisville expenditure records](https://catalog.data.gov/dataset/louisville-metro-ky-expenditures-data-for-fiscal-year-2011) · [Marysville audit](https://www.paauditor.gov/wp-content/uploads/ctyMarysvilleBoroPerry030626.pdf) · [Local source audit](../reports/judgment-phase-plan-2026-11-24/invoice-source-feasibility/source-audit.json)

Hold GPU training until examples establish how candidate answers explain duplicate, credit, partial and ambiguous cases. A baseline should join invoice and check identifiers, sum signed allocations in cents, apply documented adjustments and abstain when linkage or an amount is unresolved. A learned evaluator would need to improve the grading of disputed explanations with the numeric fields held equal. Determine whether ranking prompts expose both records or only their references. For Wallet Balance, the live request supplies address, chain and token. An exact balance requires a source observation at a known block, which the canonical request does not supply. That makes another evidence-free balance pilot a weak use of the GPU. [Wallet Balance contract](https://devnode.telegraphprotocol.com/engine/v1/intents/WALLET_BALANCE_CHECK_GENERAL)

### Follow-up on text judgment families

Eight fixed 100-row public feed windows contained 757 successful user-tagged records. They included ten Question Answering requests, one Translation request, one Sentiment request and zero Text Classification requests. This is a bounded sample of testnet traffic. The live pools and routing below were refreshed independently. [Feed method](https://anjoman.ai/docs/using/daemon-signals) · [Local counts](../reports/judgment-phase-plan-2026-11-24/text-intent-demand-2026-11-24.json)

| Concrete intent | Miners | Eligible contributors | Eligible rows | Serving evaluator |
|---|---:|---:|---:|---|
| `QUESTION_ANSWERING_GENERAL` | 17 | 6 | 570 | Generic #900005 |
| `SENTIMENT_ANALYSIS_GENERAL` | 23 | 5 | 440 | Four-class #216 |
| `LANGUAGE_TRANSLATION_GENERAL` | 23 | 3 | 338 | Generic #900005 |
| `TEXT_CLASSIFICATION_GENERAL` | 22 | 2 | 224 | Generic #900005 |

Translation can be judged against the source text and target language supplied in its request. The prior English-to-German MQM pilot scored 54/94 on an untouched year. The broad parent needs credible multilingual coverage before another run. WMT publishes human ratings for multiple language pairs, so a new pilot would first freeze year-disjoint, direction-specific tasks and compare with the generic scorer on the same pairs, including source ablations and realistic wrong-language, omission and number errors. The current request sample gives this less priority than recovering Question Answering. Text Classification falls below the three-contributor pool minimum. [Translation contract](https://devnode.telegraphprotocol.com/engine/v1/intents/LANGUAGE_TRANSLATION_GENERAL) · [WMT annotated datasets](https://www2.statmt.org/wmt26/mteval-subtask1.html#training-and-development-data) · [Current QA results](QA_GROUNDING_ADAPTER.md)

### Multilingual Translation pilot, 26–29 November 2026 IST

The judgment prefix is `LANGUAGE_TRANSLATION`. The 29 November check counted 24 listed miners and three eligible contributors across 338 active rows. The live request supplies source text and the target language. The benchmark compares two machine outputs for one source where professional annotators identified a major fidelity error in the worse output. The freeze keeps publications by year and exact normalized sources and answers apart. It controls answer length within each language direction. [Live contract](https://devnode.telegraphprotocol.com/engine/v1/intents/LANGUAGE_TRANSLATION_GENERAL) · [Eval pool](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=LANGUAGE_TRANSLATION_GENERAL) · [Pinned WMT annotations](https://github.com/google/wmt-mqm-human-evaluation/tree/29acd6999aaea3586378c9dcb58d8cc4820cede3)

Training has 973 human-rated pairs in English to German, Chinese to English and English to Russian. Validation has 180 pairs from WMT21. The independent holdout has 100 pairs per direction from WMT23 Chinese to English and WMT24 English to German and English to Spanish. The source-reversal variant adds 192 training pairs whose two translations exchange preference when the source changes. Both runs use the same frozen validation and holdout bytes. The pinned ModernBERT trainer scored 148/300 on the human holdout with human labels alone and 145/300 with the added reversals. Both miss the 70% accuracy floor. [Human-only result](../reports/judgment-translation-2026-11-26/LANGUAGE_TRANSLATION/pilot/result.json) · [Source-reversal result](../reports/judgment-translation-2026-11-26/source-binding/LANGUAGE_TRANSLATION/pilot/result.json)

The 28 November toolkit update retired ModernBERT packages and introduced MiniCheck `lora-v2`. On 29 November, Translation and Sentiment both routed to #900112. These ModernBERT checkpoints are useful for comparing training objectives locally. MiniCheck is required for a new release. Text Classification now has three eligible contributors and 230 rows. Its earlier citation-role model's lexical deficit still matters for the next build decision. [Current Foundation](https://anjoman.ai/docs/scoring/current-models) · [Live generic](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/900112) · [Prior classification results](JUDGMENT_ADAPTERS.md#held-out-evidence)

| ModernBERT FP32 comparison | Historical generic #900005 | Human-only checkpoint | Source-reversal checkpoint |
|---|---:|---:|---:|
| WMT holdout | 149/300 | 152/300 | 148/300 |
| WMT source removed | 156/300 | 145/300 | 147/300 |
| Length-matched source rotation | 104/213 → 97/213 | 110/213 → 108/213 | 108/213 → 108/213 |
| Structured request and replies within the token cap | 116/232 | 122/232 | 116/232 |
| Wrong-source translation swaps | 68/120 | 46/120 | 58/120 |
| Exact number substitutions | 45/52 | 3/52 | 27/52 |

Adding source-reversal pairs improved both control scores relative to human-only training. The historical generic package led both controls. Literal number checking won all 52 constructed substitutions. On the authentic holdout it made six decisions with one win and 294 ties, so its reach is confined to tightly scoped consistency checks. The source-reversal model kept the same number of original human preferences correct after replacing the underlying source text with an unrelated same-length source. Both checkpoints remain local. [Full comparison](../reports/judgment-translation-2026-11-26/modernbert-comparison.json)
