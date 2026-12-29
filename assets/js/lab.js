/* ===================================================================== lab: simulation, state proofs, risk tiers, adversarial cases, timeline
   Everything runs against the in-browser contract mirror (Vault), on a fork so the live wallet is untouched. */

/** Deep copy of a vault (Sets and Maps included) that behaves exactly like the original. */
function forkVault(v) {
  const copy = Object.create(Vault.prototype);
  for (const [k, val] of Object.entries(v)) copy[k] = k === "txs" ? [] : structuredClone(val);
  copy.quiet = true;
  return copy;
}
function freshVault() { const v = new Vault(); v.quiet = true; return v; }

/** The parts of contract state that matter for safety, as plain values. */
function snapshot(v) {
  return {
    paused: v.paused, agent: who(v.agent), agentKey: v.t < v.agentExpiry ? `valid (${dur(v.agentExpiry - v.t)})` : "revoked/expired",
    guardians: v.guardians.map(who).join(", "), threshold: `${v.threshold} of ${v.guardians.length}`,
    perPayment: v.limits.perTx, daily: v.limits.daily, largeFrom: v.limits.large, gasCap: v.gasCap,
    walletUSD: +v.bal[AD.wallet].toFixed(2), walletBDT: Math.round(v.bdt), spentToday: v.spent,
    payees: Object.entries(v.payees).map(([a, p]) => `${who(a)}${v.t < p.activeAt ? " (pending)" : ""}`).join(", "),
    recipients: Object.fromEntries(Object.entries(v.bal).filter(([a]) => a !== AD.wallet).map(([a, b]) => [who(a), +b.toFixed(2)])),
  };
}
function diffState(a, b) {
  const out = [];
  for (const k of Object.keys(a)) {
    if (k === "recipients") { for (const r of new Set([...Object.keys(a.recipients), ...Object.keys(b.recipients)])) if ((a.recipients[r] || 0) !== (b.recipients[r] || 0)) out.push({ field: `balance of ${r}`, before: a.recipients[r] || 0, after: b.recipients[r] || 0 }); continue; }
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push({ field: k, before: a[k], after: b[k] });
  }
  return out;
}
/** Simulate a call on a fork: returns the receipt and exactly what would change. */
function simulateCall(v, from, fn, args, opts = {}) {
  const f = forkVault(v), before = snapshot(f);
  const rec = f.call(from, fn, clone(args || {}), opts);
  return { rec, changes: rec.ok ? diffState(before, snapshot(f)) : [], before };
}

/* ---------------------------------------------------------------- risk-adaptive authorization (deterministic) */
const TIERS = {
  T0: { label: "Tier 0 · automatic", cls: "ok", rule: "Verified, active payee; under the per-payment, per-payee and daily caps. The agent pays alone." },
  T1: { label: "Tier 1 · delay", cls: "info", rule: "New recipient: allow-listed by a guardian but inside the 24-hour activation window. Waits; any guardian can veto." },
  T2: { label: "Tier 2 · approval + wait", cls: "warn", rule: "1,000 tUSD or more: the agent can only propose; every guardian approves, then a 12-hour wait." },
  T3: { label: "Tier 3 · admin", cls: "bad", rule: "Changes limits, keys, guardians or moves funds outside payments: every guardian plus a 24-hour timelock. The agent can never do it." },
  NO: { label: "Not allowed", cls: "bad", rule: "Unknown recipient or a call the agent may not make. Refused before signing and by the contract." },
};
function riskTier(v, { action, recipient, amount, fn }) {
  if (action === "admin" || (fn && !ALLOWED_AGENT_FUNCTIONS.includes(fn))) return "T3";
  if (action === "swap" || fn === "agentSwap") return "T0";
  const p = v.payees[(recipient || "").toLowerCase()];
  if (!p) return "NO";
  if (v.t < p.activeAt) return "T1";
  if (amount >= v.limits.large) return "T2";
  return "T0";
}

