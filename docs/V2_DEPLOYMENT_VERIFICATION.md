# V2 deployment reconciliation

> Historical reconciliation of the retired October Diamond. [19 November network status](NETWORK_STATUS.md)

Checked 29 October 2026 with read-only calls. The current Anjoman application registry default and wallet configuration were inspected, then chain code, canonical catalogue and our imported registration were compared with the node and Anjoman HTTP catalogue. Captures remain local in `reports/v2-deployment/`.

| Item | Verified value |
|---|---|
| Network | Ethereum Sepolia, chain ID 11155111 |
| Registry | `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b` |
| Read-only RPC | `https://ethereum-sepolia-rpc.publicnode.com` |
| Current imported registration | 4840, active, slug `referenceforge-numeric` |
| Owner and fee recipient | `0xFEc66E0F5c64296fF190EdCeD88C781eeEdFd9d3` |
| Imported descriptor | Existing `/miner.yaml`, SHA-256 `0x5a676c4d038e763647772510967de4b381b9e149ac1d93423ad68e8669b12752` |
| Imported concrete names | FX_NOW_CAD, FX_NOW_EUR, FX_NOW_SEK, MACRO_ECONOMIC_INDICATOR_GENERAL |
| Canonical catalogue | 136 names agree across chain, node and Anjoman |
| Current public runtime | 0.5.2; candidate 0.6.0 is local only |

An imported active registration is not proof that all its fields satisfy the new contracts. In particular, the imported FX claims still have a daily-reference/current-quote compatibility gap. There is no proof here of ranked routing or score recovery.

The address documentation showed the older Base deployment during the first inspection; the subsequently fetched official GitHub source now explicitly lists Ethereum Sepolia and matches live reads. Some rendered/cache copies still lag. Old Base registration IDs, including4851 and4864, are not current V2 update targets. No old signing helper is automatically retargeted.

## Bond and owner action

Current Earn code checks a MACHINA bond, balance and allowance before registering/updating. Our observed wallet had **zero MACHINA**, zero allowance to the V2 registry, and **0.05 Ethereum Sepolia ETH**. A five-intent quote at capture was 1.40 USDC equivalent, approximately 1.76043 MACHINA. Quotes may change. A quote for the full count is not a verified update delta or permission to purchase tokens.

The fifth-intent revert is now decoded and boundary-tested: the exact five-pair candidate requires **88021503623520837 token wei**, or **0.088021503623520837 MACHINA**, at the captured block. It first fails ERC20 allowance; an allowance-only hypothetical override then exposes the zero token balance. Exact hypothetical funding plus approval succeeds; one wei short fails. See [bond requirements and the free faucet](V2_BOND_REQUIREMENTS.md). This is the measured update delta, not the full quote or a universal formula. No funding, approval, purchase, signing or transaction occurred.

The read-only helper uses a fixed target and refuses a wrong chain, absent code, changed owner, changed current ID or catalogue disagreement:

```powershell
node tools/verify-v2-deployment.mjs --intent-count 5
```

This command reads current state and writes a local report. It never asks for a key. Its ABI contains view functions; the update signature is recorded for review, not invoked. Official discovery: [current concrete intents](https://devnode.telegraphprotocol.com/engine/v1/intents), [Anjoman Earn](https://anjoman.ai/dashboard/earn) and [registration documentation](https://anjoman.ai/docs/miners/miner-registration).
