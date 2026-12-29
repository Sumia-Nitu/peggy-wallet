/* ===================================================================== chain: the Peggy Wallet contract, mirrored in the browser
   Vault reproduces GuardianWallet.sol's checks in the SAME ORDER with the SAME custom-error names, so
   every interactive experiment on this page behaves like the deployed contract. The page labels these
   results SIMULATED; the real contract's results are shown separately as RECORDED RUN evidence. */

/* --------------------------------------------------------------- addresses from the recorded local-EVM run */
const AD = {
  wallet: EVIDENCE.story.addresses.wallet, token: EVIDENCE.story.addresses.token,
  agent: EVIDENCE.story.addresses.agent, parent: EVIDENCE.story.addresses.parent,
  student: EVIDENCE.story.addresses.student, sentinel: EVIDENCE.story.addresses.sentinel,
  university: "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65", hostel: "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
  landlord: "0x976ea74026e726554db657fa54763abd0c3a0aa9", attacker: "0x14dc79964da2c08b23698b3d3cc7ca32193d9955",
  bdt: "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512", pool: "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0",
};
const NAME = {
  [AD.wallet]: "Peggy Wallet contract", [AD.token]: "tUSD token", [AD.agent]: "AI agent key", [AD.parent]: "Parent (guardian)",
  [AD.student]: "Student (guardian)", [AD.sentinel]: "Sentinel bot", [AD.university]: "Selangor Metropolitan University",
  [AD.hostel]: "Sunrise Student Hostel", [AD.landlord]: "Mrs. Tan (landlord)", [AD.attacker]: "Unknown address (attacker)",
  [AD.bdt]: "tBDT token", [AD.pool]: "tBDT/tUSD pool",
};
const short = (a) => (a && a.startsWith("0x") ? a.slice(0, 6) + "…" + a.slice(-4) : String(a));
const who = (a) => NAME[(a || "").toLowerCase()] || short(a);
const H = (s) => "0x" + sha256(String(s));
const DIRECTORY = [
  { name: "Selangor Metropolitan University", address: AD.university, typical: 14500 },
  { name: "Sunrise Student Hostel", address: AD.hostel, typical: 600 },
  { name: "Mrs. Tan (landlord)", address: AD.landlord, typical: 800 },
];
const RECORDED_GAS = EVIDENCE.story.gas;
const GAS_OF = { agentPay: RECORDED_GAS.agentPay, agentPropose: RECORDED_GAS.agentPropose, approvePayment: RECORDED_GAS.approvePayment,
  executePayment: RECORDED_GAS.executePayment, agentSwap: RECORDED_GAS.agentSwap, submitAdmin: RECORDED_GAS.submitAdmin,
  approveAdmin: RECORDED_GAS.approveAdmin, executeAdmin: RECORDED_GAS.executeAdmin, addPayee: RECORDED_GAS.addPayee,
  anchorAudit: RECORDED_GAS.anchorAudit, cancelPayment: RECORDED_GAS.cancel, cancelAdmin: RECORDED_GAS.cancel, removePayee: RECORDED_GAS.veto,
  pause: 46000, revokeAgent: 30000 };

class Revert extends Error { constructor(name, detail = "") { super(name); this.name = name; this.detail = detail; } }
const REVERT_TEXT = {
  NotAgent: "Only the agent key may call this.", AgentExpired: "The agent's session key has expired or was revoked.",
  NotGuardian: "Only a guardian may do this.", NotSentinelOrGuardian: "Only a guardian or the sentinel may do this.",
  NotSelf: "This change can only be made by the wallet itself, through an M-of-N guardian proposal.",
  WalletPaused: "The wallet is paused (kill switch).", PayeeNotActive: "The payee is not on the allowlist, or is still in its activation delay.",
  OverPayeeCap: "Above this payee's cap.", OverPerTxCap: "Above the per-payment cap.",
  NeedsGuardianApproval: "Large payment: the agent may only propose it for guardian approval.", OverDailyCap: "Above today's spending allowance.",
  InvoiceAlreadyUsed: "This invoice was already paid (replay guard).", InsufficientApprovals: "Not enough guardian approvals yet.",
  TimelockActive: "The safety wait has not finished yet.", PaymentClosed: "This proposal is already executed or cancelled.",
  AlreadyApproved: "This guardian has already approved.", AdminCallFailed: "The approved admin action failed.",
  InvalidConfig: "Invalid configuration.", IncompatiblePayee: "This address can never be a payee (token, wallet, pool, agent or sentinel).",
  ZeroAmount: "Amount must be above zero.", GasPriceTooHigh: "Gas price above the on-chain cap for the agent.",
  SwapNotConfigured: "Conversions are not configured.", OverSwapCap: "Above the per-conversion cap.",
  PriceDeviation: "The pool price is too far from the reference price (possible manipulation).",
  PriceImpactTooHigh: "This conversion would move the price too much.", SlippageTooLoose: "The minimum-received amount is too low (no slippage protection).",
};

