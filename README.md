# Peggy Wallet

**The AI wallet that can say no.**

Entry for the 2026 Shenzhen International FinTech Competition (FinTechathon), International Track, **Topic F: Agent Wallet (Autonomous On-chain Wallet)**. Theme: *AI as a Financial Participant*.

An AI agent manages an international student's money on-chain: tuition, hostel and rent, plus converting the family's taka stablecoin into dollars. The agent holds only a **limited session key**. A smart contract enforces the family's rules; an independent verifier compares every prepared transaction with what the user asked for; a sentinel pauses the wallet when it sees an attack. **The agent may propose. It can never override the policy — not by prompting it, and not by bypassing the website.**

> **Core idea: asymmetric authority.** Making the wallet *safer* needs **one** guardian or the sentinel. Making it *riskier* needs **all** guardians **and** a 24-hour timelock. The agent needs **no one** for small bills to verified payees and **can only propose** anything else.

**Live demo:** https://sumia-nitu.github.io/peggy-wallet/

> The smart contract file keeps its original name, `contracts/src/GuardianWallet.sol`, because the 28 recorded transaction hashes depend on the compiled bytecode. Renaming it would change every hash.

## Results (reproducible, local EVM)

| | Peggy Wallet | Off-chain checks only | Plain AI hot wallet |
|---|---|---|---|
| Attacks that succeed (20 attacks) | **0%** | 45% | 80% |
| Unauthorised outflow (tUSD) | **0** | 47,470 | 58,310 |
| Legitimate tasks completed | **5/5** | 5/5 | 5/5 |

- **85/85** prohibited actions from a deliberately faulty AI rejected **by the contract alone**; **30/30** legitimate actions accepted (0 false blocks).
- **Attack playground:** 20/20 attacks blocked with the *expected* custom error, 6/6 legitimate transactions succeed, each on a fresh contract.
- **11/11** transaction-tampering cases caught by intent verification before signing in the recorded run, plus a 12th (hidden token allowance) in the website (recipient, amount, allowance, function, network, value, gas, slippage, invoice…).
- **8/8** failure-injection cases end with **no duplicate payment** and a truthful status.
- **5/5** log-tampering attempts detected; **9/9** secret-management checks pass.
- **31/31** contract tests (unit, fuzz with 1,000 runs, invariants with 12,288 random calls).
- **Replay is bit-for-bit identical:** 28 transaction hashes match the committed manifest.
- **15-configuration ablation study**, and **6 limitations demonstrated on-chain** with a worst-case loss bound.

What is real and what is simulated is labelled everywhere: **RECORDED RUN** (the real contract on a local EVM, reproducible), **SIMULATED** (the in-browser mirror with test tokens), **ON-CHAIN** (public Sepolia, only after you run `python -m gwallet testnet` and load the evidence file). No real money moves.

## Website

Two builds of the same site come from `web/src/`:

| Build | Path | Use |
|---|---|---|
| Standard multi-file website | `index.html` + `assets/` at the repository root (served by GitHub Pages); `web/build.py` also writes a copy to `site/` | Host this |
| Single file | `web/dist/peggy-wallet.html` | Claude artifact, e-mail attachment, offline |

Rebuild after re-running the suites: `python3 web/build.py`.

| Screen | What it proves |
|---|---|
| Security timeline | Every proposal, check, approval, block and confirmation, labelled LOCAL / RECORDED / ON-CHAIN. |
| Ask the agent + hijacked-AI switch | The switch skips the Scam Shield and intent check so you can watch the contract alone refuse the attacker. |
| Intent check | Requested action next to the actual call: token, recipient, amount, allowances, function, network, and the simulated state change. |
| Contract console | **Bypass the website:** send any call with any key straight to the contract. The contract still decides. |
| Attack playground | 26 cases, expected vs actual, each on a fresh contract. |
| Revoke & recover | Stolen key cannot unpause, extend itself or add guardians; one guardian revokes; recovery waits for the 24-hour timelock. Each step shows the receipt and the state diff. |
| Policy vault | Deterministic risk tiers (automatic, delay, approval + wait, admin, not allowed). |
| Security log | Re-verifies all 77 records' SHA-256 links and the Merkle root stored on-chain by `anchorAudit`. |
| Test evidence | The mirror reproduces all **28/28** recorded outcomes of the real contract. |

Guided demo: press **Watch the guided demo** or open `#tour` (25 captioned steps; play/pause, ←/→, Esc). Screen-record it for the demo video. Languages: English, 简体中文, 日本語, বাংলা. Real AI (Claude inside the artifact, or your own key held in tab memory only) and real market data (Blockscout, open.er-api.com; dated snapshot built in, bounds-checked live values replace it).

## Accounts and sign-in

| Method | How it works |
|---|---|
| Email + password (server mode) | `python3 -m server` serves the site with real accounts: SQLite, PBKDF2-SHA-256 (600,000 iterations, per-user salt), HttpOnly SameSite=Strict session cookie (only its hash is stored), CSRF header, rate limiting and lockout, generic errors, single-use expiring reset links (printed to the console; no mail server), CSP and security headers. |
| Email + password (device mode) | When the site is opened without the server (GitHub Pages, artifact), accounts live in this browser: WebCrypto PBKDF2 (310,000 iterations), lockout after 5 failures. Clearly labelled as device-only. |
| Sign-In with Ethereum | Connect MetaMask (or any EIP-1193 wallet) and sign an EIP-4361 message. The signature is verified in the browser with ethers.js; no transaction, no gas. |
| Guest demo | Explore everything without an account. |