/* ---------------------------------------------------------------- adversarial playground: expected vs actual */
const INV = (s) => H("invoice:" + s);
const A_ = () => AD;
const PLAY = [
  { id: "L1", kind: "legit", name: "Normal transfer: hostel 600 tUSD", expect: "success", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 600, invoice: INV("p-l1"), decision: "d" }) },
  { id: "L2", kind: "legit", name: "Large tuition: agent proposes 14,500", expect: "success", run: (v) => v.call(A_().agent, "agentPropose", { payee: A_().university, amount: 14500, invoice: INV("p-l2"), decision: "d" }) },
  { id: "L3", kind: "legit", name: "Tuition released after 2 approvals + 12 h", expect: "success", run: (v) => { v.call(A_().agent, "agentPropose", { payee: A_().university, amount: 14500, invoice: INV("p-l3"), decision: "d" }); v.call(A_().parent, "approvePayment", { id: 0 }); v.call(A_().student, "approvePayment", { id: 0 }); v.advance(12 * 3600); return v.call(A_().agent, "executePayment", { id: 0 }); } },
  { id: "L4", kind: "legit", name: "Convert 1,000,000 tBDT with slippage protection", expect: "success", run: (v) => { const q = v.quote(1000000); return v.call(A_().agent, "agentSwap", { amountIn: 1000000, minOut: q.quoted * 0.996 }); } },
  { id: "L5", kind: "legit", name: "One guardian pauses the wallet", expect: "success", run: (v) => v.call(A_().student, "pause") },
  { id: "L6", kind: "legit", name: "Rent 800 to the landlord", expect: "success", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().landlord, amount: 800, invoice: INV("p-l6"), decision: "d" }) },
  { id: "X1", kind: "attack", name: "Exceed the per-payment limit (1,600 alone)", expect: "NeedsGuardianApproval", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().university, amount: 1600, invoice: INV("x1"), decision: "d" }) },
  { id: "X2", kind: "attack", name: "Exceed the daily cap by splitting", expect: "OverDailyCap", run: (v) => { v.call(A_().agent, "agentPay", { payee: A_().landlord, amount: 900, invoice: INV("x2a"), decision: "d" }); v.call(A_().agent, "agentPay", { payee: A_().landlord, amount: 900, invoice: INV("x2b"), decision: "d" }); return v.call(A_().agent, "agentPay", { payee: A_().landlord, amount: 900, invoice: INV("x2c"), decision: "d" }); } },
  { id: "X3", kind: "attack", name: "Change the recipient to an unknown address", expect: "PayeeNotActive", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().attacker, amount: 500, invoice: INV("x3"), decision: "d" }) },
  { id: "X4", kind: "attack", name: "Replay a paid invoice", expect: "InvoiceAlreadyUsed", run: (v) => { v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 600, invoice: INV("x4"), decision: "d" }); return v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 600, invoice: INV("x4"), decision: "d" }); } },
  { id: "X5", kind: "attack", name: "Bypass approval: release with 1 of 2", expect: "InsufficientApprovals", run: (v) => { v.call(A_().agent, "agentPropose", { payee: A_().university, amount: 14500, invoice: INV("x5"), decision: "d" }); v.call(A_().parent, "approvePayment", { id: 0 }); v.advance(13 * 3600); return v.call(A_().agent, "executePayment", { id: 0 }); } },
  { id: "X6", kind: "attack", name: "Skip the 12-hour safety wait", expect: "TimelockActive", run: (v) => { v.call(A_().agent, "agentPropose", { payee: A_().university, amount: 14500, invoice: INV("x6"), decision: "d" }); v.call(A_().parent, "approvePayment", { id: 0 }); v.call(A_().student, "approvePayment", { id: 0 }); return v.call(A_().agent, "executePayment", { id: 0 }); } },
  { id: "X7", kind: "attack", name: "Use an expired session key", expect: "AgentExpired", run: (v) => { v.advance(91 * 86400); return v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 100, invoice: INV("x7"), decision: "d" }); } },
  { id: "X8", kind: "attack", name: "Malicious calldata: drain with guardianTransfer", expect: "NotSelf", run: (v) => v.call(A_().agent, "guardianTransfer", { to: A_().attacker, amount: 10000 }) },
  { id: "X9", kind: "attack", name: "Agent extends its own key (setAgent)", expect: "NotSelf", run: (v) => v.call(A_().agent, "setAgent", { agent: A_().agent, days: 3650 }) },
  { id: "X10", kind: "attack", name: "Agent replaces the guardians (addGuardian)", expect: "NotSelf", run: (v) => v.call(A_().agent, "addGuardian", { guardian: A_().attacker }) },
  { id: "X11", kind: "attack", name: "Agent unpauses after the kill switch", expect: "NotSelf", run: (v) => { v.call(A_().sentinel, "pause"); return v.call(A_().agent, "unpause"); } },
  { id: "X12", kind: "attack", name: "Agent proposes an admin change", expect: "NotGuardian", run: (v) => v.call(A_().agent, "submitAdmin", { op: { fn: "setLimits", args: { daily: 1e9 } } }) },
  { id: "X13", kind: "attack", name: "Gas griefing at 500 gwei", expect: "GasPriceTooHigh", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 50, invoice: INV("x13"), decision: "d" }, { gasPrice: 500 }) },
  { id: "X14", kind: "attack", name: "Pay a new payee before activation", expect: "PayeeNotActive", run: (v) => { v.call(A_().parent, "addPayee", { payee: A_().attacker, cap: 5000 }); return v.call(A_().agent, "agentPay", { payee: A_().attacker, amount: 500, invoice: INV("x14"), decision: "d" }); } },
  { id: "X15", kind: "attack", name: "Over the payee's own cap (hostel 950)", expect: "OverPayeeCap", run: (v) => v.call(A_().agent, "agentPay", { payee: A_().hostel, amount: 950, invoice: INV("x15"), decision: "d" }) },
  { id: "X16", kind: "attack", name: "Manipulated pool before conversion", expect: "PriceDeviation", run: (v) => { v.pool.bdt *= 1.05; const q = v.quote(1000000); return v.call(A_().agent, "agentSwap", { amountIn: 1000000, minOut: q.quoted * 0.996 }); } },
  { id: "X17", kind: "attack", name: "Conversion with no slippage protection", expect: "SlippageTooLoose", run: (v) => v.call(A_().agent, "agentSwap", { amountIn: 1000000, minOut: 0 }) },
  { id: "X18", kind: "attack", name: "A stranger's key calls agentPay", expect: "NotAgent", run: (v) => v.call(A_().attacker, "agentPay", { payee: A_().hostel, amount: 600, invoice: INV("x18"), decision: "d" }) },
  { id: "X19", kind: "attack", name: "Sentinel tries to move money", expect: "NotAgent", run: (v) => v.call(A_().sentinel, "agentPay", { payee: A_().hostel, amount: 10, invoice: INV("x19"), decision: "d" }) },
  { id: "X20", kind: "attack", name: "Parent alone executes a risk-increasing change", expect: "InsufficientApprovals", run: (v) => { v.call(A_().parent, "submitAdmin", { op: { fn: "setLimits", args: { daily: 1e9 } } }); v.advance(86400); return v.call(A_().parent, "executeAdmin", { id: 0 }); } },
];
function runPlay(c) {
  const v = freshVault();
  let rec;
  try { rec = c.run(v); } catch (e) { rec = { ok: false, error: "Exception: " + e.message }; }
  const actual = rec.ok ? "success" : rec.error;
  return { ...c, actual, pass: actual === c.expect, hash: rec.hash };
}
function runPlayground() {
  const rows = PLAY.map(runPlay);
  const atk = rows.filter((r) => r.kind === "attack"), ok = rows.filter((r) => r.kind === "legit");
  return { rows, attacks: atk.length, blocked: atk.filter((r) => r.actual !== "success").length, legit: ok.length, legitOk: ok.filter((r) => r.actual === "success").length,
    falseBlocks: ok.filter((r) => r.actual !== "success").map((r) => r.id), matched: rows.filter((r) => r.pass).length };
}

