# ReferenceForge learned judgment adapters

## MiniCheck migration, 29 November 2026 IST

Telegraph now serves MiniCheck-DeBERTa-v3-Large with `lora-v2` adapters. Registration #216 was superseded with `foundation_updated` on 28 November IST after its winning ModernBERT round. `SENTIMENT_ANALYSIS_GENERAL` and `LANGUAGE_TRANSLATION_GENERAL` now fall back to generic #900112. The URLs and verification receipts below identify the original ModernBERT bytes. Their original benchmarks describe historical behavior. [Supported scoring model](https://anjoman.ai/docs/scoring/current-models) · [#216 registry](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/216) · [Live generic package](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/900112)

Retokenize frozen corpora with `evaluator-v2/prepare-minicheck-corpus.py` and train with `evaluator-v2/train-minicheck-judgment.ps1`. The launcher verifies the kit revision, upstream model weights, tokenizer and every split before invoking the official trainer from an offline cache. The first MiniCheck sentiment corpus has 720 sampled training pairs, 338 validation pairs and all 548 previously frozen holdout pairs. The translation corpus has 640 sampled training pairs, 180 validation pairs and all 300 held-out pairs. Every input fits the 192-token cap in both corpora. Both passed the current kit's dataset checks. A current release needs a new held-out quality comparison, package parser evidence and the MiniCheck executor. [Official training workflow](https://anjoman.ai/docs/scoring/train-a-scoring-adapter)

## ModernBERT experiments and hosting history

The [science QA adapter](QA_GROUNDING_ADAPTER.md) and [four-class sentiment adapter](SENTIMENT_QUALITY_2026-11-23.md) passed package parsing and local native scoring. QA ordered 57/60 pairs on its fixed native holdout prefix. Sentiment ordered 12/15 on its predeclared four-class slice.

## Public adapter URLs

Rechecked 24 November 2026 IST. For each adapter, the public file matched the local file byte for byte and the 30-input public POST matched the reference executor bit for bit. Keep the laptop awake with both the relay and local service running while Telegraph validates a registration.

