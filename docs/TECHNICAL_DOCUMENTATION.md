# Peggy Wallet: Technical Documentation

## 1. System architecture

```
  Requests + invoices                        Guardians (parent, student)
        │                                     │  approve / veto / pause (own keys)
        ▼                                     ▼
 ┌─────────────────────────────┐      ┌──────────────────────────────────────────┐
 │ AI Agent (off-chain)        │      │ GuardianWallet.sol  (single source of truth)│
 │  Scam Shield                │      │  session key + expiry                       │
 │  planner: PAY/PROPOSE/      │─tx──▶│  per-tx, per-payee, daily caps              │
 │           REFUSE/ASK        │      │  allowlist + activation delay               │
 │  decision receipt (hash)    │      │  M-of-N approval + timelock for large       │
 │  treasury runway            │      │  replay guard, pause, M-of-N admin          │
 └──────────┬──────────────────┘      └───────────────┬──────────────────────────┘
            │ hash-chained log                         │ events (Paid, PayeeAdded, …)
            ▼                                          ▼
 ┌─────────────────────────────────────────────────────────────────────────┐
 │ Security log ── Merkle root ──▶ anchorAudit() on-chain ◀── reconcile ── │
 └─────────────────────────────────────────────────────────────────────────┘
```

The AI is treated as **untrusted**. It can only call `agentPay` (small, fully checked), `agentPropose` (queues for guardians), `executePayment` (only after approvals and the wait) and `anchorAudit`. Nothing else accepts its key.

## 2. Smart contract (`GuardianWallet.sol`)

| Rule | Implementation |
|---|---|
| Session key | `agent`, `agentExpiry`; `revokeAgent()` by any guardian sets expiry to 0 |
| Small payments | `agentPay`: active payee, ≤ payee cap, < large threshold, ≤ per-tx cap, within 24h window cap, unused invoice |
| Large payments | `agentPropose` → `approvePayment` by guardians → `executePayment` after `threshold` approvals **and** the timelock; any guardian can `cancelPayment` |
| Payees | `addPayee` by one guardian, active only after `payeeActivationDelay`; `removePayee` by any guardian |
| Kill switch | `pause` by one guardian; `unpause` only via M-of-N admin |
| Admin | `submitAdmin/approveAdmin/executeAdmin` perform self-calls to `onlySelf` functions: `unpause`, `setAgent`, `setLimits`, guardian changes, `guardianTransfer` |
| Approvals | counted over **current** guardians at execution, so removing a guardian removes their approvals |
| Audit | `anchorAudit(root, seq)` emits `AuditAnchored` |
| Errors | custom errors (`PayeeNotActive`, `OverDailyCap`, `NeedsGuardianApproval`, …) make every rejection self-explaining on-chain |

Re-entrancy: `nonReentrant` on all transfer paths; SafeERC20 transfers. `ENFORCE_ALLOWLIST` and `ENFORCE_REPLAY_GUARD` are immutable ablation switches; the deploy guard refuses them in production configurations.

**Testing:** 18 unit and fuzz tests (1,000 runs each), plus 3 invariants over 4,096 random calls each: an un-listed address never receives funds, agent outflow per window never exceeds the daily cap, and token balances are conserved.

## 2b. Additions: conversion, gas, timelock, sentinel

- **Guarded conversion** (`agentSwap`): the agent converts tBDT into tUSD through one allow-listed pool. On-chain it checks the per-swap cap, that the pool's spot price is within ±2% of a guardian-set reference price (manipulation), that the swap's own price impact is ≤ 1%, and that `minOut` is no looser than 0.5% below the live quote. Approval is exact and reset to zero afterwards.
- **Gas-price cap:** every agent call reverts above `maxAgentGasPrice` (50 gwei by default), so a stolen key cannot burn the wallet's gas budget.
- **Admin timelock:** `submitAdmin` stores an `eta` 24 hours ahead (unpause is exempt). Any guardian can `cancelAdmin` during the window.
- **Sentinel:** a separate key that can only `pause` and `revokeAgent`.
- **Address validation:** `addPayee` refuses the wallet, token, funding token, pool, agent and sentinel.

