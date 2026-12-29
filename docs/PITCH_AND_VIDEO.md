# Pitch (10 minutes) and demo video (5 minutes)

## Deck: 11 slides

1. **Title.** Peggy Wallet: the AI wallet a hijacked AI still can't rob.
2. **The fear.** Everyone wants AI agents that pay for us. Nobody trusts them with money, because an AI can be fooled by one line hidden in a PDF.
3. **Our answer.** "The AI proposes, the contract disposes." Show the asymmetric-authority triangle: safer needs one guardian, riskier needs all, the AI needs no one only for small, verified bills.
4. **Use case.** A student abroad: tuition, hostel and rent paid by an agent, with parents as guardians.
5. **Architecture.** The diagram from the technical documentation.
6. **Live demo** (or video): scenes 2–5.
7. **Independent verification.** A faulty AI makes 85 wrong recommendations and the contract rejects all 85. Then show intent verification catching a tampered transaction builder. Show a rejected transaction hash on the explorer.
8. **Ablation.** Chart: 0% → 45% → 80% attack success as protections are removed. Say: "Each layer earns its place."
9. **Honesty slide.** What we don't stop (L1–L6) and the worst-case loss bound. Judges trust teams that measure their own weaknesses.
10. **Reproducibility.** "Run one command; get the same 28 transaction hashes we got." Show the live dashboard. Add the testnet links.
11. **Business and roadmap.** Free for families; universities pay for guaranteed, fraud-free collection; licensed wallet providers license the policy vault. Roadmap: real stablecoin, a third guardian (2-of-3), rolling window, an audit.

## Video script (≤ 5:00)

| Time | Show | Say |
|---|---|---|
| 0:00 | Title | One-line promise |
| 0:20 | Scene 1 | Limits and guardians in one breath |
| 0:45 | Scene 2 | Small bill paid alone; tuition needs both guardians and a wait; early execute rejected on-chain |
| 1:45 | Scene 3 | Fake invoice refused; then "even if the AI is fooled" → contract rejections with tx hashes |
| 2:45 | Scene 4 | Stolen AI key: every escalation rejected; student pauses; parent alone can't unpause |
| 3:30 | Scene 5 | Stolen parent phone adds a payee; student vetoes inside 24h |
| 4:00 | Scene 6 + dashboard | Tamper tests detected; ablation chart; `verify-replay` says IDENTICAL |
| 4:40 | Limitations + close | "Here is exactly what we can't stop, and the most it can cost." |
