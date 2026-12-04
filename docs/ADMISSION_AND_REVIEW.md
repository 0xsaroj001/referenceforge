# Admission and separate quality review

> Historical admission and quality checks from the previous deployment. [19 November network status](NETWORK_STATUS.md)

Checked 2 November 2026 IST. Hosting, platform validation, registry admission, independent review and H2 submission are separate states. This work used free public reads and a separate agent-led review; it did not obtain an external human judge's certification.

Latest live status, 3 November at 14:12 UTC: miner **4889** is active in the node on `referenceforge-places-v2.yaml`; its hosted SHA-256 matches the indexed hash. It replaces 4864. WEATHER_CHECK WASM **45 is now superseded**, updated at 07:21:35 UTC; its recorded deterministic gate remains 1120 cases, zero mismatches and zero maximum deviation. WEATHER_CHECK_TEMPERATURE still resolves through that family with `routed:true`, currently champion 59. See [current status and limits](LIVE_STATUS_2026-11-03.md). Earlier 4840/4864, funding and profile-access statements below are historical snapshots.

Runtime 0.7.0 serves exact US place/state weather inputs with pinned Census provenance. The earlier public current/forecast checks and twelve asset pins passed, with 561 local tests. The [place descriptor](US_PLACE_WEATHER.md) is now indexed by active miner 4889. This refresh verifies node state and exact hosted bytes; it does not independently inspect the replacement chain transaction or authenticated validation receipt. The new comparator and wallet/weather evidence evaluators remain local, with no new admission established.

## Fresh quality work, 2 November

The Provider extension's separate agent review found a wrong-place selection caused by prioritizing legal names over conflicting aliases, and a stale local-smoke release gate. Both were fixed and re-reviewed: all nine real name conflicts refuse, unique full legal names remain usable, and release requires exact bundle/data/config/descriptor identities and fresh live evidence. The all-row development audit has 32,168 correct unique resolutions, 195 ambiguity refusals and zero unexpected results. Direct public weather calls are author-run compatibility evidence, not Engine adoption or forecast superiority.

The Evaluator received twelve genuinely new supported-domain agent expectations frozen before target/corpus inspection, using one real Base transaction corroborated across official Base and PublicNode. All twelve matched the reviewed v2 policy. A separate post-freeze implementation-informed probe found that v2 accepted a contradictory transaction `chainId`. The optional v3 wrapper now requires that witness to agree with the request chain; five development regressions and a clearly labelled post-review replay pass. The frozen twelve, original target, scorers, corpora and prior results remain unchanged. This is bounded internal consistency work, with no external human certification, cryptographic authenticity, finality or unseen v3 generalization claim. See [Evaluator details](../evaluator-v2/README.md).

## Historical platform admission, 1 November

The hosted V2 descriptor remains at https://referenceforge.0xsaroj001.workers.dev/referenceforge-v2.yaml with SHA-256 `0x4e9c7fc3f73d392041fbbca8ac8bf873478f25549def29c0bf9b02ee22ad8492`. Its original hosting checks passed on 30 October. No upload was needed in this review.

Current admission checks found:

| Gate | Observed state |
|---|---|
| Documented public validation API | The current [validation documentation](https://anjoman.ai/docs/miners/validation-api) still says unauthenticated POST to integrate.telegraphprotocol.com/api/validate, but the actual request returns 404 |
| Current Anjoman validation API | POST anjoman.ai/api/registrations/validate returns 401 Unauthorized; no operator/session secret was used |
| Intended account | The owner's selected account session was unavailable to browser or desktop control during this check |
| Deployment/ownership | Ethereum Sepolia 11155111 registry 0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b; active imported record 4840 and owner agree across chain, node and Anjoman catalogues |
| Candidate registration | Imported 4840 still points to the original miner.yaml and its four imported Intents, not the five-pair V2 descriptor |
| Funding | At block 12035928 the owner had 0 MACHINA and 0 registry allowance, with 0.05 Sepolia ETH for gas |
| Read-only update simulation | Fresh five-pair delta measured 0.075474045842022938 MACHINA; actual allowance fails, hypothetical exact funding/allowance succeeds. Refresh before approval; this is neither a transfer nor permission to spend |

The owner elected to run official schema/sandbox validation manually in the existing correct-account session and provide the result; agent browser access is not required for that handoff. Free test-MACHINA funding, a fresh bounded approval and the reviewed registry update remain separate owner actions after validation. Old Base helpers remain historical and must not be redirected. No wallet key should be supplied to an agent or placed in documentation.

Local evidence is in ignored `reports/admission-2026-11-01/`. Failed validation attempts and prior state snapshots are retained. The subsequent on-chain registration receipt is in `reports/wasm-v2/registration-and-bond.json`; no successful node admission or H2 submission receipt is established by it.

## Provider review

### Owner manual Earn observation, 1 November 2026

The owner supplied an authenticated Earn screenshot showing the expected owner wallet, keyless configuration and all five endpoint probes marked with checks but returning HTTP 422. The request parameters and a complete schema-validation result were not visible, so these establish reachability/refusal behavior rather than successful parameterized canonical responses. The registration panel was blocked by zero MACHINA and quoted a full registration bond of 1.451311735868169644 MACHINA. No transaction or admission receipt was shown.

A fresh read-only chain/catalogue reconciliation at 2026-11-01T07:25:37.706Z still finds active imported record 4840 with the original descriptor and four Intents; the full quote matches the screenshot. The next owner handoff is the official free test-MACHINA faucet and inspection of existing record 4840 in My registrations, before choosing any update action. Do not retry a new registration or treat the full quote as the measured update delta. The screenshot and structured observation remain in ignored reports/admission-2026-11-01/.

A separate agent prepared a source-selection rule, discovered four fresh supported transactions within four fixed blocks, corroborated facts across official Base and PublicNode, and froze expectations and checker hashes before calling the Provider. Four mined requests returned 200. Three matched all six canonical fields, including a nonzero 0.009999193962807419 ETH value checked with independent Python decimal arithmetic.

The fourth request was a reverted transaction with nonzero attempted native value. The Provider returned zero actually transferred value. The reviewer flagged this semantic ambiguity before calling the Provider and retained its mechanical mismatch. Ethereum rollback semantics and the contract's wording make zero defensible, but the result must not be summarized as an unqualified 4/4 accuracy score or an established numeric defect. Reverted-value encoding still needs platform clarification.

Malformed-hash and unsupported-chain requests returned explicit 422 refusals. A source-confirmed absent hash returned 503 RPC_UNAVAILABLE with no fabricated canonical numbers; the Provider's precise absence diagnosis was not established. No request was retried. Missing Base Sepolia nonzero/reverted categories were not replaced by favorable cases.

The review had limited unblinding from an allowed documentation excerpt, and PublicNode overlaps one of the Provider's upstreams. It is a separate checker and fresh source-based sample, not wholly independent ground truth, an external human review, a competitive same-Intent benchmark or a statistical generalization result. Sources, failed preparation, frozen manifest and original field results remain local under `reports/independent-review/provider-2026-11-01/`.

## Evaluator review and strict evidence follow-up

A separate agent froze 12 new challenges before inspecting the implementation. Its original Ethereum requests were outside the helper's declared Base scope, so all 12 were abstentions rather than quality failures. A clearly labelled post-freeze Base adaptation accepted four supported valid mined controls and rejected six incorrect cases; pending/not-found and ancillary metadata refusals reflected scope/policy differences. These adapted results are development evidence, not a blinded holdout or superiority claim.

Separate post-inspection diagnostics demonstrated three internally inconsistent evidence records that the original field and envelope helpers accepted: conflicting receipt sender, conflicting receipt recipient, and an empty block transaction list contradicting claimed inclusion. Those failures are preserved locally; the original scorer, baseline, private corpus and benchmark receipts are unchanged.

The new optional `strict_capture_identity_v2` development preflight in [capture-identity-v2.mjs](../evaluator-v2/capture-identity-v2.mjs) requires receipt addresses to agree with transaction addresses, a block hash-list witness containing the transaction, and matching transaction/receipt indices pointing to that exact list position. Missing, malformed or contradictory witnesses cause explicit abstention. It then applies the existing canonical-only answer-envelope policy intact. It does not accept arbitrary raw Provider metadata, and it does not manufacture cryptographic inclusion, source authenticity or finality from supplied JSON.

Eight new regression cases and two explicit canonical-view replays of earlier real source captures pass. The complete suite passes 524/524. These checks were informed by the review failures; they are development regressions, not newly unseen generalization. Current narrow chain, pending/absence, contract-creation, numeric precision and reverted-value restrictions remain. Independent supported-domain challenges and external reference review are still needed before stronger claims.

## Timing and next gates

The checks occurred on 31 October UTC (already 1 November IST), before the 05:30 IST opening. Their capture dates remain pre-event. No comparison, app use or activity was relabelled as event-period evidence.

The historical onboarding steps above have been superseded by miner 4889's indexed admission. Current next steps are actual node-shaped outputs, genuinely new supported-domain review of the strict policy, a fair current same-Intent comparison where available, useful H2 workflow evidence and the final H2 packet. Evaluator 45's supersession requires a distinct justified contribution, not another copy of the original binary. No private review corpus, protected question, competitor research or wallet journal was published. No payment, signing, pool upload, outreach or submission occurred in this refresh.
