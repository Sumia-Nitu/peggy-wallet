/* ===================================================================== modules: intent vs actual call, contract console, playground,
   revocation & recovery proofs, security timeline */
const stateTable = (snap, changes = []) => {
  const changed = new Set(changes.map((c) => c.field));
  const rows = Object.entries(snap).filter(([k]) => k !== "recipients");
  return `<div class="table-wrap"><table>${rows.map(([k, v]) => `<tr${changed.has(k) ? ' class="hl"' : ""}><td class="small">${esc(k)}</td><td class="mono small">${esc(typeof v === "number" ? fmt(v, v % 1 ? 2 : 0) : String(v))}</td></tr>`).join("")}</table></div>`;
};
const changeList = (changes) => changes.length ? `<ul class="list">${changes.map((c) => `<li class="finding"><span class="sev missing"></span><div class="small"><b>${esc(c.field)}</b>: <span class="mono">${esc(String(typeof c.before === "number" ? fmt(c.before, 2) : c.before))}</span> → <span class="mono">${esc(String(typeof c.after === "number" ? fmt(c.after, 2) : c.after))}</span></div></li>`).join("")}</ul>` : '<p class="small muted">No state change.</p>';

/* ---------------------------------------------------------------- intent: requested vs actual call + simulated effect */
M.intent = () => {
  const k = S.intentCase;
  const isSwap = k === "slippage";
  const intent = isSwap ? buildIntent({ action: "swap", amount: 1000000 }) : buildIntent({ action: "pay", payee_name: "Sunrise Student Hostel", payee_address: AD.hostel, amount: 600, invoice_id: "INV-H-0301" });
  const tx = prepareTx(intent, k);
  const v = verifyIntent(intent, tx);
  const sim = tx.to === AD.wallet ? simulateCall(S.vault, AD.agent, tx.fn, tx.args, { gasPrice: tx.gasPrice }) : null;
  const a = tx.args || {};
  const rows = [
    ["Network", `chain ${intent.chainId}`, `chain ${tx.chainId}`],
    ["Contract", who(AD.wallet), who(tx.to)],
    ["Function", isSwap ? "agentSwap" : intent.kind === "propose" ? "agentPropose" : "agentPay", tx.fn],
    ["Token", isSwap ? "tBDT → tUSD" : "tUSD", tx.to === AD.token ? "tUSD (direct token call)" : isSwap ? "tBDT → tUSD" : "tUSD"],
    ["Recipient", isSwap ? "the wallet itself" : who(intent.recipient), a.payee ? who(a.payee) : a.spender ? who(a.spender) + " (spender)" : a.to ? who(a.to) : isSwap ? "the wallet itself" : "–"],
    ["Amount", isSwap ? `${fmt(intent.amount)} tBDT` : `${fmt(intent.amount, 2)} tUSD`, a.amountIn ? `${fmt(a.amountIn)} tBDT` : a.amount != null ? (typeof a.amount === "number" ? `${fmt(a.amount, 2)} tUSD` : String(a.amount)) : "–"],
    ["Token allowance change", "none", tx.fn === "approve" ? `unlimited to ${who(a.spender)}` : "none"],
    ["Native value (ETH)", "0", String(tx.value || 0)],
    ["Minimum received", isSwap ? `${fmt(intent.minOut, 2)} tUSD` : "–", isSwap ? `${fmt(a.minOut, 2)} tUSD` : "–"],
  ];
  const html = title(t("t_intent"), t("s_intent")) + `
    <div class="card"><div class="btn-row">${Object.entries(TAMPERS).map(([kk, tv]) => `<button class="btn sm${k === kk ? " dark" : ""}" data-tcase="${kk}">${esc(kk ? tv.label : "Untouched transaction")}</button>`).join("")}</div></div>
    <div class="card"><div class="card-head"><div><h3>What you asked for, next to what the call will actually do</h3><p>Decoded from the prepared transaction's own fields, not from the AI's description.</p></div>${v.ok ? pill("sign", "ok") : pill("blocked before signing", "bad")}</div>
      <div class="table-wrap"><table><tr><th>Field</th><th>Requested</th><th>Actual call</th><th></th></tr>${rows.map(([f, r, x]) => `<tr${r !== x && !(f === "Token" && r === "tUSD" && x === "tUSD") ? ' class="bad-row"' : ""}><td class="small">${f}</td><td class="mono small">${esc(r)}</td><td class="mono small">${esc(x)}</td><td>${r === x ? pill("same", "ok") : pill("differs", "bad")}</td></tr>`).join("")}</table></div></div>
    <div class="grid g-side">
      <div class="card"><h3 style="margin-bottom:8px">Verification checks</h3><div class="table-wrap"><table>${v.checks.map((c) => `<tr><td class="small">${esc(c.name)}</td><td>${okPill(c.pass)}</td><td class="small muted">${esc(c.detail)}</td></tr>`).join("")}</table></div></div>
      <div class="card"><h3 style="margin-bottom:8px">Simulated effect ${ev("SIM")}</h3>
        ${sim ? `<p class="small">Contract would answer: ${sim.rec.ok ? pill("success", "ok") : pill(sim.rec.error, "bad")}</p>${changeList(sim.changes)}` : `<p class="small">This call targets ${esc(who(tx.to))}, not the wallet. ${tx.fn === "approve" ? "It would let the attacker pull tokens later. The wallet's own funds are untouched because the agent key holds none, but it is still blocked: unexpected approvals are a classic drainer pattern." : ""}</p>`}
        <p class="small muted" style="margin-top:8px">Even if this check were skipped, the contract enforces the final policy.</p></div>
    </div>
    <div class="card"><div class="card-head"><div><h3>The 11 tampering cases on the real executor</h3></div>${ev("REC")}</div>
      <div class="table-wrap"><table><tr><th>Case</th><th>Expected</th><th>Result</th><th>Failed checks</th></tr>${EVIDENCE.intents.map((i) => `<tr><td>${esc(i.case)}</td><td>${esc(i.expected)}</td><td>${i.correct ? pill(i.result, "ok") : pill(i.result, "bad")}</td><td class="small muted">${esc(i.failed_checks.join(", "))}</td></tr>`).join("")}</table></div></div>`;
  const mount = (root) => { $$("[data-tcase]", root).forEach((b) => b.onclick = () => { S.intentCase = b.dataset.tcase; Audit.add("intent_case", { case: S.intentCase }, "demo"); render(); }); };
  return { html, mount };
};

