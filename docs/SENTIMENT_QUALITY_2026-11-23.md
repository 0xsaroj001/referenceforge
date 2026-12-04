# ReferenceForge sentiment evaluator validation

## Binary review experiment

The second checkpoint was selected by validation loss after four local training epochs. The frozen benchmark contained 240 fresh UCI and Stanford Sentiment Treebank pairs. Its preference errors covered incorrect polarity, a score sign inconsistent with the answer, and a quotation attributed to the wrong review. The previous checkpoint and the new checkpoint both scored the exact same pairs using FP32 inference.

| Check | Previous learned adapter | New binary adapter | Lexical and answer integrity baseline |
|---|---:|---:|---:|
| All held-out pairs | 203/240 | 232/240 | 197/240 |
| Incorrect polarity | 152/164 | 156/164 | 121/164 |
| Inconsistent score | 37/38 | 38/38 | 38/38 |
| Incorrectly attributed quotation | 14/38 | 38/38 | 38/38 |
| Identical generic rationale for polarity pairs | 149/164 | 156/164 | |

The new checkpoint won 29 pairs the previous one missed, with no reversals. The paired bootstrap 95% interval for improvement on this benchmark was 7.92 to 16.25 percentage points. Most of the gain came from the constructed quotation checks. [UCI data](https://archive.ics.uci.edu/dataset/331/sentiment+labelled+sentences) · [Stanford Sentiment Treebank paper](https://aclanthology.org/D13-1170/)

On an unseen TweetEval social diagnostic, the new model got 116/120 non-neutral pairs and 0/60 neutral pairs. The previous model got 110/120 and 9/60 respectively. The new binary checkpoint remains scoped to binary sentiment. [TweetEval paper](https://aclanthology.org/2020.findings-emnlp.148/)

The exact binary package on disk ordered 15/15 frozen pairs correctly in one 30-input request through Telegraph's reference executor. The first batch took 76.69 seconds. The repeat took 84.66 seconds and returned matching score bits and identity echoes. [Native receipt](../reports/judgment-adapters-2026-11-23-sentiment/SENTIMENT_ANALYSIS/pilot/native-frozen-first-15-result.json)

A separate load test ran 30 inputs of exactly 112 tokens in 94.28 seconds and repeated them in 88.66 seconds with matching score bits. The long artificial prefix consumed the input budget and hid the answer in both members of each pair, so all 15 pairs tied. The observed latency covers the configured token cap. Meaningful scoring requires the answer to fit inside that cap. [Load receipt](../reports/judgment-adapters-2026-11-23-sentiment/max-token-load/SENTIMENT_ANALYSIS/pilot/native-cap-latency-result.json)

## Four-class corpus

The follow-up corpus preserves the binary holdout and adds authentic aspect-level contradictions from MAMS to cover Mixed. A Mixed label is derived from at least one positive and one negative human-annotated aspect in the same sentence. MAMS sentences with one polarity and a neutral aspect serve as controls. The dataset preserves the authors' train, validation and test boundaries. [MAMS paper](https://aclanthology.org/D19-1654/) · [Original dataset](https://github.com/siat-nlp/MAMS-for-ABSA)

TweetEval supplies annotated neutral and polar instances for training and validation. The fresh transfer check contains the original MAMS test slice and an untouched GoEmotions test slice of 180 comments including 60 each of Neutral, Positive and Negative. The GoEmotions positive and negative labels are inferred from sets of human emotion annotations. This is a separate transfer check from the published binary diagnostic. [GoEmotions paper](https://aclanthology.org/2020.acl-main.372/)

The official data gate passed on 2,020 training pairs. The local duplicate audit found zero exact matches or token-sequence similarities of at least 85% between the training or validation prompts and the 548 held-out prompts. The original 240 holdout pairs from the binary experiment serve as a continuity check within the larger benchmark. The new 308 pairs are the fresh test for the four-class checkpoint. The lexical and answer integrity baseline gets 229/308 in the fresh test, including 13/60 neutral and 40/48 mixed. Raw examples stay in ignored reports.

## Four-class results

The comparison used the same FP32 scoring path and held-out pairs for both checkpoints. The four-class model was selected by validation loss. Its fresh-transfer improvement over the binary checkpoint was 11.36 percentage points, with a paired bootstrap interval of 3.90 to 18.18 points. [Comparison receipt](../reports/judgment-adapters-2026-11-23-sentiment/general/SENTIMENT_ANALYSIS/quality-comparison.json)

| Pair set | Binary checkpoint | Four-class checkpoint |
|---|---:|---:|
| All held-out pairs | 446/548 | 480/548 |
| Fresh transfer pairs | 214/308 | 249/308 |
| Fresh Neutral | 9/60 | 59/60 |
| Fresh Mixed | 18/48 | 41/48 |
| Fresh Negative | 96/100 | 80/100 |
| Fresh Positive | 91/100 | 69/100 |
| Separate TweetEval style diagnostic | 116/180 | 115/180 |

The largest gains are on Neutral and Mixed. The four-class checkpoint gives up some binary discrimination. On the fresh Reddit slice it ordered 34/60 Positive and 41/60 Negative pairs correctly. Its 112-token cap and this transfer gap constrain the supported claims. The hidden Telegraph pool is a separate test.

The validation-selected rank-8 package was exported with the official kit. SHA-256 of the exact saved bytes is `ace1e2c42ecd47b242fff7977703eeda09705274dc44898bfbdcd68dea23a4f0`. [Four-class package](../reports/judgment-adapters-2026-11-23-sentiment/general/SENTIMENT_ANALYSIS/pilot/SENTIMENT_ANALYSIS.safetensors)

The reference executor correctly ordered **12/15** pairs on a predeclared class-balanced slice of the fresh test. It accepted all 30 inputs in one POST in 75.38 seconds. The second request took 77.97 seconds and reproduced every score bit and identity echo. The package's registration Keccak-256 is `263b0fcd40190742cbd488ed836d1c5e8172b38f33c87f9cccf903cb7d40fc08`. [Four-class reference receipt](../reports/judgment-adapters-2026-11-23-sentiment/general/native-fresh-15/SENTIMENT_ANALYSIS/pilot/release-native-fresh-15-result.json)