| Registration prefix | Hosted file | Runnable URL | Verification receipt (local) |
|---|---|---|---|
| `QUESTION_ANSWERING` | [Download safetensors](https://endpoint-thinning-flatbed.ngrok-free.dev/QUESTION_ANSWERING/9a93e5e0a36077f5d6c06cf22472eb17f5d340dba8cb727a0cf31d1c2ad2f288/adapter.safetensors) | [Scoring POST](https://endpoint-thinning-flatbed.ngrok-free.dev/QUESTION_ANSWERING/9a93e5e0a36077f5d6c06cf22472eb17f5d340dba8cb727a0cf31d1c2ad2f288/runnable) | [Science QA recheck](../reports/judgment-host-live/QUESTION_ANSWERING-phase1-recheck.json) |
| `SENTIMENT_ANALYSIS` | [Download safetensors](https://endpoint-thinning-flatbed.ngrok-free.dev/SENTIMENT_ANALYSIS/263b0fcd40190742cbd488ed836d1c5e8172b38f33c87f9cccf903cb7d40fc08/adapter.safetensors) | [Scoring POST](https://endpoint-thinning-flatbed.ngrok-free.dev/SENTIMENT_ANALYSIS/263b0fcd40190742cbd488ed836d1c5e8172b38f33c87f9cccf903cb7d40fc08/runnable) | [Four-class sentiment recheck](../reports/judgment-host-live/SENTIMENT_ANALYSIS-phase1-recheck.json) |

Telegraph rejected Science QA registration **215** on 24 November. Its public runnable ordered 4 of 15 pairs correctly, below the 70% floor. The validator stopped before the package download. The intent continues to use the generic scorer. [Science QA registration](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/215)

Telegraph promoted four-class sentiment registration **216** to active and canonical on 24 November. It ordered 30 of 30 pairs correctly in its competition round. Incumbent **207** ordered 25 of 30 on the same sample. `SENTIMENT_ANALYSIS_GENERAL` now routes through **216**. [Four-class sentiment registration](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/216) · [Live routing](https://devnode.telegraphprotocol.com/api/wasm?intent=SENTIMENT_ANALYSIS&resolve=SENTIMENT_ANALYSIS_GENERAL)

Both URLs briefly returned 502 after the local origin exited. Restarting the listener behind the existing ngrok tunnel restored the original routes and exact package bytes.

At 15:15 IST on 24 November, both downloads again returned HTTP 200 and matched the previously verified SHA-256 digests. Both public scorers returned HTTP 200 and matched the local executor on a two-input smoke request with the expected identity fields. The registry still showed #215 rejected and #216 active. [Latest scoring smoke check](../reports/judgment-host-live/training-recheck-2026-11-24T09-45-50.778Z.json)

`QUESTION_ANSWERING_GENERAL` uses the generic scorer. Its active child pool has 570 rows and six eligible contributors. [QA registry](https://devnode.telegraphprotocol.com/api/wasm?intent=QUESTION_ANSWERING&resolve=QUESTION_ANSWERING_GENERAL) · [QA child pool](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=QUESTION_ANSWERING_GENERAL)

The 12/15 four-class native holdout and Telegraph's 30-pair competition round used separate samples. Prior Phase 1 checks observed 440 rows and five eligible contributors in the active sentiment child pool. The node reported a minimum of three contributors for both child pools. [Sentiment child pool](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=SENTIMENT_ANALYSIS_GENERAL) · [Earlier pool recheck](../reports/judgment-host-live/registry-phase1-recheck.json)

20 November 2026 IST. These experiments train reward models on Telegraph's ModernBERT foundation with rank-8 LoRA and a learned reward head. Each model reads a task and a candidate answer and ranks alternatives by a learned score. The official export is a `lora-v1` safetensors delta for the judgment class. [Telegraph adapter guide](https://anjoman.ai/docs/scoring/build-a-scoring-module)

## Held-out evidence

| Adapter | Tested scope | Frozen holdout | Length baseline | Lexical baseline |
|---|---|---:|---:|---:|
| `SENTIMENT_ANALYSIS` | Positive or negative English review sentiment. Trained on Amazon and Yelp, held out IMDb. | **155/160 (96.9%)** | 80/160 (50.0%) | 110/160 (68.8%) |
| `TEXT_CLASSIFICATION` | Citation role among Background, Method and Result. Train, validation and test groups are disjoint by citing paper. | **143/180 (79.4%)** | 90/180 (50.0%) | 155/180 (86.1%) |

With the same generic rationale in both answers, the saved sentiment checkpoint scored **150/160 (93.8%)** and the saved citation-role checkpoint scored **132/180 (73.3%)**. The prompts and labels were unchanged. This control measures whether the learned ordering survives removal of the quotations from the answers.

The two trained runs passed the local 70% pairwise ordering gate and the length margin. The lexical baseline uses the same frozen holdout and learns word frequencies from training only. Sentiment shows the stronger result. Citation-role classification remains a narrower candidate because it trails the lexical baseline. The benchmark covers the stated tasks and labels. Broader miner traffic and validator holdouts remain unverified.

The earlier question-answering run scored 53/110 (48.2%). The translation retry passed the data gate with 512 training pairs and 94 held-out pairs, then scored 54/94 (57.4%). Both attempts remain in the local reports without a release export.

Source annotations come from Kotzias et al. for review sentiment and Cohan et al. for citation role. Each preference pair uses the published correct label and a constructed incorrect label. Candidate rationales use the same quotation on both sides. The models additionally face a control with identical generic rationales to measure their reliance on the prompt. [UCI Sentiment Labelled Sentences](https://archive.ics.uci.edu/dataset/331/sentiment+labelled+sentences) · [AllenAI SciCite](https://github.com/allenai/scicite)

## Reproduce locally

The preparation script verifies the upstream files and canonical tokenizer hashes before freezing the train, validation and holdout splits. The PowerShell trainer checks those hashes again before running the official kit, pinned at `1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd`. The release tool checks the saved gate report and verifies the pinned foundation files before exporting.

- [Freeze corpora](../evaluator-v2/prepare-judgment-pairs.py)
- [Train on the frozen data](../evaluator-v2/train-judgment-adapter.ps1)
- [Compute the lexical baseline](../evaluator-v2/judgment-lexical-baseline.py)
- [Run the rationale control](../evaluator-v2/check-judgment-grounding.py)
- [Export and check the reference runtime](../evaluator-v2/qualify-judgment-adapter.py)

The pinned upstream trainer saved the checkpoints and their PASS reports before raising a NameError in its final next-command print. The export checks the saved result, exact input and tokenizer hashes, and model packaging independently.

| Export | SHA-256 |
|---|---|
| [Sentiment safetensors](../reports/judgment-adapters-2026-11-20/corpora-uci-v1/SENTIMENT_ANALYSIS/pilot/SENTIMENT_ANALYSIS.safetensors) | `8d0bd416e77c2cb59e20f99cfb441b34eb1cdc08050f28fee18535c6552cd268` |
| [Citation-role safetensors](../reports/judgment-adapters-2026-11-20/corpora-scicite-v1/TEXT_CLASSIFICATION/pilot/TEXT_CLASSIFICATION.safetensors) | `318f3af62dd6086095ca683a1826737fece2df41cd77ac0722b9da3a0516d5e7` |

Each export is 6,776,908 bytes and contains 178 FP32 tensors with the pinned foundation and tokenizer identities. The models have a 112-token input cap. Keep corpus files and raw benchmark answers in the ignored reports directory.

The table records the SHA-256 of the exact files scored by the reference executor. The pinned exporter serializes the package twice and can print a different hash when safetensors metadata changes order. Repacking both exports reproduced every tensor byte and every metadata value.

## Reference-executor evidence

The sentiment package ordered **15/15** pairs correctly when the first 15 frozen IMDb pairs were sent as one 30-item POST. The lexical baseline ordered 7/15 correctly on the same slice. The first request took **71.36 seconds** and the repeat took **67.62 seconds** on this PC. Every score bit and the foundation, tokenizer, package and input-root echoes matched on the repeat. [Sentiment batch receipt](../reports/judgment-adapters-2026-11-20/corpora-uci-v1/SENTIMENT_ANALYSIS/pilot/admission-unpadded-30-result.json)

Citation role ordered **45/60 (75.0%)** correctly on the first 60 frozen pairs, with the first request repeating bit for bit. The lexical baseline ordered **50/60 (83.3%)** correctly on the same slice. Keep the citation adapter in local review. [Citation-role batch receipt](../reports/judgment-adapters-2026-11-20/corpora-scicite-v1/TEXT_CLASSIFICATION/pilot/native-unpadded-prefix-60-result.json)

Both receipts use unpadded token sequences. Earlier batches inherited the tokenizer's dynamic padding, which the reference executor treated as attended input. The unpadded receipts replace those earlier benchmark readings.

Both packages passed the pinned Go `ParseLoRAAdapter` check with the canonical foundation and an independently verified judgment intent class. This succeeded through the package parser despite the older catalog bundled with the CLI. [Sentiment parser receipt](../reports/judgment-adapters-2026-11-20/corpora-uci-v1/SENTIMENT_ANALYSIS/pilot/official-package-parser.json) · [Citation-role parser receipt](../reports/judgment-adapters-2026-11-20/corpora-scicite-v1/TEXT_CLASSIFICATION/pilot/official-package-parser.json)

## Reproduce the 20 November sentiment package

The [Linux bundle](../reports/judgment-adapters-2026-11-20/referenceforge-sentiment-linux-amd64.tar.gz) contains the official executor, the sentiment delta and a launcher that checks the model and engine hashes. It has SHA-256 `877968d8443a6bd1775585f89f707602b753add9a737eb97ca0ac7b8a17d86ed`. Extract it and run `./run.sh /path/to/foundation` using the Telegraph foundation release. The extracted bundle reproduced both Windows score bit patterns and all identity echoes on one held-out pair under Ubuntu. [Foundation release](https://github.com/telegraphprotocol/telegraph-foundation/releases/tag/modernbert-base-lora16-v1) · [Linux test receipt](../reports/judgment-adapters-2026-11-20/sentiment-linux-smoke.json)

To start the executor directly on Linux, run from the directory containing the binary, package and `foundation/` files:

```sh
export FOUNDATION_MODEL_PATH="$PWD/foundation/foundation_lora_fp32.onnx"
export FOUNDATION_MODEL_HASH=0a49b325304bb4cf292e683929689d0457966be264f60bfc94d0072b614bf8e6
export FOUNDATION_ENGINE_WASM_PATH="$PWD/foundation/foundation_engine.wasm"
export FOUNDATION_ENGINE_WASM_HASH=77643d6e1176ab8744801cef93ccb844d0136ed32b8daa865d541f37d13292de
./adapterexec-linux-amd64 --package SENTIMENT_ANALYSIS.safetensors --listen 127.0.0.1:8080
```

Behind an approved public HTTPS host, expose the executor's batch POST and the unchanged safetensors download at separate addresses. Check the public download's Keccak-256 `c6e8235afebeed4315c8f264a6946aefaa960b3dd7ffeb0cc7e0cfcf301bcd37` and verify an external batch against the same local runtime before using either address. Set proxy limits for the validator's 30-item request. [Telegraph runnable requirements](https://anjoman.ai/docs/scoring/build-a-scoring-module#the-runnable-endpoint)

## Public readiness

### Verify a hosted release

The registration fields refer to the same trained adapter. `wasmUrl` is a direct public HTTPS download of the original safetensors file. `wasmRunnableUrl` is the public HTTPS POST endpoint running that exact package on the canonical foundation and engine.

Start the local reference executor with the same package. From the repository root run:

```text
node tools/verify-judgment-host.mjs PACKAGE PACKAGE_HTTPS_URL RUNNABLE_HTTPS_URL http://127.0.0.1:8080/
```

The verifier checks exact public download bytes, sends a synthetic 30-input validator batch to both executors, validates the identity echoes, and compares all score bits. Keep the JSON receipt. The synthetic batch verifies transport and bit parity. Use the frozen holdout to assess scoring quality.

The local proxy was exercised with the official executor and the improved binary sentiment package. All 30 score bit patterns matched. The reference batch took 59.42 seconds and the proxied batch took 61.11 seconds. This receipt used loopback for both requests. [Local proxy receipt](../reports/judgment-recovery-2026-11-23/local-native-proxy-v2.json)

The node refused the ten November 23 registrations made with the H2 demo links. For new registrations, current Telegraph rules limit learned adapters to judgment and hybrid intents. Deterministic intents use the node's built-in checker. [Adapter guide](https://anjoman.ai/docs/scoring/build-a-scoring-module)

The 21 November readback recorded two eligible contributors for `TEXT_CLASSIFICATION_GENERAL`, below the node's reported minimum of three at that check. The published pool guide lists five. The installed `adapterbuild lora` CLI used an older bundled catalog and rejected the sentiment and text classification prefixes before package validation. Local reference-executor checks exercise the package loader and scoring engine directly. [21 November readback](../reports/judgment-adapters-2026-11-20/intent-readback-2026-11-21.json) · [Published pool rules](https://anjoman.ai/docs/scoring/contribute-evaluation-data)

Telegraph recommends at least 5 GB of RAM for the executor. The active release uses the Windows laptop and the verified account's free HTTPS tunnel. Cloudflare's regular Worker supports 128 MB. Its 6 GiB container tier requires Workers Paid. [Telegraph runnable requirements](https://anjoman.ai/docs/scoring/build-a-scoring-module#the-runnable-endpoint) · [Cloudflare Worker limits](https://developers.cloudflare.com/workers/platform/limits/) · [Cloudflare Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/)

### Use a free HTTPS tunnel

Run one qualified adapter at a time on the laptop or Linux VM. Run `adapterexec` on the same host at `127.0.0.1:8080`, then start the restricted HTTP service from the repository root with Node.js 24 and the installed project dependencies:

```text
node tools/serve-judgment-host.mjs PACKAGE 8080 8788
```

On Windows, the checked launcher starts and cleans up both local processes from one terminal:

```powershell
./tools/start-judgment-host.ps1 -Package PACKAGE -FoundationDirectory FOUNDATION_DIR -Executor ADAPTEREXEC_EXE
```

The launcher served the exact current QA model bytes and scored a two-input POST with all identity echoes on loopback. [Windows launcher receipt](../reports/judgment-recovery-2026-11-23/qa-windows-launcher-smoke.json)

The service prints the two exact paths on startup. Both paths include the Intent and adapter Keccak-256 so a newer model cannot replace a previously registered artifact at the same URL. The service binds to loopback, serves only the adapter file and its batch POST, and allows one scoring request at a time.

To serve the Science QA and four-class sentiment packages on one domain from a laptop, use the paired launcher:

```text
node tools/serve-judgment-pair.mjs ADAPTEREXEC_EXE FOUNDATION_DIR SCIENCE_QA_PACKAGE SENTIMENT_PACKAGE
```

The paired listener keeps both download paths available on port 8788. On a scoring request it starts the requested model on the private loopback port 18787, replacing its own previous executor when needed. It serves one scoring batch at a time to keep memory use bounded.

Use the assigned development domain of a verified free ngrok account for the loopback port:

```text
ngrok http --config ACCOUNT_CONFIG_PATH --inspect=false 127.0.0.1:8788
```

Use only the config tied to the verified owner account. Tailscale Funnel is another option if enabled for that account. Keep the host and tunnel online until Telegraph completes validation. Run the hosted release verifier against both resulting HTTPS URLs before entering anything in Telegraph. This also catches tunnel warning pages, timeouts or altered downloads. [ngrok free domain](https://ngrok.com/docs/pricing-limits/free-plan-limits) · [ngrok HTTP endpoints and timeouts](https://ngrok.com/docs/gateway/endpoints/http) · [Tailscale Funnel requirements](https://tailscale.com/docs/features/tailscale-funnel)