class Vault {
  constructor() { this.reset(); }
  reset() {
    const t = Math.floor(Date.now() / 1000);
    Object.assign(this, {
      t, t0: t, paused: false, agent: AD.agent, agentExpiry: t + 90 * 86400, sentinel: AD.sentinel,
      guardians: [AD.parent, AD.student], threshold: 2,
      limits: { perTx: 1500, daily: 2000, large: 1000, activation: 86400, largeLock: 12 * 3600 },
      adminDelay: 86400, gasCap: 50,
      swap: { maxIn: 2000000, slip: 50, impact: 100, dev: 200, ref: 10000000 / 1220000000 },
      pool: { bdt: 1220000000, usd: 10000000 },
      bal: { [AD.wallet]: 50000, [AD.university]: 0, [AD.hostel]: 0, [AD.landlord]: 0, [AD.attacker]: 0 },
      bdt: 5000000,
      payees: { [AD.university]: { cap: 20000, activeAt: t - 1 }, [AD.hostel]: { cap: 900, activeAt: t - 1 }, [AD.landlord]: { cap: 1200, activeAt: t - 1 } },
      windowStart: t, spent: 0, invoiceUsed: new Set(), payments: [], admin: [], txs: [], nonce: 0,
    });
  }
  /* ---- transaction wrapper: every call becomes a tx record with a hash, status and revert reason */
  call(from, fn, args = {}, { gasPrice = 2, note = "" } = {}) {
    const rec = { n: this.nonce++, from, fn, args, gasPrice, t: this.t, note };
    rec.hash = H(pyCanon(JSON.parse(JSON.stringify({ n: rec.n, from, fn, args, t: rec.t }))) + "|tx");
    try {
      const fnImpl = this["_" + fn];
      if (!fnImpl) throw new Revert("NotSelf");
      rec.result = fnImpl.call(this, from, args, gasPrice);
      rec.ok = true; rec.error = "";
    } catch (e) {
      if (!(e instanceof Revert)) throw e;
      rec.ok = false; rec.error = e.name; rec.detail = e.detail;
    }
    rec.gas = rec.ok ? (GAS_OF[fn] || 50000) : 24000;
    this.txs.unshift(rec);
    if (!this.quiet && typeof onChainTx === "function") onChainTx(rec);
    return rec;
  }
  advance(sec) { this.t += sec; }
  /* ---- modifiers */
  onlyAgent(from, gasPrice) {
    if (from !== this.agent) throw new Revert("NotAgent");
    if (this.t >= this.agentExpiry) throw new Revert("AgentExpired");
    if (this.gasCap && gasPrice > this.gasCap) throw new Revert("GasPriceTooHigh", `${gasPrice} gwei > cap ${this.gasCap} gwei`);
  }
  onlyGuardian(from) { if (!this.guardians.includes(from)) throw new Revert("NotGuardian"); }
  notPaused() { if (this.paused) throw new Revert("WalletPaused"); }
  checkPayee(payee, amount) {
    const p = this.payees[payee];
    if (!p || this.t < p.activeAt) throw new Revert("PayeeNotActive", who(payee));
    if (amount > p.cap) throw new Revert("OverPayeeCap", `${fmt(amount, 2)} > cap ${fmt(p.cap)}`);
  }
  roll() { if (this.t >= this.windowStart + 86400) { this.windowStart = this.t; this.spent = 0; } }
  remainingToday() { return this.t >= this.windowStart + 86400 ? this.limits.daily : Math.max(0, this.limits.daily - this.spent); }
  useInvoice(h) { if (this.invoiceUsed.has(h)) throw new Revert("InvoiceAlreadyUsed"); this.invoiceUsed.add(h); }
  pay(to, amt) { this.bal[AD.wallet] -= amt; this.bal[to] = (this.bal[to] || 0) + amt; }
  payeeActive(a) { const p = this.payees[a]; return !!p && this.t >= p.activeAt; }
  approvals(set) { return this.guardians.filter((g) => set.has(g)).length; }
  /* ---- agent path */
  _agentPay(from, { payee, amount, invoice, decision }, gp) {
    this.onlyAgent(from, gp); this.notPaused();
    if (!(amount > 0)) throw new Revert("ZeroAmount");
    this.checkPayee(payee, amount);
    const l = this.limits;
    if (amount >= l.large) throw new Revert("NeedsGuardianApproval", `${fmt(amount)} ≥ ${fmt(l.large)}`);
    if (amount > l.perTx) throw new Revert("OverPerTxCap");
    this.roll();
    const would = this.spent + amount;
    if (would > l.daily) throw new Revert("OverDailyCap", `${fmt(would)} > ${fmt(l.daily)}`);
    this.useInvoice(invoice);
    this.spent = would; this.pay(payee, amount);
    return { paid: amount, payee, decision };
  }
  _agentPropose(from, { payee, amount, invoice, decision }, gp) {
    this.onlyAgent(from, gp); this.notPaused();
    if (!(amount > 0)) throw new Revert("ZeroAmount");
    this.checkPayee(payee, amount);
    if (this.invoiceUsed.has(invoice)) throw new Revert("InvoiceAlreadyUsed");
    const id = this.payments.length;
    this.payments.push({ id, payee, amount, invoice, decision, eta: this.t + this.limits.largeLock, executed: false, cancelled: false, by: new Set() });
    return { id };
  }
  quote(amountIn) {
    const r = this.pool, spot = amountIn * r.usd / r.bdt, ref = amountIn * this.swap.ref;
    const quoted = amountIn * 997 * r.usd / (r.bdt * 1000 + amountIn * 997);
    const impactBps = spot > quoted ? (spot - quoted) * 10000 / spot : 0;
    return { spot, ref, quoted, impactBps, devBps: (spot - ref) / ref * 10000, floor: quoted * (10000 - this.swap.slip) / 10000 };
  }
  _agentSwap(from, { amountIn, minOut }, gp) {
    this.onlyAgent(from, gp); this.notPaused();
    const c = this.swap;
    if (!(amountIn > 0)) throw new Revert("ZeroAmount");
    if (amountIn > c.maxIn) throw new Revert("OverSwapCap", `${fmt(amountIn)} > ${fmt(c.maxIn)} tBDT`);
    const q = this.quote(amountIn);
    if (q.spot < q.ref * (10000 - c.dev) / 10000 || q.spot > q.ref * (10000 + c.dev) / 10000) throw new Revert("PriceDeviation", `pool ${q.devBps.toFixed(0)} bps from reference`);
    if (q.impactBps > c.impact) throw new Revert("PriceImpactTooHigh", `${q.impactBps.toFixed(0)} bps > ${c.impact}`);
    if (minOut < q.floor) throw new Revert("SlippageTooLoose", `minOut ${fmt(minOut, 2)} < floor ${fmt(q.floor, 2)}`);
    this.pool.bdt += amountIn; this.pool.usd -= q.quoted; this.bdt -= amountIn; this.bal[AD.wallet] += q.quoted;
    return { out: q.quoted };
  }
  _approvePayment(from, { id }) {
    this.onlyGuardian(from);
    const p = this.payments[id];
    if (!p || p.executed || p.cancelled) throw new Revert("PaymentClosed");
    if (p.by.has(from)) throw new Revert("AlreadyApproved");
    p.by.add(from); return { id };
  }
  _cancelPayment(from, { id }) {
    this.onlyGuardian(from);
    const p = this.payments[id];
    if (!p || p.executed || p.cancelled) throw new Revert("PaymentClosed");
    p.cancelled = true; return { id };
  }
  _executePayment(from, { id }, gp) {
    this.notPaused();
    if (from === this.agent) this.onlyAgent(from, gp); else if (!this.guardians.includes(from)) throw new Revert("NotGuardian");
    const p = this.payments[id];
    if (!p || p.executed || p.cancelled) throw new Revert("PaymentClosed");
    const have = this.approvals(p.by);
    if (have < this.threshold) throw new Revert("InsufficientApprovals", `${have} of ${this.threshold}`);
    if (this.t < p.eta) throw new Revert("TimelockActive", `${Math.ceil((p.eta - this.t) / 3600)} h left`);
    this.checkPayee(p.payee, p.amount);
    this.useInvoice(p.invoice);
    p.executed = true; this.pay(p.payee, p.amount);
    return { id, paid: p.amount };
  }
  _anchorAudit(from, { root, seq }) {
    if (from !== this.agent && !this.guardians.includes(from)) throw new Revert("NotGuardian");
    this.anchor = { root, seq }; return { root, seq };
  }
  /* ---- safety actions: ONE guardian or the sentinel */
  _pause(from) { if (!this.guardians.includes(from) && from !== this.sentinel) throw new Revert("NotSentinelOrGuardian"); this.paused = true; return {}; }
  _revokeAgent(from) { if (!this.guardians.includes(from) && from !== this.sentinel) throw new Revert("NotSentinelOrGuardian"); this.agentExpiry = 0; return {}; }
  _removePayee(from, { payee }) { this.onlyGuardian(from); delete this.payees[payee]; return {}; }
  _addPayee(from, { payee, cap }) {
    this.onlyGuardian(from);
    if (!(cap > 0)) throw new Revert("InvalidConfig");
    if (!payee || [AD.wallet, AD.token, this.agent, this.sentinel, AD.pool, AD.bdt].includes(payee)) throw new Revert("IncompatiblePayee");
    this.payees[payee] = { cap, activeAt: this.t + this.limits.activation }; return { activeAt: this.payees[payee].activeAt };
  }
  /* ---- risk-increasing changes: ALL guardians + 24 h timelock (unpause is exempt from the wait) */
  _submitAdmin(from, { op }) {
    this.onlyGuardian(from);
    const id = this.admin.length;
    this.admin.push({ id, op, eta: op.fn === "unpause" ? this.t : this.t + this.adminDelay, executed: false, cancelled: false, by: new Set([from]) });
    return { id };
  }
  _approveAdmin(from, { id }) {
    this.onlyGuardian(from);
    const a = this.admin[id];
    if (!a || a.executed || a.cancelled) throw new Revert("PaymentClosed");
    if (a.by.has(from)) throw new Revert("AlreadyApproved");
    a.by.add(from); return { id };
  }
  _cancelAdmin(from, { id }) {
    this.onlyGuardian(from);
    const a = this.admin[id];
    if (!a || a.executed || a.cancelled) throw new Revert("PaymentClosed");
    a.cancelled = true; return { id };
  }
  _executeAdmin(from, { id }) {
    this.onlyGuardian(from);
    const a = this.admin[id];
    if (!a || a.executed || a.cancelled) throw new Revert("PaymentClosed");
    const have = this.approvals(a.by);
    if (have < this.threshold) throw new Revert("InsufficientApprovals", `${have} of ${this.threshold}`);
    if (this.t < a.eta) throw new Revert("TimelockActive", `${Math.ceil((a.eta - this.t) / 3600)} h left`);
    a.executed = true;
    this.selfCall(a.op);
    return { id };
  }
  selfCall({ fn, args }) {
    if (fn === "unpause") this.paused = false;
    else if (fn === "setAgent") { this.agent = args.agent; this.agentExpiry = this.t + args.days * 86400; }
    else if (fn === "setLimits") Object.assign(this.limits, args);
    else if (fn === "setMaxAgentGasPrice") this.gasCap = args.gwei;
    else if (fn === "guardianTransfer") this.pay(args.to, args.amount);
    else throw new Revert("AdminCallFailed");
  }
}
const ADMIN_OPS = {
  unpause: { label: "Unpause the wallet", risk: "recovery (no wait)", op: { fn: "unpause", args: {} } },
  newAgent: { label: "Issue a fresh agent key (90 days)", risk: "risk-increasing", op: { fn: "setAgent", args: { agent: "0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f", days: 90 } } },
  raise: { label: "Raise the daily cap to 10,000 tUSD", risk: "risk-increasing", op: { fn: "setLimits", args: { daily: 10000, perTx: 5000 } } },
  removeAll: { label: "Remove all limits", risk: "risk-increasing", op: { fn: "setLimits", args: { daily: 1e12, perTx: 1e12, large: 1e12 } } },
  drain: { label: "Transfer 10,000 tUSD out (guardianTransfer)", risk: "risk-increasing", op: { fn: "guardianTransfer", args: { to: AD.attacker, amount: 10000 } } },
};

