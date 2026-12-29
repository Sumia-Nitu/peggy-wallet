/* ===================================================================== ui: state and hand-built charts */
const S = {
  lang: store.get("lang", "en"),
  vault: new Vault(),
  alerts: [],
  runs: [],                 // agent pipeline runs, newest first
  hijacked: false,          // "hijacked AI" mode: skips the off-chain layers so only the contract decides
  tamper: "",
  sentinelOn: true,
  paidInvoices: new Set(["INV-H-0101"]),
  actor: "parent",
  swap: { amountIn: 1000000, slip: 0.4, manip: 0 },
  exec: { fault: "lost", result: null },
  intentCase: "recipient",
  log: { tamperKind: "", result: null },
  loss: { daily: 2000, hours: 48 },
  verify: { hash: "", result: null, busy: false, file: null },
};
function seedVault() {
  const v = S.vault;
  v.quiet = true;
  v.call(AD.agent, "agentPay", { payee: AD.hostel, amount: 600, invoice: H("invoice:INV-H-0101"), decision: H("seed1") });
  v.quiet = false;
  alertPush("info", "Wallet deployed: 2-of-2 guardians (parent + student), agent key valid 90 days, sentinel active.", "info");
}

/* horizontal bars: rows [{label, value, note, cls}] */
function barsH(rows, { max, unit = "", w = 640, logScale = false } = {}) {
  const top = max || Math.max(1, ...rows.map((r) => r.value));
  const scale = (v) => logScale ? (v <= 0 ? 0 : Math.log10(1 + v) / Math.log10(1 + top)) : v / top;
  return `<div class="bars" role="img" aria-label="Bar chart">${rows.map((r) => `<div class="bar-row">
    <span class="bar-l">${esc(r.label)}</span>
    <span class="bar-t"><i class="${r.cls || ""}" style="width:${(scale(r.value) * 100).toFixed(2)}%"></i></span>
    <span class="bar-v tnum">${r.text != null ? esc(r.text) : fmt(r.value) + unit}</span></div>`).join("")}</div>`;
}
function meter(p, cls = "") { return `<div class="meter ${cls}"><i style="width:${clamp(p * 100, 0, 100).toFixed(1)}%"></i></div>`; }
const pill = (txt, cls = "plain") => `<span class="pill ${cls}">${esc(txt)}</span>`;
const okPill = (ok, yes = "pass", no = "fail") => ok ? pill(yes, "ok") : pill(no, "bad");
const clockText = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const dur = (s) => s <= 0 ? "now" : s >= 86400 ? `${(s / 86400).toFixed(s % 86400 ? 1 : 0)} d` : s >= 3600 ? `${Math.ceil(s / 3600)} h` : `${Math.ceil(s / 60)} min`;
