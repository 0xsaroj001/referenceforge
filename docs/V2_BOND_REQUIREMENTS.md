# V2 miner update bond: verified requirements

> Historical simulation on the retired Diamond. Its MACHINA quotes and allowance instructions are obsolete. [19 November network status](NETWORK_STATUS.md)

Checked 29 October 2026 at Ethereum Sepolia block **12020885**. Local evidence is in `reports/v2-bond/latest.json`. This document describes a read-only simulation, not an approval, registration or token receipt.

## Exact owner and candidate

| Item | Verified value |
|---|---|
| Chain | Ethereum Sepolia, `11155111` |
| Registry | `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b` |
| Imported active registration | `4840`, `referenceforge-numeric` |
| Owner and payout address | `0xFEc66E0F5c64296fF190EdCeD88C781eeEdFd9d3` |
| MACHINA token | `0xd68305cA83C7AF42A4F720144E7416fB53F8AaF4`, 18 decimals |
| Candidate YAML URL | `https://referenceforge.0xsaroj001.workers.dev/referenceforge-v2.yaml` |
| Owner ETH | `0.05` Ethereum Sepolia ETH |
| Owner MACHINA and registry allowance | Both zero at capture |

The candidate contains exactly these concrete intents: `MACRO_ECONOMIC_INDICATOR_GENERAL`, `ONCHAIN_TX_LOOKUP_GENERAL`, `WALLET_BALANCE_CHECK_GENERAL`, `WEATHER_CHECK_TEMPERATURE`, `WEATHER_FORECAST_GENERAL`. The inspector computes the hash from the current original descriptor generator. A successful contract simulation does not establish that this candidate URL is hosted, valid to the node, or admitted.

## Actual update cost, rather than the full registration quote

For this exact replacement, `eth_call` against the real registry and original token code exposed an additional requirement of **`88021503623520837` token wei**, or **`0.088021503623520837 MACHINA`**.

The full five-intent registration quote was `1760430072470416739` token wei, or approximately 1.76043 MACHINA, corresponding to 1.40 USDC. That full quote is **not** the update delta. Do not approve or transfer the full amount merely because the Earn UI quotes it.

The original four-intent import is `FX_NOW_CAD`, `FX_NOW_EUR`, `FX_NOW_SEK`, `MACRO_ECONOMIC_INDICATOR_GENERAL`. An unchanged four-intent update and a different valid four-intent replacement both simulated successfully with zero owner MACHINA and zero allowance. Increasing to the five-pair candidate exposed the delta above. These observations establish this replacement's behavior, not a universal formula for imported records. The deployed update facet was not source-verified on the inspected explorer or Sourcify lookup; the inspector measures the actual call instead of guessing its formula from two full quotes.

The registry's `minerBondParams()` returned `[1000000,100000,70000,9,172800]`. Current official documentation describes a $1 first-intent bond, $0.10 additions through the early tier and $0.07 additions after nine, with a two-day withdrawal delay. `quoteMinerBond(count)` converts the full count to MACHINA at the pool price. Refresh prices and state before any owner execution. [Official deployment parameters](https://docs.telegraphprotocol.com/docs/protocol/addresses-and-params), [current registration guide source](https://github.com/telegraphprotocol/telegraph-docs/blob/main/miners/miner-registration.md).

## Revert diagnosis and boundary proof

All tests below ran against the same pinned block. State overrides changed only hypothetical storage for individual `eth_call` requests and disappeared after each call. They did not replace token bytecode or mutate chain state.

| Scenario | Result |
|---|---|
| Actual owner balance and allowance | `ERC20InsufficientAllowance(registry,0,88021503623520837)` |
| Hypothetical allowance sufficient, actual zero balance | `ERC20InsufficientBalance(owner,0,88021503623520837)` |
| Balance and allowance exactly equal to the delta | Update simulation succeeds |
| Balance sufficient, allowance one token wei short | `ERC20InsufficientAllowance` with the exact required delta |
| Allowance sufficient, balance one token wei short | `ERC20InsufficientBalance` with the exact required delta |

Allowance slot 1 and balance slot 0 are treated as inferred storage layouts. The inspector verifies each through the original token's `allowance` and `balanceOf` getters using a sentinel before using it, and stops if the layout changes. A successful simulated return containing a possible new registration ID is not an actual new registration: a mined receipt and resulting chain/node records would be required.

## Free owner funding route and approval

The official Earn interface links **Get test MACHINA** to [Anjoman's faucet](https://anjoman.ai/dashboard/faucet). Its public faucet bundle describes free test MACHINA on Ethereum Sepolia, a default five-token claim, one claim per account per 24 hours, and a team-funded pool that can run dry. Sign in with the existing account and send it to the exact registering owner above. Current server amount, eligibility and pool availability require the authenticated interface and have not been verified. No faucet claim was submitted by the agent. The faucet uses a different test token from Circle USDC; test USDC does not satisfy the MACHINA bond.

The official [Earn interface](https://anjoman.ai/dashboard/earn) uses ERC20 `approve(registry, amount)` before `updateMiner` if allowance is insufficient. Our currently observed owner therefore needs test MACHINA funding and a separately reviewed approval before the reviewed update. A precise bounded approval should use a fresh measured delta and explicit owner review; neither an unlimited allowance nor a fixed stale amount is required by this evidence. Funding, approval, the update and subsequent node admission are separate states.

No owner signing command is declared ready by this inspector. Its owner-facing command is read-only:

```powershell
cd "C:\Users\hyada\OneDrive\Documents\Work-Related\Hackathons\Telegraph hackathon sarojyadav"
node tools/inspect-v2-bond.mjs
```

This command accepts no key, signs nothing, sends no transaction and writes only a local report. It verifies the fixed deployment, owner, five canonical target pairs, current balance/allowance, full quote, observed update delta and exact hypothetical boundaries. It always reports `transaction_ready:false`; hosted bytes, node validation, gas limits, fresh owner approval and duplicate-safe execution remain the responsibility of the eventual owner CLI.

Local regression verification: `node --test test/v2-bond.test.mjs`, 12/12 passing. Tests cover exact delta vs full quote, funded and unfunded owners, chain/owner/token/intent mismatch, changed storage layout, excessive delta, unknown revert and duplicate pairs. No competitor source or research is used by this tool.
