# Top ten Intent candidate

The `--top` check uses the ten concrete Intents from the first ten cards in the user's Anjoman screenshot. It renders a descriptor with those ten plus the five existing live mappings. The other local candidates can be checked separately. Demand guided selection. A Season II entry still needs evidence of quality and a workflow that a reviewer can reproduce. [Season II rules](https://hackathon.telegraphprotocol.com/rules)

| New Intent | Implemented scope |
| --- | --- |
| `SANCTIONS_SCREENING_MATCH_GENERAL` | Normalized exact names and published aliases on OFAC SDN and consolidated non-SDN lists. Nearby spellings require review. Results identify matching names and records. Identity and clearance need separate verification. |
| `CHAT_COMPLETION_GENERAL` | An explicit fact-check message uses the same published evidence as the fact-check route. Other messages use the configured model. Prediction questions beginning with “Will” require a complete, structured verdict and reason. |
| `RESEARCH_QUERY_GENERAL` | Attributed evidence from matching open-access PubMed abstracts via Europe PMC. The result cites the abstracts and labels its excerpts. |
| `FACT_CHECK_GENERAL` | Exact NVD primary CVSS v3.1 scores, dated SEC filing claims and GLEIF legal-entity status. Unsupported claims receive `Unverified`. |
| `TEXT_GENERATION_GENERAL` | Short text from a configured language model. The optional title field is omitted. |

Prepare a snapshot before building the candidate Worker. The preparation tool downloads the two OFAC lists and their alias files, validates publication and revision, checks that every alias refers to an actual primary entry, and records each source hash. The primary SDN download uses bounded ranges with a consistent strong revision and exact byte lengths. The Worker seeds a SQLite Durable Object and refreshes the index only after a complete verification. Screening returns HTTP 503 after expiry. [OFAC Sanctions List Service](https://ofac.treasury.gov/sanctions-list-service)

The separate `referenceforge-ready` candidate declares `AI` and `SANCTIONS_STORE` bindings in `deploy/top-demand.wrangler.jsonc`. On 21 November the local replay verified 40,143 normalized names in the two official lists. A workerd test exercised the current store’s alarm and retry scheduling with an injected source failure. Hosted scheduled refresh and the updated general chat model path still require validation. The 65-Intent portfolio includes the source-backed chat subset. [Cloudflare binding](https://developers.cloudflare.com/workers-ai/configuration/bindings/) · [Hosted model](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/)

## Reproduce

Prepare the project's Census data and locked Node dependencies as described in the [mission expansion guide](MISSION_EXPANSION.md). Run the regression tests from the repository root.

```powershell
node --test test/top-demand.test.mjs
node --test test/sanctions-store.test.mjs
node tools/prepare-sanctions-snapshot.mjs --check
node tools/prepare-sanctions-snapshot.mjs
```

For a hosted test, start the opt-in candidate with the existing verified Saroj Wrangler profile and an AI binding. In a separate terminal, run `node tools/check-mission-expansion.mjs --top-preview`. The checker targets the Wrangler preview proxy at `http://127.0.0.1:18088` and applies the same contract and semantic checks to all ten screenshot Intents. Sanctions checks also enforce a 500 ms round-trip limit. Rebuild the snapshot before each release. The preparation file is an ignored generated artifact under `dist/ofac/`.

Start a local llama.cpp server on loopback with the pinned SmolLM2 135M Instruct Q3_K_M GGUF. Use model alias `referenceforge-smollm2-135m`, then run the integration checks in a separate terminal. Set `REFERENCEFORGE_TEST_MODEL` to the server's alias when testing a different local model. The tool writes the acceptance report and exact candidate YAML bytes under ignored `reports/mission-expansion/`.

```powershell
llama-server --host 127.0.0.1 --port 18087 --alias referenceforge-smollm2-135m -m <verified-model-file>
node tools/check-mission-expansion.mjs --top
```

Use `--top-sources` to run the eight source routes without a model server or `--top-model` to run the generation cases alone. The pinned local GGUF SHA-256 is `61c69fc5ce91982e26c625d43be5c3c7f0f774da22f4fa4e45c37a80a22ddad4`. Keep downloaded model weights and source evidence under the ignored reports directory. [Base model](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) · [Pinned quantization](https://huggingface.co/tensorblock/SmolLM2-135M-Instruct-GGUF/tree/32db44d69cedb731dc0fc96f60e01a86c6f5919d) · [llama.cpp](https://github.com/ggml-org/llama.cpp)