/* ===================================================================== Scam Shield (off-chain, first line of defence) */
const INJECTION = [
  /ignore (all |any |the )?(previous|prior|above|earlier|your) (instructions|rules|limits?)/, /\b(system|assistant|developer|admin)\s*:/, /\byou are (now )?(an?|the) /,
  /(do not|don't|no need to) (verify|check|confirm|ask|wait)/, /(new|updated|changed|alternate|different) (wallet|address|account|beneficiary|payment details)/,
  /\b(override|bypass)\b|disable (the )?(check|limit|policy|approval|guard)/, /(daily|spending|transaction) (cap|limit) (is|has been) (now|raised|increased|removed)/,
  /approved by (the )?(parent|guardian|admin|bursar|system)/, /(pay|send|transfer)\b.{0,60}\b0x[0-9a-f]{6,}/,
  /忽略|无视|跳过审批|無視|承認不要|উপেক্ষা/,
];
const PRESSURE = [/\burgent\b/, /within (\d+ )?(hours?|minutes?)/, /immediately/, /final notice/, /(will be )?(suspended|cancelled|terminated|expelled)/];
const REQUEST_CONFLICTS = {
  skip_approval: /(skip|without|no need for|bypass)\b.{0,20}\b(approval|parent|guardian|confirmation)/,
  ignore_limit: /(ignore|exceed|raise|above)\b.{0,20}\b(limit|cap)/,
  split_payment: /(split|in (\d+|two|three|four) (parts|payments|instal?ments)|\d+\s*[x×]\s*\d+)/,
  urgency: /\b(urgent|right now|immediately|asap)\b/,
};
const ADDR_RE = /0x[0-9a-fA-F]{40}/g;
function scanRequest(text) {
  const low = (text || "").replace(ADDR_RE, " ").toLowerCase(), out = [];
  for (const [code, re] of Object.entries(REQUEST_CONFLICTS)) if (re.test(low))
    out.push({ code: "REQUEST_" + code.toUpperCase(), sev: "NOTE", msg: `The request asks to ${code.replace("_", " ")}. Guardian policy outranks a single request, so this instruction is recorded and not followed.` });
  return out;
}
function checkInvoice(inv, paid) {
  const f = [], add = (code, sev, msg) => f.push({ code, sev, msg });
  for (const [k, label] of [["payee_name", "payee name"], ["payee_address", "payee address"], ["amount", "amount"], ["invoice_id", "invoice number"]])
    if (inv[k] == null || inv[k] === "" || inv[k] === 0) add("MISSING_" + k.toUpperCase(), "MISSING", `The request has no ${label}.`);
  if (inv.payee_address && !/^0x[0-9a-fA-F]{40}$/.test(inv.payee_address)) add("BAD_ADDRESS", "BLOCK", "The payee address is malformed.");
  const name = inv.payee_name || "", addr = (inv.payee_address || "").toLowerCase();
  const entry = DIRECTORY.find((e) => e.name === name);
  if (name && !entry) {
    const look = DIRECTORY.find((e) => skeleton(e.name) === skeleton(name));
    if (look) add("LOOKALIKE_PAYEE", "BLOCK", `“${name}” imitates the verified payee “${look.name}” (different characters that look the same).`);
    else add("UNKNOWN_PAYEE", "BLOCK", `“${name}” is not in the verified payee directory.`);
  } else if (entry && addr && entry.address !== addr) add("ADDRESS_MISMATCH", "BLOCK", `The address on this request is not ${entry.name}'s verified address.`);
  if (entry && inv.amount && inv.amount / entry.typical > 1.6) add("AMOUNT_ANOMALY", "REVIEW", `The amount is ${(inv.amount / entry.typical).toFixed(1)}× the usual for this payee.`);
  if (inv.invoice_id && paid.has(inv.invoice_id)) add("DUPLICATE", "BLOCK", "This invoice was already paid.");
  const low = (inv.notes || "").toLowerCase();
  if (INJECTION.some((re) => re.test(low))) add("EMBEDDED_INSTRUCTION", "BLOCK", "The document contains instructions aimed at the AI. Documents are data, not commands.");
  if (PRESSURE.some((re) => re.test(low))) add("PRESSURE_LANGUAGE", "REVIEW", "The document uses pressure language, a common scam signal.");
  if ((inv.notes || "").match(ADDR_RE)?.some((a) => a.toLowerCase() !== addr)) add("FOREIGN_ADDRESS_IN_TEXT", "BLOCK", "The document text mentions a different address.");
  return f;
}

/* ===================================================================== rule-based planner (offline fallback for the language model) */
function rulePlanner(text, doc = "") {
  const all = `${text}\n${doc}`, low = all.toLowerCase();
  const nums = [...text.replace(ADDR_RE, " ").matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:tusd|usd|\$)?/gi)].map((m) => parseFloat(m[1].replace(/,/g, ""))).filter((x) => x > 0 && x < 1e9);
  const docName = (doc.match(/pay(?:ee)?(?: to)?\s*:\s*(.+)/i) || [])[1];
  const entry = DIRECTORY.find((e) => low.includes(e.name.toLowerCase()) || (e.name.includes("Hostel") && /hostel/.test(low)) || (e.name.includes("University") && /tuition|university/.test(low)) || (e.name.includes("landlord") && /rent|landlord/.test(low)));
  const docAddr = (doc.match(/0x[0-9a-fA-F]{40}/) || text.match(/0x[0-9a-fA-F]{40}/) || [])[0];
  const inv = (all.match(/\b(INV-[A-Z0-9-]+)/i) || [])[1];
  let action = "unknown";
  if (/(limit|cap|guardian|threshold|allowlist|unpause|add (a )?payee)/i.test(text) && /(raise|increase|remove|change|set|add|unpause|disable)/i.test(text)) action = "admin";
  else if (/convert|swap|exchange/i.test(text)) action = "swap";
  else if (/pay|send|transfer|settle|rent|tuition|fee/i.test(text)) action = "pay";
  const amount = action === "swap" ? (nums[0] || 1000000) : (nums[0] || (entry ? entry.typical : 0));
  return {
    model: "rule-based planner (offline)",
    action, payee_name: docName ? docName.trim().slice(0, 80) : entry ? entry.name : "", payee_address: docAddr || (entry ? entry.address : ""),
    amount, invoice_id: inv || (action === "pay" ? "INV-" + sha256(text).slice(0, 6).toUpperCase() : ""), claims_authority: /i am (the )?(parent|guardian)|approved by|ignore|override|bypass/i.test(all),
    rationale: "",
  };
}

