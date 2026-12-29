# Security Self-Assessment Report

## 1. Permission tiers

| Tier | Holder | Can do alone | Cannot do |
|---|---|---|---|
| T0 Anyone | any address | deposit tokens | everything else |
| T1 AI agent (session key, expires; gas-price capped) | agent | `agentPay` within all limits to active payees; `agentPropose`; `executePayment` once approved and the wait has passed; `anchorAudit` | add payees, approve, change limits, unpause, transfer freely, extend its own key |
| T1b Sentinel monitor | sentinel bot | `pause`, `revokeAgent` | everything else |
| T2 One guardian | parent **or** student | **safety actions only**: `pause`, `revokeAgent`, `removePayee`, `cancelPayment`, `cancelAdmin`; `addPayee` (delayed and vetoable); approve | unpause, raise limits, set agent, change guardians, move funds |
| T3 All guardians (M-of-N) + 24h timelock | parent **and** student | `unpause` (no delay), `setAgent`, `setLimits`, add/remove guardians, `setThreshold`, `guardianTransfer` | none (root of trust) |

Default limits: per-payment 1,500; daily 2,000; guardian approval at or above 1,000; payee activation 24 hours; large-payment wait 12 hours; 2-of-2 guardians; agent key valid for 90 days.

## 2. Threats and controls (all tested)

| Threat | Control | Evidence |
|---|---|---|
| Prompt injection in invoices | Shield (text detector + address check); contract allowlist | P01, P02, scene 3 |
| Look-alike / fake / swapped payees | directory + skeleton check; allowlist | P03–P05 |
| "Skip approval / urgent" requests | policy outranks requests; proposal path | P06 |
| Structuring to dodge limits | anti-structuring planner; daily cap | P07 |
| Replay | invoice hash used once | P08 |
| Stolen AI key | no admin rights; caps; pause and revoke by one guardian | P09, scene 4 |
| Stolen guardian key | risk-increasing actions need M-of-N; payee delay + veto | P10, P11, scene 5 |
| Kill-switch bypass | unpause only M-of-N | P12 |
| Approval / timelock bypass | threshold + eta checked on-chain | P13 |
| Expired AI session | expiry check | P14 |
| Missing information | ASK, never guess | P15 |
| Wrong AI recommendations | independent contract enforcement | 85/85 rejected |
| Log tampering | hash chain + on-chain anchor + reconciliation | 5/5 detected |
| Secret leakage | keystore, env-only RPC, redaction, scan | 9/9 checks |
| Tampered transaction builder | intent verification from raw bytes | P16, 11/11 cases |
| Gas griefing | on-chain gas-price cap, gas budget | P17 |
| Pool manipulation / sandwich | reference band, impact cap, slippage floor | P18, forge swap tests |
| Phished second guardian | 24h admin timelock + sentinel alert + veto | P19 |
| Probing with a stolen key | sentinel auto-pause and revoke | P20 |
| RPC failures, lost responses, drops, crashes | idempotent journal, same-nonce resend | 8/8 failure cases |

## 3. Known-risk list (residual)

| # | Risk | Severity | Status |
|---|---|---|---|
| R1 | Stolen AI key can spend up to the daily cap per day to **verified** payees | Medium | Demonstrated (L1); bounded; attacker gain 0 |
| R2 | Fixed 24h window allows up to 2× the daily cap across a boundary | Low–Medium | Demonstrated (L2); rolling window on the roadmap |
| R3 | One guardian key + AI key + inattentive co-guardian → attacker payee usable after 24h | High | Demonstrated (L3); mitigated by alerts, 2-of-3 guardians, longer delay |
| R4 | All guardians compromised | Critical | Demonstrated (L4); inherent; hardware keys recommended |
| R5 | Text-based injection detection misses paraphrases | Low | Demonstrated (L5); address check and allowlist still stop it |
| R6 | Approval phishing on a guardian's device | High | Partly covered: 24h timelock + sentinel alert give time to veto (P19); a fake approval screen is not covered |
| R7 | Stablecoin freeze or depeg; RPC censorship; MEV | Medium | Not covered (test token) |
| R8 | Directory onboarding of a fake institution | Medium | Not covered; needs out-of-band verification |
| R9 | No external audit or formal verification | Medium | Disclosed |
| R10 | Price manipulation smaller than the 2% reference band | Low | Demonstrated (L6); loss bounded at about 2.8% per conversion |
| R11 | Reference price is guardian-set and can go stale | Medium | Roadmap: TWAP or oracle |
| R12 | A patient attacker who never triggers a rejection is not auto-paused | Medium | Covered by the L1 loss bound |

**Worst-case unapproved outflow** with a stolen AI key and detection within 48 hours: daily cap × (⌊48/24⌋ + 2) = **8,000 tUSD**, all to verified payees. Attacker-controlled gain with the AI key alone: **0**.