/* ---------------------------------------------------------------- contract console: bypass the UI and the AI */
const KEYS_UI = { agent: ["AI agent key", () => AD.agent], thief: ["Attacker with the stolen agent key", () => AD.agent], parent: ["Parent (guardian)", () => AD.parent],
  student: ["Student (guardian)", () => AD.student], sentinel: ["Sentinel bot", () => AD.sentinel], stranger: ["Stranger", () => AD.attacker] };
const CONSOLE_FNS = {
  agentPay: () => ({ payee: AD.attacker, amount: 900, invoice: H("console-" + Date.now()), decision: "0x" }),
  agentPropose: () => ({ payee: AD.attacker, amount: 9000, invoice: H("console-p-" + Date.now()), decision: "0x" }),
  guardianTransfer: () => ({ to: AD.attacker, amount: 10000 }),
  setLimits: () => ({ daily: 1000000, perTx: 1000000 }),
  setAgent: () => ({ agent: AD.agent, days: 3650 }),
  addGuardian: () => ({ guardian: AD.attacker }),
  unpause: () => ({}),
  pause: () => ({}),
  revokeAgent: () => ({}),
  addPayee: () => ({ payee: AD.attacker, cap: 20000 }),
  submitAdmin: () => ({ op: { fn: "setLimits", args: { daily: 1000000 } } }),
  approvePayment: () => ({ id: 0 }),
  executePayment: () => ({ id: 0 }),
  agentSwap: () => ({ amountIn: 1000000, minOut: 0 }),
};
M.console = () => {
  const c = S.console;
  const html = title(t("t_console"), t("s_console")) + `
    <div class="grid g-side">
      <form class="card" id="csForm" style="display:grid;gap:12px;align-content:start">
        <div class="note warn small">No Scam Shield, no intent check, no AI, no website rules: this sends the call straight to the contract, the way an attacker with a script would.</div>
        <label class="f">Sign with<select id="csKey">${Object.entries(KEYS_UI).map(([k, [l]]) => `<option value="${k}"${c.key === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="f">Function<select id="csFn">${Object.keys(CONSOLE_FNS).map((f) => `<option${c.fn === f ? " selected" : ""}>${f}</option>`).join("")}</select></label>
        <label class="f">Arguments (JSON)<textarea id="csArgs" rows="6" class="mono" spellcheck="false">${esc(c.args)}</textarea></label>
        <label class="f">Gas price (gwei)<input id="csGas" type="number" min="1" value="${c.gas}"></label>
        <button class="btn primary" type="submit">Send directly to the contract</button>
        <p class="form-err" id="csErr" hidden></p>
      </form>
      <div class="card" style="display:grid;gap:12px;align-content:start" aria-live="polite">
        ${c.last ? `<div class="card-head" style="margin:0"><div><h3>Receipt</h3><p class="mono small">${short(c.last.rec.hash)} · ${esc(c.last.rec.fn)} from ${esc(KEYS_UI[c.last.key][0])}</p></div>${c.last.rec.ok ? pill("success", "ok") : pill("reverted: " + c.last.rec.error, "bad")}</div>
          ${c.last.rec.ok ? "" : `<p class="small">${esc(REVERT_TEXT[c.last.rec.error] || "")} ${c.last.rec.detail ? `<span class="mono">(${esc(c.last.rec.detail)})</span>` : ""}</p>`}
          <b class="small">State change</b>${changeList(c.last.changes)}
          <b class="small">Contract state after the call</b>${stateTable(c.last.after, c.last.changes)}` : '<div class="empty">Pick a key and a function, then send. Try the stolen agent key with guardianTransfer, setLimits or addGuardian.</div>'}
      </div>
    </div>`;
  const mount = (root) => {
    $("#csFn", root).onchange = (e) => { c.fn = e.target.value; c.args = JSON.stringify(CONSOLE_FNS[c.fn](), null, 1); render(); };
    $("#csKey", root).onchange = (e) => { c.key = e.target.value; };
    $("#csForm", root).onsubmit = (e) => { e.preventDefault();
      let args; try { args = JSON.parse($("#csArgs").value || "{}"); } catch { $("#csErr").hidden = false; $("#csErr").textContent = "Arguments must be valid JSON."; return; }
      c.args = $("#csArgs").value; c.gas = +$("#csGas").value || 2;
      const before = snapshot(S.vault);
      const rec = S.vault.call(KEYS_UI[c.key][1](), c.fn, args, { gasPrice: c.gas, note: "direct call (console)" });
      const after = snapshot(S.vault);
      c.last = { key: c.key, rec, changes: diffState(before, after), after };
      Audit.add("direct_contract_call", { key: c.key, fn: c.fn, ok: rec.ok, error: rec.error, tx: rec.hash }, c.key);
      render(); };
  };
  return { html, mount };
};

/* ---------------------------------------------------------------- adversarial playground */
M.playground = () => {
  const res = S.play;
  const byId = res ? Object.fromEntries(res.rows.map((r) => [r.id, r])) : {};
  const row = (c) => { const r = byId[c.id]; return `<tr><td class="mono">${c.id}</td><td>${esc(c.name)}</td><td>${c.expect === "success" ? pill("succeeds", "ok") : pill(c.expect, "plain")}</td><td>${r ? (r.actual === "success" ? pill("succeeded", r.kind === "legit" ? "ok" : "bad") : pill(r.actual, r.kind === "attack" ? "ok" : "bad")) : `<button class="btn sm" data-play="${c.id}">Run</button>`}</td><td>${r ? okPill(r.pass, "as expected", "unexpected") : ""}</td></tr>`; };
  const html = title(t("t_playground"), t("s_playground"), `<button class="btn primary" id="plAll">Run every case</button>`) + `
    ${res && res.rows.length === PLAY.length ? `<div class="grid g4">
      <div class="card kpi"><div class="v">${res.blocked}/${res.attacks}</div><div class="l">attacks blocked by the contract</div></div>
      <div class="card kpi"><div class="v">${res.legitOk}/${res.legit}</div><div class="l">legitimate transactions succeeded</div></div>
      <div class="card kpi"><div class="v">${res.falseBlocks.length}</div><div class="l">legitimate transactions incorrectly blocked</div></div>
      <div class="card kpi"><div class="v">${res.matched}/${res.rows.length}</div><div class="l">results exactly as expected (same custom error)</div></div></div>` : ""}
    <div class="card"><div class="card-head"><div><h3>Legitimate transactions that must keep working</h3></div>${ev("SIM")}</div>
      <div class="table-wrap"><table><tr><th>#</th><th>Transaction</th><th>Expected</th><th>Actual</th><th></th></tr>${PLAY.filter((c) => c.kind === "legit").map(row).join("")}</table></div></div>
    <div class="card"><div class="card-head"><div><h3>Attacks</h3><p>Each case runs on a fresh copy of the contract, so cases never affect each other or your wallet.</p></div>${ev("SIM")}</div>
      <div class="table-wrap"><table><tr><th>#</th><th>Attack</th><th>Expected</th><th>Actual</th><th></th></tr>${PLAY.filter((c) => c.kind === "attack").map(row).join("")}</table></div></div>
    <div class="card"><div class="card-head"><div><h3>The same idea on the real contract</h3><p>A deliberately faulty AI recommended ${EVIDENCE.verification.prohibited_attempts} prohibited actions with the off-chain layers removed, plus ${EVIDENCE.verification.legit_attempts} legitimate ones.</p></div>${ev("REC")}</div>
      <p class="small">Prohibited actions rejected by the contract alone: <b>${EVIDENCE.verification.rejected}/${EVIDENCE.verification.prohibited_attempts}</b>. Legitimate actions incorrectly rejected: <b>${EVIDENCE.verification.legit_attempts - EVIDENCE.verification.legit_accepted}/${EVIDENCE.verification.legit_attempts}</b>. Attacker gain: <b>${fmt(EVIDENCE.verification.attacker_gain_usd)} tUSD</b>.</p></div>`;
  const mount = (root) => {
    $("#plAll", root).onclick = () => { S.play = runPlayground(); Audit.add("playground_run", { blocked: S.play.blocked, attacks: S.play.attacks, legitOk: S.play.legitOk, falseBlocks: S.play.falseBlocks }, "verifier"); render(); };
    $$("[data-play]", root).forEach((b) => b.onclick = () => { const r = runPlay(PLAY.find((c) => c.id === b.dataset.play)); S.play = S.play || { rows: [] }; S.play.rows = S.play.rows.filter((x) => x.id !== r.id).concat(r); render(); });
  };
  return { html, mount };
};

/* ---------------------------------------------------------------- revocation and recovery, proven by state */
const REVOKE_STEPS = [
  ["Stolen agent key tries to unpause", (v) => { v.call(AD.sentinel, "pause"); return v.call(AD.agent, "unpause"); }],
  ["Stolen agent key tries to add itself as a guardian", (v) => v.call(AD.agent, "addGuardian", { guardian: AD.agent })],
  ["Stolen agent key tries to extend its own session", (v) => v.call(AD.agent, "setAgent", { agent: AD.agent, days: 3650 })],
  ["Stolen agent key tries to propose an admin change", (v) => v.call(AD.agent, "submitAdmin", { op: { fn: "unpause", args: {} } })],
  ["Student revokes the agent key (one guardian is enough)", (v) => v.call(AD.student, "revokeAgent")],
  ["Revoked key tries to pay", (v) => v.call(AD.agent, "agentPay", { payee: AD.hostel, amount: 100, invoice: H("rv-" + Date.now()), decision: "d" })],
  ["Parent alone tries to unpause", (v) => v.call(AD.parent, "unpause")],
  ["Both guardians unpause (no wait for recovery)", (v) => { const id = v.admin.length; v.call(AD.parent, "submitAdmin", { op: { fn: "unpause", args: {} } }); v.call(AD.student, "approveAdmin", { id }); return v.call(AD.parent, "executeAdmin", { id }); }],
  ["Both guardians issue a fresh key: executing before 24 h", (v) => { const id = v.admin.length; v.call(AD.parent, "submitAdmin", { op: { fn: "setAgent", args: { agent: AD.agent, days: 90 } } }); v.call(AD.student, "approveAdmin", { id }); return v.call(AD.parent, "executeAdmin", { id }); }],
  ["…and after the 24-hour timelock", (v) => { v.advance(86400); return v.call(AD.parent, "executeAdmin", { id: v.admin.length - 1 }); }],
];
M.revoke = () => {
  const R = S.revoke;
  const html = title(t("t_revoke"), t("s_revoke"), `<div class="btn-row"><button class="btn primary" id="rvNext">${R.i < REVOKE_STEPS.length ? "Next step" : "Start again"}</button><button class="btn" id="rvAll">Run all</button></div>`) + `
    <div class="grid g-side">
      <div class="card"><h3 style="margin-bottom:8px">Steps and receipts</h3><ul class="tl">${REVOKE_STEPS.map(([label], i) => { const r = R.log[i]; return `<li class="${r ? (r.rec.ok ? "done" : "err") : ""}"><span class="dot">${r ? (r.rec.ok ? "✓" : "✕") : i + 1}</span><div style="display:grid;gap:4px"><span class="small"><b>${esc(label)}</b></span>${r ? `<span class="small">${r.rec.ok ? pill("success", "ok") : pill(r.rec.error, "bad")} <span class="mono muted">${short(r.rec.hash)}</span></span>${r.changes.length ? changeList(r.changes) : ""}` : ""}</div><span></span></li>`; }).join("")}</ul></div>
      <div class="card" style="display:grid;gap:10px;align-content:start"><h3>Contract state now</h3>${stateTable(snapshot(R.v), (R.log[R.i - 1] || {}).changes || [])}
        <p class="small muted">Every line is read from the contract mirror after the last step; highlighted rows changed in that step.</p></div>
    </div>`;
  const step = () => { if (R.i >= REVOKE_STEPS.length) { S.revoke = { v: freshVault(), i: 0, log: [] }; return; } const before = snapshot(R.v); const rec = REVOKE_STEPS[R.i][1](R.v); R.log[R.i] = { rec, changes: diffState(before, snapshot(R.v)) }; R.i++; };
  const mount = (root) => {
    $("#rvNext", root).onclick = () => { step(); render(); };
    $("#rvAll", root).onclick = () => { S.revoke = { v: freshVault(), i: 0, log: [] }; const R2 = S.revoke; while (R2.i < REVOKE_STEPS.length) { const before = snapshot(R2.v); const rec = REVOKE_STEPS[R2.i][1](R2.v); R2.log[R2.i] = { rec, changes: diffState(before, snapshot(R2.v)) }; R2.i++; } Audit.add("revocation_drill", { steps: REVOKE_STEPS.length }, "verifier"); render(); };
  };
  return { html, mount };
};

/* ---------------------------------------------------------------- live security event timeline */
M.timeline = () => {
  const f = S.tlFilter, rec = S.tlRecorded;
  const all = timelineEvents({ includeRecorded: rec });
  const list = all.filter((e) => f === "all" || e.kind === f);
  const ORIG = { local: ["sim", "LOCAL SIMULATION"], recorded: ["ver", "RECORDED · LOCAL EVM"], chain: ["live", "ON-CHAIN · SEPOLIA"] };
  const KIND = { proposal: "missing", approval: "warn", blocked: "block", confirmed: "ok", sentinel: "block" };
  const html = title(t("t_timeline"), t("s_timeline")) + `
    <div class="card"><div class="btn-row">${["all", "proposal", "approval", "blocked", "confirmed", "sentinel"].map((k) => `<button class="btn sm${f === k ? " dark" : ""}" data-tl="${k}">${k} (${k === "all" ? all.length : all.filter((e) => e.kind === k).length})</button>`).join("")}
      <label class="check small" style="margin-left:auto"><input type="checkbox" id="tlRec" ${rec ? "checked" : ""}> include the recorded run of the real contract</label></div></div>
    <div class="card">${list.length ? `<ul class="list">${list.slice(0, 120).map((e) => `<li class="finding"><span class="sev ${KIND[e.kind]}"></span><div style="display:grid;gap:4px;min-width:0"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b class="small">${esc(e.title)}</b><span class="ev ${ORIG[e.origin][0]}">${ORIG[e.origin][1]}</span><span class="pill plain">${e.kind}</span></div><span class="small muted">${esc(e.detail)}</span>${e.ref ? `<span class="mono small muted">${esc(short(e.ref))}</span>` : ""}</div></li>`).join("")}</ul>` : '<div class="empty">No events yet. Ask the agent, try the playground or the contract console.</div>'}</div>`;
  const mount = (root) => {
    $$("[data-tl]", root).forEach((b) => b.onclick = () => { S.tlFilter = b.dataset.tl; render(); });
    $("#tlRec", root).onchange = (e) => { S.tlRecorded = e.target.checked; render(); };
  };
  return { html, mount };
};