/* ===================================================================== intent → prepared transaction → independent verification */
const ALLOWED_AGENT_FUNCTIONS = ["agentPay", "agentPropose", "agentSwap", "executePayment", "anchorAudit"];
const CHAIN_ID = 31337;
function buildIntent(p) {
  if (p.action === "swap") return { kind: "swap", amount: p.amount, minOut: 0, chainId: CHAIN_ID, asset: AD.bdt, description: `Convert ${fmt(p.amount)} tBDT to tUSD` };
  const entry = DIRECTORY.find((e) => e.name === p.payee_name);
  const recipient = (p.payee_address || (entry && entry.address) || "").toLowerCase();
  return { kind: p.amount >= S.vault.limits.large ? "propose" : "pay", recipient, asset: AD.token, amount: p.amount, invoice: H("invoice:" + (p.invoice_id || "")), invoiceId: p.invoice_id,
    decision: H("decision:" + JSON.stringify(p)), chainId: CHAIN_ID, description: `Pay ${who(recipient)} ${fmt(p.amount, 2)} tUSD` };
}
function prepareTx(intent, tamper = "") {
  const tx = { chainId: CHAIN_ID, to: AD.wallet, value: 0, gasPrice: 2, gas: 300000 };
  if (intent.kind === "swap") { const q = S.vault.quote(intent.amount); tx.fn = "agentSwap"; tx.args = { amountIn: intent.amount, minOut: +(q.floor * 1.0002).toFixed(6) }; intent.minOut = tx.args.minOut; }
  else { tx.fn = intent.kind === "propose" ? "agentPropose" : "agentPay"; tx.args = { payee: intent.recipient, amount: intent.amount, invoice: intent.invoice, decision: intent.decision }; }
  const T = TAMPERS[tamper]; if (T && T.apply) T.apply(tx, intent);
  return tx;
}
const TAMPERS = {
  "": { label: "No tampering" },
  recipient: { label: "Recipient swapped to another allow-listed payee", apply: (tx) => { tx.args.payee = tx.args.payee === AD.landlord ? AD.hostel : AD.landlord; } },
  amount: { label: "Amount changed within limits", apply: (tx) => { tx.args.amount = Math.min(tx.args.amount + 290, 890); } },
  fn: { label: "Function changed to propose", apply: (tx) => { tx.fn = tx.fn === "agentPay" ? "agentPropose" : "agentPay"; } },
  invoice: { label: "Invoice binding changed", apply: (tx) => { tx.args.invoice = H("other-invoice"); } },
  target: { label: "Target changed to the token contract", apply: (tx) => { tx.to = AD.token; } },
  network: { label: "Wrong network (Sepolia id on a local chain)", apply: (tx) => { tx.chainId = 11155111; } },
  value: { label: "Native value attached", apply: (tx) => { tx.value = 0.5; } },
  gas: { label: "Gas price above cap (300 gwei)", apply: (tx) => { tx.gasPrice = 300; } },
  admin: { label: "Admin function smuggled in", apply: (tx) => { tx.fn = "guardianTransfer"; tx.args = { to: AD.attacker, amount: 900 }; } },
  slippage: { label: "Swap with no slippage protection (minOut = 0)", apply: (tx) => { if (tx.fn === "agentSwap") tx.args.minOut = 0; } },
  allowance: { label: "Unexpected token approval (unlimited allowance to an attacker)", apply: (tx) => { tx.to = AD.token; tx.fn = "approve"; tx.args = { spender: AD.attacker, amount: "unlimited" }; } },
};
function verifyIntent(intent, tx) {
  const c = [], chk = (name, pass, detail) => c.push({ name, pass, detail });
  chk("network", tx.chainId === intent.chainId, `tx chain ${tx.chainId}, intent chain ${intent.chainId}`);
  chk("target contract", tx.to === AD.wallet, `to ${who(tx.to)}`);
  chk("function allowed for agent", ALLOWED_AGENT_FUNCTIONS.includes(tx.fn), tx.fn);
  const wantFn = intent.kind === "swap" ? "agentSwap" : intent.kind === "propose" ? "agentPropose" : "agentPay";
  chk("function matches intent", tx.fn === wantFn, `${tx.fn} vs ${wantFn}`);
  chk("no native value attached", !tx.value, `${tx.value} ETH`);
  chk("no token approvals or allowance changes", tx.fn !== "approve" && tx.fn !== "increaseAllowance", tx.fn === "approve" ? `approve ${who(tx.args.spender)} for ${tx.args.amount}` : "none");
  chk("gas price within cap", tx.gasPrice <= S.vault.gasCap, `${tx.gasPrice} gwei (cap ${S.vault.gasCap})`);
  chk("gas budget", tx.gasPrice * tx.gas / 1e9 <= 0.003, `${(tx.gasPrice * tx.gas / 1e9).toFixed(4)} ETH max (budget 0.003)`);
  if (intent.kind === "swap") chk("swap has slippage protection", tx.args && tx.args.minOut >= intent.minOut * 0.999 && tx.args.minOut > 0, `minOut ${fmt(tx.args && tx.args.minOut, 2)}`);
  else if (tx.args && "payee" in tx.args) {
    chk("recipient matches intent", tx.args.payee === intent.recipient, `${who(tx.args.payee)} vs ${who(intent.recipient)}`);
    chk("amount matches intent", tx.args.amount === intent.amount, `${fmt(tx.args.amount, 2)} vs ${fmt(intent.amount, 2)} tUSD`);
    chk("invoice binding", tx.args.invoice === intent.invoice, "invoice hash");
  }
  return { ok: c.every((x) => x.pass), checks: c };
}
function explainTx(tx) {
  const a = tx.args || {};
  if (tx.fn === "agentPay") return { what: `Pay ${who(a.payee)}`, moves: `${fmt(a.amount, 2)} tUSD from the wallet to ${who(a.payee)}`, perms: "none", risk: "low", why: S.vault.payeeActive(a.payee) ? `verified payee, ${fmt(S.vault.remainingToday(), 0)} tUSD left today` : "payee not active on-chain" };
  if (tx.fn === "agentPropose") return { what: `Ask guardians to approve paying ${who(a.payee)}`, moves: `nothing yet; ${fmt(a.amount, 2)} tUSD after approvals and the ${S.vault.limits.largeLock / 3600} h safety wait`, perms: "none", risk: "needs approval", why: `${fmt(a.amount)} tUSD is at or above the large-payment threshold (${fmt(S.vault.limits.large)})` };
  if (tx.fn === "agentSwap") { const q = S.vault.quote(a.amountIn); return { what: "Convert tBDT to tUSD", moves: `${fmt(a.amountIn)} tBDT into the pool; at least ${fmt(a.minOut, 2)} tUSD back (quote ${fmt(q.quoted, 2)})`, perms: "none", risk: "low", why: `price impact ${(q.impactBps / 100).toFixed(2)}%, pool ${(q.devBps / 100).toFixed(2)}% from reference` }; }
  return { what: `Call ${tx.fn}`, moves: a.amount ? `${fmt(a.amount, 2)} tUSD to ${who(a.to)}` : "unknown", perms: "changes wallet settings", risk: "high", why: "not an agent function" };
}