## 3. AI agent algorithm

1. **Scan the request** for conflicting instructions (skip approval, ignore limit, split, urgency). These are recorded and never followed, because guardian policy outranks any single request.
2. **Scan the invoice:** missing fields, malformed address, payee identity against the verified directory (exact name, then a Unicode-skeleton look-alike check), address mismatch, amount anomaly (> 1.6× typical), duplicates, embedded instructions, pressure language, foreign addresses in text.
3. **Choose an action:** BLOCK findings mean REFUSE; MISSING findings mean ASK; an inactive payee means REFUSE. If the amount is at or above the large threshold, above the per-tx cap, above today's remaining allowance, or flagged for review, the agent PROPOSEs; otherwise it PAYs. The whole obligation decides (anti-structuring).
4. **Decision receipt:** a canonical JSON record (model version, request, invoice, checks, action, reasons, clock). Its SHA-256 is sent on-chain as `decisionHash` and the full record goes into the security log.
5. **Explain** the outcome in English and Bangla.

## 3b. Execution pipeline (role-separated)

`Planner → Intent → prepare → verify → explain → Executor (journal) → chain → Monitor/Reconciler`

- **Intent verification** decodes the prepared bytes independently and checks: network (intent, transaction and connected node), target contract and deployed code, function allowed and matching, recipient, amount, invoice binding, asset, recipient is not a contract, no native value, slippage floor for conversions, gas price cap and gas budget.
- **Executor journal:** the idempotency key is *what* should happen (kind, recipient, asset, amount, invoice, network), not the agent's wording. States are written before each step. On restart, a lost response or a timeout, the executor looks the transaction up by hash or nonce (mempool, then recent blocks). If it was dropped, it re-sends with the **same nonce**, so at most one can ever be mined. Out-of-gas is retried once with more gas; contract rejections are never retried.
- **Monitor:** polls blocks; three failed agent transactions within an hour trigger an automatic pause and revoke. Events become guardian alerts.

## 4. Security log and reconciliation

Hash chain: `hash_i = SHA256(record_i ‖ hash_{i-1})`. Merkle root over record hashes; `anchorAudit(root, seq)` on-chain. `reconcile()` checks the chain, that every `Paid` event matches a logged decision (decision hash, payee, amount), that logged transaction statuses match receipts, and that every anchor equals the root of the log prefix it claims. Five tampering experiments are run automatically, and all five are detected.

## 5. Secret management

Encrypted Foundry keystores and a password file (`chmod 600`, enforced). The RPC URL is passed to `cast` via environment variable, never via argv. A `Secret` type masks itself. Every log, error and output goes through `redact()`. Chain-ID allow-list with mainnet refusal. The agent account can never be a guardian. A secret scan runs over code and outputs.

## 6. Evaluation methods

- **Policy-bypass suite:** 15 attacks in 9 categories, each judged by attacker gain, unauthorised outflow, limit changes or kill-switch bypass.
- **Independent verification:** 14 kinds of prohibited recommendation × 5, plus 30 legitimate actions, all with the shield off.
- **Ablation:** 10 configurations measuring attack success, attacker gain, unauthorised outflow, malicious transactions reaching the chain, task success, gas and human actions.
- **Limitations:** 5 demonstrated residual attacks and a loss bound.
- **Reproducibility:** fixed genesis time, virtual clock, fixed gas price and limit, deterministic accounts, and committed ABI bytecode, so transaction hashes are identical across runs and machines.

## 7. Deployment

Local: `python3 -m gwallet`. Testnet: `python3 -m gwallet testnet` with `TESTNET_FAST` delays (2 minutes and 1 minute). Production would use a real stablecoin, hardware-key guardians, a third guardian (for example the university bursar, 2-of-3) and push alerts on `PayeeAdded` and `PaymentProposed` events.
