# Deployment and registration gates

Start with [current chain and registration evidence](NETWORK_STATUS.md). The 17 November Sepolia Diamond switch supersedes the old funded-update instructions. The permanent Worker continues serving direct weather responses at the [ReferenceForge origin](https://referenceforge.0xsaroj001.workers.dev).

The recorded **0.7.0** Worker release, Cloudflare version `1ec7280b-6359-47c9-9395-3044e7e67f9f`, deployed 2 November 2026. It retains ten legacy families and five concrete V2 routes, and adds explicit US place/state weather resolution. That release passed 561 tests, local workerd checks, a 17-module boundary audit, twelve public asset hashes and both public city weather workflows. See [US place weather](US_PLACE_WEATHER.md) for source pins and supported inputs.

The [3 November snapshot](LIVE_STATUS_2026-11-03.md) documented admission of miner 4889 on the previous deployment. On 19 November, 4889 returned 404 and 5239 was `superseded`. Run `node tools/check-provider-weather-mission.mjs --direct-only` for current direct evidence. Registry verification requires a current owned ID and exact descriptor. Forecast v4/v4 conformance remains open.

Before another upload or owner transaction:

1. Establish the authoritative live V2 chain ID, RPC, registry address and ABI; reconcile current discovery with the older contract.
2. Identify the actual owned/imported registration and slug. Preserve historical IDs and attempt journals.
3. Pin concrete eligible intent names and full request/response contracts.
4. Render a V2-compatible descriptor with deliberate native request and answer-field mappings.
5. Test source correctness, scope, units, current output fields, failures, concurrency and declared limits for every advertised pair.
6. Verify hosted exact bytes/hash, authenticated platform validation where required and free sandbox behavior.
7. Confirm whether an update or a fresh registration is appropriate from current account and node evidence. Review a fixed, duplicate-safe owner flow against the current Diamond. Key entry and signing stay with the owner.
8. Verify the resulting chain receipt, current node identity, catalogue, compatibility and applicable routing separately.

Use `node tools/release-places.mjs --check` for the local package. That command exercises the repository's pinned release, while the direct mission check compares the hosted responses with live schemas. Require fresh evidence for the exact bundle, data, configuration and descriptor before a release. Old Base and pre-switch owner helpers remain historical.