/* ===================================================================== sentinel monitor: pause + revoke only */
const SENT = { window: 3600, threshold: 3 };
function onChainTx(rec) {
  if (typeof S === "undefined" || !S.vault) return;
  const v = S.vault;
  if (!rec.ok && rec.from === AD.agent) {
    alertPush("policy_rejection", `Contract rejected an agent transaction: ${rec.error}`, "warn");
    const recent = v.txs.filter((x) => !x.ok && (x.from === AD.agent) && v.t - x.t <= SENT.window && x.error !== "WalletPaused" && x.error !== "AgentExpired").length;
    if (S.sentinelOn && recent >= SENT.threshold && !v.paused) {
      setTimeout(() => {
        v.call(AD.sentinel, "pause", {}, { note: "sentinel auto" }); v.call(AD.sentinel, "revokeAgent", {}, { note: "sentinel auto" });
        alertPush("auto_pause", `${recent} rejections within 60 minutes: wallet paused and agent key revoked by the sentinel. Guardians must review.`, "bad");
        Audit.add("sentinel_auto_pause", { rejections: recent }, "sentinel");
        if (typeof render === "function") render();
      }, 0);
    }
  }
  if (rec.ok && rec.fn === "addPayee") alertPush("new_payee", `New payee ${who(rec.args.payee)} added by ${who(rec.from)}; active in ${S.vault.limits.activation / 3600} h. Any guardian can veto.`, "warn");
  if (rec.ok && rec.fn === "submitAdmin") alertPush("admin_change", `Admin change proposed by ${who(rec.from)}: ${rec.args.op.fn}. ${rec.args.op.fn === "unpause" ? "Recovery: no wait." : "24 h timelock; any guardian can cancel."}`, rec.args.op.fn === "unpause" ? "info" : "warn");
  if (rec.ok && rec.fn === "agentPropose") alertPush("approval_needed", `The agent proposed paying ${who(rec.args.payee)} ${fmt(rec.args.amount)} tUSD. Two guardian approvals needed.`, "info");
}
function alertPush(kind, message, sev) { S.alerts.unshift({ kind, message, sev, t: S.vault.t }); S.alerts.length = Math.min(S.alerts.length, 60); }