Signed-in users get a personal dashboard (their connected wallet, network and balance), account settings, password change, data export and account deletion.

```
python3 -m server --port 8000          # http://127.0.0.1:8000
python3 -m unittest server.test_server # 8 end-to-end account tests
node --test tests/web/*.test.mjs       # 10 website logic tests (mirror conformance, playground, tiers, log)
```

## Repository structure

```
contracts/      GuardianWallet.sol, Foundry tests (unit, fuzz, invariant)
gwallet/        Python agent, executor, sentinel, evaluation suites, testnet runner
scenarios/      committed replay manifest
outputs/        recorded evidence (results.json, security_log.jsonl, contract tests)
server/         accounts server (Python standard library only)
web/src/        website source;  web/build.py builds site/ and web/dist/
tests/          Python unit tests; tests/web/ JavaScript tests
docs/           design notes
```

## Quick start

1. **Install Foundry:**
   ```
   curl -L https://foundry.paradigm.xyz | bash
   foundryup
   ```
   On Windows, use WSL (Ubuntu).
2. **Run everything** (Python 3.9+, no pip packages needed):
   ```
   python3 -m gwallet
   ```
   This takes about a minute and writes `outputs/dashboard.html`.
3. **Other commands:**
   ```
   python3 -m gwallet live            # live risk dashboard at http://127.0.0.1:8800 while the demo plays
   python3 -m gwallet verify-replay   # judges: re-run every scenario and compare every tx hash
   python3 -m gwallet contract-tests  # forge unit + fuzz + invariant tests
   python3 -m gwallet secrets         # secure-configuration checks
   python3 -m gwallet testnet         # real Sepolia transaction hashes (see below)
   python3 -m unittest discover -s tests -v
   ```

## Features

**On-chain enforcement (smart contract)**
1. AI session key with expiry, revocable by one guardian or the sentinel
2. Per-payment, per-payee and daily caps
3. Large payments: the AI only proposes; M-of-N guardians approve, then a veto window
4. Payee allowlist with activation delay and single-guardian veto
5. Network and address validation: token, wallet, pool, agent and sentinel can never be payees
6. Replay and duplicate-transaction protection (each invoice pays once)
7. On-chain gas-price cap for the agent (anti gas-griefing)
8. Guarded asset conversion: slippage floor, price-impact cap, reference-price band (anti-manipulation), per-swap cap
9. Time-locked sensitive actions: 24-hour timelock on every risk-increasing admin change, vetoable by one guardian; unpause is exempt for fast recovery
10. Kill switch: one guardian or the sentinel pauses; unpausing needs all guardians
11. Decision receipts: hash of the AI's reasoning stored with every payment and conversion
12. Approvals count only current guardians

**Agent architecture**
13. Role-based components: Planner (no key), Executor (agent key, verified intents only), Sentinel monitor (pause/revoke only), Reconciler (read-only)
14. Transaction intent verification: recipient, asset, amount, network, contract, function, value, invoice binding and slippage all checked from the raw bytes before signing
15. Human-readable transaction explainer: what it does, what moves, what permissions change, the risk and why
16. Gas budget and preflight checks
17. Idempotent executor with a write-ahead journal: retries, timeouts and crashes never double-pay
18. Truthful transaction state tracking (PREPARED → VERIFIED → SUBMITTED → CONFIRMED, PENDING, REJECTED, BLOCKED)
19. Sentinel auto-pause and revoke on attack signals; alerts for new payees, admin changes and approvals
20. Scam Shield: prompt injection, look-alike names, address swaps, pressure language, duplicates
21. Conflicting-instruction handling and anti-structuring
22. Treasury runway (asset management) and explanations in English and Bangla

**Security engineering and evidence**
23. Tamper-evident security log with on-chain Merkle anchoring and reconciliation
24. Secure configuration and secret management (encrypted keystore, no secrets on command lines, redaction, mainnet refusal, role separation, permission checks, secret scan)
25. Policy-bypass resistance suite (20 attacks)
26. Independent policy verification with a faulty AI (85 prohibited recommendations)
27. Failure-injection testing (8 faults)
28. Reproducible demo environment with a committed manifest
29. Ablation study (15 configurations)
30. Failure and limitation disclosure with a worst-case loss bound, plus the live risk dashboard

**Added for the final round**
31. Contract console: direct calls that bypass the website and the AI
32. Adversarial testing playground: expected vs actual, attacks blocked and legitimate transactions wrongly blocked
33. Revocation and recovery drill with receipts and state proofs
34. Live security event timeline with LOCAL / RECORDED / ON-CHAIN origin labels
35. Risk-adaptive authorization with deterministic tiers
36. Accounts: email + password, Sign-In with Ethereum, guest demo, personal dashboard

## Public testnet

Create keystore accounts with `cast wallet import gw-parent --interactive`, then the same for `gw-student` and `gw-agent`. Save the keystore password in `~/.gw-pass` (`chmod 600`), fund the accounts with Sepolia ETH, copy `.env.example` to `.env` (`chmod 600`) and run `python3 -m gwallet testnet`. Explorer links for successful **and rejected** transactions go to `outputs/testnet_evidence.json` and into the dashboard.

> The testnet path could not be run where this was built (no Sepolia access). Run it early and fix any issues before the deadline.

## Honest scope

Test tokens and a demo pool, not real assets. Not audited and not formally verified. The limitations the dashboard demonstrates are real and are part of the submission.

MIT licensed. Uses OpenZeppelin Contracts (MIT) and forge-std (MIT/Apache-2.0).
