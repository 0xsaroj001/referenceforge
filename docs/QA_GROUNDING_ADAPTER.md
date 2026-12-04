# Grounded question answering evaluator

`QUESTION_ANSWERING` is a judgment prefix on Ethereum Sepolia. On 23 November 2026 IST the public node listed `QUESTION_ANSWERING_GENERAL` as a canonical child with 17 miners, a generic fallback scorer, and no mandatory request or response schema. The evaluation pool reported 570 rows with six eligible contributors and a minimum of three. The official generic documentation lists five. [Intent contract](https://devnode.telegraphprotocol.com/engine/v1/intents/QUESTION_ANSWERING_GENERAL) · [Pool status](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=QUESTION_ANSWERING_GENERAL) · [Sepolia Diamond](https://anjoman.ai/docs/protocol/addresses-and-params)

## What the evaluator measures

Given a passage and a question, rank a supported answer above an unjustified abstention. If the passage mentions a tempting answer but does not support it, rank a correct abstention above that answer. This benchmark covers short passage-based questions. Open-domain answer correctness, long-context use, and hidden Telegraph evaluation remain outside this benchmark.

The corpus uses Stanford SQuAD 2.0 original training and development releases. The same paragraph and candidate answer are used for two different questions. One has the candidate as an annotated correct span. The other has it as a distractor written by an annotator for an unanswerable question. The two candidate responses are identical across those questions, with the preference reversed. This controls for candidate style, span content, and length. Whole passages fit the 160-token limit after rendering. [SQuAD 2.0](https://rajpurkar.github.io/SQuAD-explorer/index.html)

| Split | Preferences | Distinct articles |
|---|---:|---:|
| Training | 1,024 | 157 |
| Validation | 144 | 27 |
| Holdout | 200 | 27 |

The entire holdout comes from official development articles. Training and validation articles are partitioned from the official training set. A question or normalized answer span cannot cross splits. The upstream gate passed with 100% unique negative responses, zero negative reuse in its internal split probe, a 50% length baseline, and 51% answer-only bag-of-words accuracy.

An IDF-weighted question-overlap baseline selected on validation orders 106 of 200 holdout preferences correctly. A training-only bag-of-words classifier that sees only the question orders 100 of 200 correctly. [Frozen corpus manifest](../reports/judgment-qa-2026-11-23/QUESTION_ANSWERING/manifest.json) · [Baseline report](../reports/judgment-qa-2026-11-23/lexical-baseline.json)

## Local reproduction

Download the original `train-v2.0.json` and `dev-v2.0.json` to a local sources directory. Preserve SQuAD's CC BY-SA 4.0 attribution on any corpus reuse. Run `prepare-qa-grounding-pairs.py` with the canonical Foundation tokenizer, an unused output directory named `QUESTION_ANSWERING`, and the sources directory. It checks all input hashes. Run `check-qa-grounding-baseline.py` on that directory and use `train-judgment-adapter.ps1` with the pinned Telegraph kit and Foundation-matched base model.

The native runtime checks use a fixed 60-case prefix of the frozen 200-case holdout. Qualification requires at least 70% on both the training runtime's full holdout and the reference executor's fixed slice. The first native HTTP request contains 15 pairs in a single batch. A repeat must return exactly the same score bits and score identity echoes. Local checks cannot establish hidden-pool acceptance.

## SQuAD training outcome

The original 1,024-pair run scored 66/144 on validation after its first epoch. The later 1,536-pair run added 512 easier, balanced examples that reuse the same question with an unrelated training-only passage. Its validation score was 69/144 with the same frozen questions. Both runs stopped before the holdout and produced no release export. [Original run log](../reports/judgment-qa-2026-11-23/training.log) · [Mixed run log](../reports/judgment-qa-2026-11-23/mixed/training.log)

## Science QA with retrieval distractors

The alternate corpus uses the original AI2 QASC science question source and its authored alternatives. Every prompt contains the two source facts and a third, unrelated science fact containing the distractor. The fact order is randomized. Candidate answers omit option letters. Each side has the same quoted evidence sentence and a similarly sized candidate answer, so the label depends on whether the cited facts support the answer. The split boundary excludes exact fact, question, and candidate-response reuse. [AI2 QASC data and license](https://github.com/allenai/qasc) · [Pinned release](https://huggingface.co/datasets/allenai/qasc/tree/a34ba204eb9a33b919c10cc08f4f1c8dae5ec070)

The corpus has 880 training, 120 validation, and 110 held-out pairs. The upstream data gate passed with 100% unique negatives, zero negative reuse, a 54.6% length baseline, and a 58.6% answer-only surface probe. The lexical baseline selects the two facts with highest question similarity using the validation split, then scores candidate answers against those facts. It gets 59.1% on the frozen holdout with ties counted as half credit. [Corpus and exact hashes](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/manifest.json) · [Lexical baseline](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/lexical-baseline.json)

The fourth epoch checkpoint was selected by validation loss after scoring 118/120 on validation. It won **110/110** pairs on the frozen holdout. The stronger quoted-rationale overlap baseline got **71.8%** with ties counted as half credit. Removing both the facts and the quoted rationale reduced the model's result to **59/110**. Removing the question as well reduced it to **49/110**. These checks cover short science questions with retrieval distractors, which leaves general question answering and unsupported-answer abstention outside the measured scope. [Held-out result](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/pilot/result.json) · [Rationale baseline](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/rationale-overlap-baseline.json) · [Evidence-removal control](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/grounding-control.json)

The official exporter produced a rank-8 judgment package. SHA-256 of the exact saved bytes is `9ec0130bf43010b8631269fce4ab0a2ddc2acaa78735c17fe8069a4c66ae8cfd`. [Science QA package](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/pilot/QUESTION_ANSWERING.safetensors)

The canonical executor correctly ordered **57/60** pairs on the fixed holdout prefix. The first 30-input POST took 74.20 seconds. Its repeat took 69.88 seconds, with matching score bits and all identity echoes. The native package parser validated 178 tensors. The registration Keccak-256 is `9a93e5e0a36077f5d6c06cf22472eb17f5d340dba8cb727a0cf31d1c2ad2f288`. [Reference executor receipt](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/pilot/release-native-prefix-60-result.json) · [Package parser receipt](../reports/judgment-qa-2026-11-23/qasc-distractors/QUESTION_ANSWERING/pilot/official-package-parser.json)

## General QA recovery after registration 215

On 24 November 2026 IST, Telegraph rejected the science package after its runnable endpoint ordered 4/15 public preferences correctly. The validator reached the scorer and stopped before package download. The concrete intent continues to use generic adapter #900005. Its live contract has no mandatory request schema. The local science result measured short questions with supplied evidence, so it gave limited evidence for a general QA release. [Registration 215](https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/215) · [Current route](https://devnode.telegraphprotocol.com/api/wasm?intent=QUESTION_ANSWERING&resolve=QUESTION_ANSWERING_GENERAL)

The recovery corpus has 664 training pairs and 142 validation pairs from CommonsenseQA, ARC Challenge, short human-rated HelpSteer2 responses and a limited grounded QASC training slice. The first pilot corpus preparation could only retain 42 HelpSteer2 pairs across splits within the 160-token cap, so it was expanded before training. The untouched transfer set contains 120 TruthfulQA pairs and 77 standalone MMLU authored-choice pairs. The model sees the question and each candidate answer. CommonsenseQA validation concepts were excluded from its training slice. The preparation checks source hashes, removes exact and close prompt duplicates and balances response lengths. A second audit verified that all rendered inputs fit, no question group crosses splits and the initial transfer pair set stayed the same. These tests cover short English QA on the sampled topics and answer formats. [Preparation script](../evaluator-v2/prepare-general-qa-preferences.py) · [Frozen manifest](../reports/judgment-qa-recovery-2026-11-24/expanded/QUESTION_ANSWERING/manifest.json) · [CommonsenseQA](https://huggingface.co/datasets/tau/commonsense_qa) · [ARC Challenge](https://huggingface.co/datasets/allenai/ai2_arc) · [HelpSteer2](https://huggingface.co/datasets/nvidia/HelpSteer2) · [TruthfulQA](https://github.com/sylinrl/TruthfulQA) · [MMLU](https://huggingface.co/datasets/cais/mmlu)

The comparison uses the exact serving generic package, the exact rejected science package and the validation-selected recovery checkpoint. The same FP32 Foundation graph scores all three over the untouched transfer set, an answer-only control and the previous QASC holdout. A release needs to clear Telegraph's 70% floor on the local transfer set and improve on the serving scorer. Native package and public endpoint tests follow a passing quality result. [Comparison script](../evaluator-v2/check-qa-recovery.py)

The trainer stopped after three epochs. Validation accuracy was 76/142, 80/142 and 84/142. The first checkpoint had the lowest validation loss and the official trainer gate scored it 114/197 on the transfer holdout. The shared FP32 scoring path measured 113/197. The modest improvements over the prior scorers had paired bootstrap intervals that included zero. Removing the question improved the candidate to 116/197, and the original science benchmark fell to 75/110. The checkpoint stayed local. [Official training result](../reports/judgment-qa-recovery-2026-11-24/expanded/QUESTION_ANSWERING/pilot/result.json) · [Shared comparison](../reports/judgment-qa-recovery-2026-11-24/expanded/QUESTION_ANSWERING/pilot/transfer-comparison.json)

| FP32 comparison | Generic #900005 | Science QA #215 | Recovery checkpoint |
|---|---:|---:|---:|
| Both transfer sources | 97/197 | 106/197 | 113/197 |
| TruthfulQA | 58/120 | 64/120 | 71/120 |
| MMLU | 39/77 | 42/77 | 42/77 |
| Transfer answers without their questions | 92/197 | 96/197 | 116/197 |
| Original science holdout | 59/110 | 109/110 | 75/110 |

### Exact answer-role reversal follow-up

The follow-up used 208 authored CommonsenseQA training groups and 60 validation groups. Each group contains two questions whose published keys reverse the preference for identical answer strings. An answer-only scorer can win at most one question in each group. The transfer holdout uses 160 new prompts from TruthfulQA and different MMLU subjects. It has no exact question overlap with the earlier transfer test. All 416 training pairs passed the official data gate. [Preparation](../evaluator-v2/prepare-qa-twin-preferences.py) · [Frozen manifest](../reports/judgment-qa-recovery-2026-11-24/twins/QUESTION_ANSWERING/manifest.json) · [Reversal audit](../reports/judgment-qa-recovery-2026-11-24/twins/QUESTION_ANSWERING/freeze-audit.json)

Validation accuracy over the four epochs was 65/120, 91/120, 95/120 and 92/120. The second checkpoint had the lowest validation loss. The official trainer scored it 72/160 on the transfer holdout. In the independent FP32 comparison it solved both questions in 33/60 matched validation groups, up from 14/60 for the old science scorer. The gain did not transfer to new authored questions. [Official training result](../reports/judgment-qa-recovery-2026-11-24/twins/QUESTION_ANSWERING/pilot/result.json) · [Shared comparison](../reports/judgment-qa-recovery-2026-11-24/twins/QUESTION_ANSWERING/pilot/transfer-comparison.json)

| FP32 comparison | Generic #900005 | Science QA #215 | Reversal checkpoint |
|---|---:|---:|---:|
| Fresh transfer holdout | 69/160 | 89/160 | 76/160 |
| Transfer answers without their questions | 79/160 | 79/160 | 75/160 |
| Both questions correct per matched validation group | 10/60 | 14/60 | 33/60 |
| Original science holdout | 59/110 | 109/110 | 97/110 |

Both recovery checkpoints remain local. Neither reached the 70% transfer gate. Another run on similar short authored choices has weak release value given the gap between matched validation and unseen QA. Evidence for a future attempt should come from independently rated open answers across several topics and formats.

### Human-rated open-answer follow-up

This experiment uses human-rated, single-turn English answers. Training has 225 HelpSteer3 pairs selected for agreement and correctness, relevance or completeness reasoning, plus 145 HelpSteer2 pairs whose human correctness ratings support the preference. Validation has 72 distinct questions. The transfer holdout has 130 WebGPT comparisons and 100 Anthropic helpfulness comparisons, with no questions shared with development. Training uses both complete responses and a 320-token cap. The data audit found 103 held-out pairs that fit the older science package's 144-token cap. The labels measure human answer preferences. They do not independently verify every factual claim in the responses. [Preparation](../evaluator-v2/prepare-open-qa-preferences.py) · [Frozen manifest](../reports/judgment-qa-recovery-2026-11-24/human-open/QUESTION_ANSWERING/manifest.json) · [HelpSteer3](https://huggingface.co/datasets/nvidia/HelpSteer3) · [HelpSteer2](https://huggingface.co/datasets/nvidia/HelpSteer2) · [WebGPT Comparisons](https://huggingface.co/datasets/openai/webgpt_comparisons) · [Anthropic helpfulness comparisons](https://huggingface.co/datasets/Anthropic/hh-rlhf)

The primary comparison uses each model's deployed input cap. The shared-window comparison scores the same 103 complete pairs with all three scorers. A separate control rotates questions among examples within a source and equal question token length, measuring the effect on preference for the unchanged answers. The evaluator needs to beat the serving generic baseline and reach 70% on the fresh holdout before native release checks.

The official trainer selected the first checkpoint after validation accuracy stayed between 33/72 and 34/72 over three epochs. Training loss dropped from 0.716 to 0.473 while validation loss rose from 0.705 to 1.147. The official gate and the shared FP32 graph both measured 122/230 on the untouched holdout, below the 70% floor. The 0.9-point gain over generic had a paired bootstrap interval of approximately −8.3 to +10.0 points. The checkpoint stayed local. [Official trainer result](../reports/judgment-qa-recovery-2026-11-24/human-open/QUESTION_ANSWERING/pilot/result.json) · [Shared comparison](../reports/judgment-qa-recovery-2026-11-24/human-open/QUESTION_ANSWERING/pilot/transfer-comparison.json)

| FP32 comparison | Generic #900005 | Science QA #215 | Human-rated checkpoint |
|---|---:|---:|---:|
| All open-answer preferences | 120/230 | 111/230 | 122/230 |
| WebGPT | 64/130 | 64/130 | 70/130 |
| Anthropic helpfulness | 56/100 | 47/100 | 52/100 |
| Complete pairs within all three token caps | 58/103 | 47/103 | 52/103 |
| All answers without their questions | 124/230 | 113/230 | 125/230 |
| Original / rotated questions on the matched subset | 54/99, 56/99 | 47/99, 46/99 | 50/99, 47/99 |
| Original science holdout | 59/110 | 109/110 | 65/110 |

The human-rated run gives no reliable improvement over the serving scorer. It also repeats the prior pattern of scoring at least as well without the question. Another similarly sized preference run has weak value. A higher-value QA benchmark would use substantially more independently checked answers with balanced relevance and factuality errors and verify performance on tasks where changing the question changes which answer is correct.

### Transfer between annotated evidence sources

The next test uses 330 QED training groups and 60 QED validation groups from disjoint Wikipedia article titles. Each group combines two independently annotated supporting sentences into one passage. The two questions use that identical passage and the same two candidate answers, with the author preference flipped. Both statements explicitly contain their own annotated answer. The freeze verifies the exact paragraph offsets and excludes indirect references. The candidate must associate the answer with the question to win both sides.

The untouched test contains 80 matched groups from SQuAD 2.0's development articles. Here both questions come from one original paragraph, and each exact answer span has agreement from at least two annotators. The trainer saw QED sources only, with all SQuAD development article titles excluded. RAGTruth contributed zero eligible full-passage pairs at 256 tokens, three at 384 and eight at 512. Those counts are insufficient for the planned independent hallucination slice. [QED source and Wikipedia attribution](https://github.com/google-research-datasets/QED/tree/2492920337122918bbfc7d12c1268b9af796c6cf) · [SQuAD 2.0](https://rajpurkar.github.io/SQuAD-explorer/) · [RAGTruth](https://github.com/ParticleMedia/RAGTruth/tree/c103204b9ce28d6bbad859304bf30de72b8ed8fe)

The frozen lexical baseline won 96/160 with 57 ties, for 77.8% with half credit for ties. It selects the candidate found in the sentence with the greatest question-word overlap. The evaluation also compares the generic and previous science scorers on identical inputs, removes the passage, and checks the existing open-answer holdout for regression. The from-scratch run uses the pinned trainer. A separate low-rate run initializes the same LoRA layers and reward head from the existing science checkpoint. Both use the same input files and choose checkpoints by QED validation loss. The broader network claim still needs evidence on questions that lack passages. [Corpus preparation](../evaluator-v2/prepare-grounded-qa-transfer.py) · [Frozen manifest](../reports/judgment-qa-recovery-2026-11-24/grounded-transfer-v2/QUESTION_ANSWERING/manifest.json)

The from-scratch run selected epoch two at 65/120 validation and reached 81/160 in the official trainer test. The science-initialized run selected epoch two at 109/120 validation and reached 106/160 in the official trainer test. Both fell below the 70% floor. The unpadded FP32 replay gives separate diagnostic results on the same pairs.

| FP32 comparison | Generic #900005 | Science QA #215 | From scratch | Science-initialized |
|---|---:|---:|---:|---:|
| Grounded SQuAD held-out preferences | 78/160 | 26/160 with 120 ties | 91/160 | 110/160 |
| Grounded pairs fully within all token caps | 12/32 | 21/32 | 16/32 | 27/32 |
| Both questions correct with matching evidence | 7/80 | 5/80 | 23/80 | 32/80 |
| Passage removed | 80/160 | 97/160 | 74/160 | 86/160 |
| Answer only | 80/160 | 80/160 | 80/160 | 80/160 |
| Open answers | 120/230 | 111/230 | 113/230 | 121/230 |
| Original Science QA holdout | 59/110 | 109/110 | 69/110 | 110/110 |

Removing the passage cost the science-initialized checkpoint 24 correct rankings. It gained 20 points over generic with evidence on this benchmark, with a question-group bootstrap interval of +11.9 to +28.1 points. The lexical baseline scored 77.8% with half credit on ties and answered both questions correctly in 40 of 80 groups. The earlier science package truncated 253 of 320 grounded inputs at its package limit, so its common-window result gives the fairer comparison. The science-initialized model gained one open-answer ranking overall and lost nine on the Anthropic subset compared with generic. Both new checkpoints stayed local. [Official scratch result](../reports/judgment-qa-recovery-2026-11-24/grounded-transfer-v2/QUESTION_ANSWERING/pilot/result.json) · [Official initialized result](../reports/judgment-qa-recovery-2026-11-24/grounded-warm/QUESTION_ANSWERING/pilot/result.json) · [Shared comparison](../reports/judgment-qa-recovery-2026-11-24/grounded-warm/QUESTION_ANSWERING/pilot/grounded-comparison.json)

### Single-paragraph training with an independent HotpotQA test

The follow-up combines 500 pairs of SQuAD training answers from single paragraphs with 400 QED pairs. A fixed 224 training pairs use question-only prompts. The separate 160-pair validation split also includes both prompt forms. Initialization, model capacity, learning rate and epoch count match the previous science-initialized run. No result from the already-measured SQuAD development holdout is used for checkpoint selection.

The new test freezes 80 question groups from the official HotpotQA development release. Each group combines the authors' annotated supporting sentences for two questions and uses the same two exact answer candidates for both. The choices exchange preference across those questions. Only cases with a literal answer in the annotated support fit this benchmark. It measures short answer selection with curated evidence. The full retrieval task, free-form explanations and general QA admission remain outside this test. Supporting article titles are withheld from both the new training and the earlier QED comparison training. The initial lexical baseline orders 145 of 160 pairs, with ten ties, for 93.75% credit with half credit on ties. [HotpotQA dataset and license](https://hotpotqa.github.io/) · [Frozen mixed-curriculum manifest](../reports/judgment-qa-recovery-2026-11-24/grounded-mixed/QUESTION_ANSWERING/manifest.json)

Validation accuracy was 117/160 in epoch one and 116/160 in epoch two. Validation loss fell from 0.6044 to 0.5655, so the pinned trainer selected epoch two. The official test passed at 119/160 (74.4%) against the length baseline. The pinned trainer then raised a `NameError` in its final export-instruction print, after saving the checkpoint and exact result. The separate FP32 comparison uses those saved weights.

| FP32 comparison | Generic #900005 | Earlier QED-only checkpoint | Mixed checkpoint |
|---|---:|---:|---:|
| Grounded HotpotQA holdout | 78/160 | 119/160 | 121/160 |
| Both questions correct with matching evidence | 7/80 | 40/80 | 41/80 |
| HotpotQA with passages removed | 86/160 | 53/160 | 130/160 |
| HotpotQA answer only | 80/160 | 80/160 | 80/160 |
| Human-rated open answers | 120/230 | 121/230 | 123/230 |
| Human-rated open answers within all published token limits | 58/103 | 48/103 | 48/103 |
| Original Science QA holdout | 59/110 | 110/110 | 110/110 |

The old #215 export tied all 160 grounded comparisons after its 144-token limit truncated all 320 rendered inputs. The generic scorer and both experimental checkpoints fit the full prompts. The mixed model beat generic by 26.9 points with supplied evidence, with a question-group bootstrap interval of +19.4 to +34.4 points. The mixed model's two-win gain over the earlier QED checkpoint with passages has a bootstrap interval of −3.8 to +6.9 points. Against the lexical baseline with half credit for ties, the mixed checkpoint trails by 18.1 points with an interval of −23.8 to −12.2 points. It still orders ten of the 15 lexical ties or errors correctly.

The question-only improvement applies to short factual choices from paired questions. The full open-answer gain is three pairs, with eight fewer correct preferences on the Anthropic subset and ten fewer on the shared 144-token slice. Adding passages reduced the mixed model's HotpotQA score by nine rankings. Keep the checkpoint local. The official accuracy floor passed, but the grounded baseline and open-answer transfer still fail the release gate for `QUESTION_ANSWERING`. [Official trainer result](../reports/judgment-qa-recovery-2026-11-24/grounded-mixed/QUESTION_ANSWERING/pilot/result.json) · [Full FP32 comparison](../reports/judgment-qa-recovery-2026-11-24/grounded-mixed/QUESTION_ANSWERING/pilot/hotpot-comparison.json)

A post-hoc question-only control retained complete groups. Removing groups with a literal candidate answer anywhere in either question left 122 pairs and preserved a gain of 93/122 versus generic's 63/122. On the narrower 56 pairs with equal normalized question-word overlap on both answers, the mixed model won 38 and generic won 27. This supports further work on short factual ranking. The control reuses the HotpotQA holdout and can't establish performance on a new general QA corpus. [Unpadded diagnostic](../reports/judgment-qa-recovery-2026-11-24/grounded-mixed/QUESTION_ANSWERING/pilot/question-only-difficulty.json)

### Open-answer transfer, 26 November 2026 IST

The new run starts from the mixed QA checkpoint and trains on 924 single-turn English preference pairs. HelpSteer3 contributes 414 consensus pairs, HelpSteer2 contributes 220 correctness-ranked pairs, and OpenAssistant contributes 290 pairs from reviewed, human-written sibling replies. The 60 validation pairs come from the three authors' validation splits. Each split is balanced by which answer is longer. Input is capped at 384 tokens with both answers required to fit completely. The official dataset gate passed with 100% unique rejected answers, zero held-out leakage, a 50% length shortcut and a 49.4% surface probe. A separate freeze audit found no shared normalized prompts or answers between splits. [HelpSteer3](https://huggingface.co/datasets/nvidia/HelpSteer3) · [HelpSteer2](https://huggingface.co/datasets/nvidia/HelpSteer2) · [OpenAssistant](https://huggingface.co/datasets/OpenAssistant/oasst1) · [Frozen manifest](../reports/judgment-qa-recovery-2026-11-26/open-transfer/QUESTION_ANSWERING/manifest.json)

The primary holdout contains 300 completely rendered, length-balanced comparisons selected from Arena's human votes before training. It covers non-code, non-math single-turn English open answers. The voters express answer preference, which can include style and completeness as well as factual quality. A unigram baseline fitted only on training answers scored 156/300. The secondary HaluQuestQA test contains 396 expert preferences with no near-duplicate training question. The expert-preferred answer is longer in 302 cases, shorter in 93 and equal in one, so interpret scores by length stratum as well as overall. [Arena PPE](https://huggingface.co/datasets/lmarena-ai/PPE-Human-Preference-V1) · [HaluQuestQA](https://github.com/UKPLab/acl2025-lfqa-hallucination/tree/4fc6162d569a8df5418df04c08810f4205f1eb37) · [Expert test manifest](../reports/judgment-qa-recovery-2026-11-26/expert-transfer/QUESTION_ANSWERING/manifest.json)

Validation moved from 27/60 with loss 0.7237 to 26/60 with loss 0.7379. The pinned trainer restored the first epoch and scored 154/300 (51.3%) on the untouched Arena test, below the 70% minimum. The checkpoint stays local. Neither test shares normalized questions or answer strings with the training data for this run or with the training data of either ancestor checkpoint. [Official trainer result](../reports/judgment-qa-recovery-2026-11-26/open-transfer/QUESTION_ANSWERING/pilot/result.json)

| Unpadded FP32 comparison | Live generic #900005 | Earlier mixed QA | New open-answer QA |
|---|---:|---:|---:|
| Arena holdout | 161/300 | 126/300 | 164/300 |
| Arena pairs that fit the earlier checkpoint's 256-token limit | 93/169 | 64/169 | 86/169 |
| Arena answers with questions removed | 168/300 | 130/300 | 171/300 |
| Expert-rated HaluQuestQA | 271/396 | 245/396 | 268/396 |
| Expert-rated pairs where the shorter answer wins | 31/93 | 39/93 | 30/93 |
| Original science holdout | 59/110 | 110/110 | 104/110 |

On the Arena holdout the three-win gain over generic has a paired bootstrap interval of −6.7 to +8.3 percentage points. The new checkpoint scored 150/278 with the original questions and 152/278 after a within-source, token-length-matched rotation. Those rotated scores measure whether rankings persist when questions change. The original preference labels apply to the original questions. On HaluQuestQA, always choosing the longer answer scored 302/396. The new model's 30/93 on shorter-answer wins and 237/302 on longer-answer wins show how much the overall result depends on that skew. The run improved over the earlier experiment on open answers, while question dependence, the official floor and improvement over generic remain unproven. A further QA run needs matched open-answer data where changing the question reverses which answer deserves the higher score. [Full paired comparison](../reports/judgment-qa-recovery-2026-11-26/open-transfer/QUESTION_ANSWERING/pilot/open-transfer-comparison.json) · [Live generic registry](https://devnode.telegraphprotocol.com/api/wasm?intent=GENERIC&resolve=QUESTION_ANSWERING_GENERAL)