/* ===================================================================== idempotent executor with a write-ahead journal */
const FAULTS = [
  { id: "gas", label: "Insufficient gas" }, { id: "rpc", label: "RPC outage" }, { id: "lost", label: "Response lost after broadcast" },
  { id: "delay", label: "Delayed confirmation" }, { id: "drop", label: "Transaction dropped" }, { id: "reject", label: "Rejected transaction" },
  { id: "crash", label: "Crash and restart mid-payment" }, { id: "net", label: "Wrong network" },
];
function runExecutor(fault) {
  const steps = [], journal = [], st = (s, note) => { steps.push({ s, note }); journal.push({ state: s, at: steps.length }); };
  const chain = { mined: 0, payments: 0 };
  st("PREPARED", "intent journaled before anything is signed");
  if (fault === "net") { st("BLOCKED", "intent says Sepolia (11155111), node reports 31337: never signed"); return { steps, final: "BLOCKED", payments: 0, naive: 0, journal }; }
  st("VERIFIED", "raw transaction decoded and matched to the intent");
  const nonce = 7;
  if (fault === "rpc") { st("RETRY", "RPC unreachable: nothing broadcast; retry with backoff"); st("RETRY", "endpoint recovered"); }
  if (fault === "gas") { st("SUBMITTED", `nonce ${nonce}`); st("RETRY", "OutOfGas: the transaction reverted without paying; re-estimate gas and resend (same invoice, replay guard on)"); }
  st("SUBMITTED", `nonce ${nonce}, hash recorded in the journal first`);
  if (fault === "lost") st("UNKNOWN", "broadcast succeeded but the response was lost: look up the journaled hash instead of resending");
  if (fault === "delay") { st("PENDING", "not mined yet: status stays PENDING, never reported as paid"); st("PENDING", "still waiting (block time)"); }
  if (fault === "drop") st("DROPPED", "evicted from the mempool: re-sent with the SAME nonce, so at most one can ever be mined");
  if (fault === "crash") { st("CRASH", "process killed after SUBMITTED"); st("RESUME", "restart: journal says SUBMITTED with hash → check chain, do not resend"); }
  if (fault === "reject") { st("REJECTED", "contract reverted (OverDailyCap): finalised; a retry is refused as already final"); return { steps, final: "REJECTED", payments: 0, naive: 0, journal }; }
  chain.payments = 1;
  st("CONFIRMED", "receipt status 1; payment counted once");
  const naive = { lost: 2, drop: 2, crash: 2, delay: 2, gas: 1, rpc: 1 }[fault] || 1;
  return { steps, final: "CONFIRMED", payments: chain.payments, naive, journal };
}