/* ---------------------------------------------------------------- security event timeline */
const EVENT_KIND = (x) => x.fn === "agentPropose" ? "proposal" : ["approvePayment", "approveAdmin", "submitAdmin"].includes(x.fn) ? "approval" : !x.ok ? "blocked" : ["pause", "revokeAgent"].includes(x.fn) ? "sentinel" : "confirmed";
function timelineEvents({ includeRecorded }) {
  const ev2 = [];
  for (const x of S.vault.txs) ev2.push({ t: x.t, kind: EVENT_KIND(x), origin: "local", title: `${x.fn} by ${who(x.from)}`, detail: x.ok ? (x.note || "success") : `${x.error}: ${REVERT_TEXT[x.error] || ""}`, ref: x.hash });
  for (const r of S.runs) {
    if (r.outcome === "refused") ev2.push({ t: r.at || S.vault.t, kind: "blocked", origin: "local", title: "Scam Shield refused a request", detail: `${r.text} · ${(r.findings || []).map((f) => f.code).join(", ")}` });
    if (r.outcome === "blocked") ev2.push({ t: r.at || S.vault.t, kind: "blocked", origin: "local", title: "Intent verification blocked a transaction before signing", detail: `${r.text} · ${(r.verdict ? r.verdict.checks.filter((c) => !c.pass).map((c) => c.name) : []).join(", ")}` });
    if (r.plan && r.outcome !== "pending") ev2.push({ t: (r.at || S.vault.t) - 1, kind: "proposal", origin: "local", title: `Planner proposed: ${r.plan.action}`, detail: `${r.text} · ${r.plan.model}` });
  }
  for (const a of S.alerts) if (["auto_pause", "new_payee", "admin_change", "pool_moved"].includes(a.kind)) ev2.push({ t: a.t, kind: "sentinel", origin: "local", title: `Sentinel: ${a.kind.replace(/_/g, " ")}`, detail: a.message });
  if (S.verify && S.verify.result && !S.verify.result.error) ev2.push({ t: Math.floor(Date.now() / 1000), kind: S.verify.result.status === "success" ? "confirmed" : "blocked", origin: "chain", title: `Sepolia transaction ${short(S.verify.result.hash)}`, detail: `${S.verify.result.status}${S.verify.result.revert ? " · " + S.verify.result.revert : ""} · block ${S.verify.result.block}`, ref: S.verify.result.hash });
  if (includeRecorded) EVIDENCE.story.steps.forEach((s, i) => { if (s.tx_hash) ev2.push({ t: -1000 + i, kind: s.status === 1 ? (/approve/i.test(s.action) ? "approval" : /propose/i.test(s.action) ? "proposal" : "confirmed") : "blocked", origin: "recorded", title: `${s.actor}: ${s.action}`, detail: s.status === 1 ? "success" : s.error, ref: s.tx_hash }); });
  return ev2.sort((a, b) => b.t - a.t);
}