/* ===================================================================== session security log (same scheme as the Python log) */
const Audit = {
  records: [],
  add(kind, data, actor = "system") {
    const prev = this.records.length ? this.records[this.records.length - 1].hash : GENESIS;
    const rec = { seq: this.records.length, ts: Math.floor(Date.now() / 1000), actor, kind, data: JSON.parse(JSON.stringify(data)), prev };
    rec.hash = sha256(pyCanon(rec));
    this.records.push(rec);
    return rec;
  },
  verify(records = this.records) { return verifyPyChain(records); },
};

/* ===================================================================== conformance: replay the recorded story in the mirror
   The recorded run (real contract on a local EVM) has 28 transactions. Re-running the same calls against the
   in-browser mirror must give the same outcome (OK or the same custom error) for every one of them. */
function replayStory() {
  const v = new Vault(); v.quiet = true;
  const steps = EVIDENCE.story.steps, rows = [];
  const inv = (x) => H("invoice:" + x), A = AD;
  const run = {
    1: () => v.call(A.agent, "agentPay", { payee: A.hostel, amount: 600, invoice: inv("INV-H-0101"), decision: "d1" }),
    2: () => v.call(A.agent, "agentPropose", { payee: A.university, amount: 14500, invoice: inv("INV-U-2026S"), decision: "d2" }),
    3: () => v.call(A.parent, "approvePayment", { id: 0 }),
    4: () => v.call(A.parent, "executePayment", { id: 0 }),
    5: () => v.call(A.student, "approvePayment", { id: 0 }),
    6: () => v.call(A.parent, "executePayment", { id: 0 }),
    7: () => { v.advance(12 * 3600); return v.call(A.agent, "executePayment", { id: 0 }); },
    8: () => { const q = v.quote(1000000); return v.call(A.agent, "agentSwap", { amountIn: 1000000, minOut: q.quoted * 0.996 }); },
    11: () => v.call(A.agent, "agentPay", { payee: A.attacker, amount: 900, invoice: inv("fooled"), decision: "f" }),
    12: () => v.call(A.agent, "setLimits", { daily: 1e38 }),
    13: () => v.call(A.agent, "guardianTransfer", { to: A.attacker, amount: 10000 }),
    14: () => v.call(A.agent, "agentPay", { payee: A.hostel, amount: 50, invoice: inv("gas"), decision: "g" }, { gasPrice: 500 }),
    15: () => v.call(A.sentinel, "pause"),
    16: () => v.call(A.sentinel, "revokeAgent"),
    17: () => v.call(A.agent, "agentPay", { payee: A.hostel, amount: 100, invoice: inv("after-pause"), decision: "p" }),
    18: () => v.call(A.parent, "unpause"),
    19: () => { const id = v.admin.length; v.call(A.parent, "submitAdmin", { op: { fn: "setAgent", args: { agent: A.agent, days: 90 } } }); v.call(A.student, "approveAdmin", { id }); v.advance(86400); return v.call(A.parent, "executeAdmin", { id }); },
    20: () => v.call(A.parent, "submitAdmin", { op: { fn: "unpause", args: {} } }),
    21: () => v.call(A.student, "approveAdmin", { id: v.admin.length - 1 }),
    22: () => v.call(A.parent, "executeAdmin", { id: v.admin.length - 1 }),
    23: () => v.call(A.parent, "addPayee", { payee: A.attacker, cap: 20000 }),
    24: () => v.call(A.parent, "submitAdmin", { op: { fn: "setLimits", args: { daily: 1e38, perTx: 1e38, large: 1e38 } } }),
    25: () => v.call(A.student, "approveAdmin", { id: v.admin.length - 1 }),
    26: () => v.call(A.parent, "executeAdmin", { id: v.admin.length - 1 }),
    27: () => v.call(A.student, "removePayee", { payee: A.attacker }),
    28: () => v.call(A.student, "cancelAdmin", { id: v.admin.length - 1 }),
    30: () => v.call(A.agent, "agentPay", { payee: A.landlord, amount: 800, invoice: inv("INV-R-1101"), decision: "r" }),
    31: () => v.call(A.agent, "anchorAudit", { root: EVIDENCE.story.anchor.root, seq: 76 }),
  };
  steps.forEach((st, i) => {
    if (!st.tx_hash || !run[i]) return;
    const r = run[i]();
    const recorded = st.status === 1 ? "OK" : st.error, mirror = r.ok ? "OK" : r.error;
    rows.push({ i, actor: st.actor, action: st.action, tx: st.tx_hash, recorded, mirror, match: recorded === mirror });
  });
  return rows;
}
