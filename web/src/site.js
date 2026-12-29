/* ===================================================================== site: public pages */
const FEATURES = [
  { route: "app-agent", icon: "spark", title: "Permission-bound AI agent", short: "Plans and pays everyday bills with a limited session key. Anything large it can only propose.",
    long: "A language model (or the offline rule planner) turns a request into a proposal. The proposal is never trusted: the Scam Shield, intent verification and the smart contract decide. A “hijacked AI” switch skips every off-chain check so you can watch the contract hold on its own." },
  { route: "app-shield", icon: "shield", title: "Scam Shield", short: "Catches injected instructions, look-alike names, swapped addresses, pressure and duplicates.",
    long: "Payee names are compared through a Unicode skeleton (so a Cyrillic “е” cannot pass as “e”), addresses must match the verified directory, documents are treated as data, and conflicting requests (“skip approval”, “split it”) are recorded but not followed." },
  { route: "app-intent", icon: "eye", title: "Transaction intent verification", short: "Decodes the prepared transaction and compares it with what you asked, before signing.",
    long: "Recipient, amount, invoice binding, target contract, function, network, attached value, gas price, gas budget, token allowances and slippage are checked from the raw transaction. Twelve tampering cases (including a hidden token allowance) are all caught; an explainer says in plain words what will move." },
  { route: "app-policy", icon: "lock", title: "On-chain policy vault", short: "Caps, allowlist, session key, gas cap and asymmetric authority, enforced by the contract.",
    long: "Per-payment, per-payee and daily caps; payees activate after 24 hours and any guardian can veto; the agent's key expires and can be revoked; the agent can never pay the token, the wallet, the pool or itself. Safer needs one guardian; riskier needs all guardians and a 24-hour timelock." },
  { route: "app-approvals", icon: "people", title: "Guardian approvals", short: "M-of-N approval for large payments and admin changes, with a safety wait and single-guardian veto.",
    long: "Large payments: the agent proposes, every guardian approves, then a 12-hour wait. Admin changes that raise risk: every guardian plus a 24-hour timelock. Approvals count only current guardians, so removing a compromised guardian also removes their approvals." },
  { route: "app-swap", icon: "swap", title: "Guarded conversion", short: "Converts taka stablecoin to dollars with a slippage floor, price-impact cap and reference band.",
    long: "The pool's price must stay within 2% of the reference price, impact under 1% and the minimum received within 0.5% of the quote, all on-chain. The taka reference is compared with the real market rate." },
  { route: "app-executor", icon: "cpu", title: "Idempotent executor", short: "Write-ahead journal: retries, timeouts and crashes never pay twice; status is never misreported.",
    long: "Eight injected faults (out of gas, RPC outage, lost response, delayed and dropped transactions, rejection, crash and restart, wrong network) all end with exactly one payment or none, and a truthful state." },
  { route: "app-sentinel", icon: "alert", title: "Sentinel and kill switch", short: "A bot that can only make the wallet safer: it pauses and revokes on attack signals.",
    long: "Three rejected agent transactions within an hour pause the wallet and revoke the agent key automatically. Alerts go to guardians for new payees, admin proposals and approvals. Unpausing needs every guardian but skips the wait, for fast recovery." },
  { route: "app-log", icon: "log", title: "Tamper-evident security log", short: "SHA-256 hash chain, Merkle root anchored on-chain, re-verified in your browser.",
    long: "Every decision, approval, journal entry and result is chained. The Merkle root is stored on-chain with anchorAudit, so even a fully re-hashed rewrite is caught. The page re-verifies the real 77-record log and the anchored root." },
];
const EXTRAS = [
  ["flask", "Evidence, not claims", "Attack suite, faulty-AI verification, failure injection, ablation, contract tests and replay, all from the recorded run."],
  ["link", "Real network data", "Ether price, gas prices, stablecoin pegs and the taka rate from public explorers, with a Sepolia transaction verifier."],
  ["alert", "Limitations disclosed", "Six limitations demonstrated on-chain, with a worst-case loss bound."],
  ["gear", "Secure configuration", "Encrypted keystore, redaction, mainnet refusal, role separation and secret scanning: 9/9 checks."],
];

const APP_AUTH = { id: "peggy-wallet", name: "Peggy Wallet", points: ["The contract enforces limits, not the AI or the website", "Guardians approve anything large or risky", "Every decision is in a verifiable security log"] };

function siteHeader(active) {
  const links = [["home", "nav_home"], ["features", "nav_features"], ["how", "nav_how"], ["security", "nav_security"], ["evidence", "nav_results"], ["faq", "nav_faq"]];
  return `<a class="skip" href="#main" data-skip>${t("skip")}</a>
  <header class="site-header"><div class="wrap">
    <a class="brand" href="#home" aria-label="Peggy Wallet home">${LOGO}<span>Peggy Wallet</span></a>
    <nav class="nav" id="nav" aria-label="Main">${links.map(([r, k]) => `<a href="#${r}"${active === r ? ' aria-current="page"' : ""}>${t(k)}</a>`).join("")}
      <a class="nav-app" href="#app"${active === "app" ? ' aria-current="page"' : ""}>${t("open_app")}</a>
      <a class="nav-app" href="${Auth.user ? "#account" : "#login"}"${active === "login" || active === "account" ? ' aria-current="page"' : ""}>${Auth.user ? t("a_account") : t("a_signin")}</a></nav>
    <div class="head-tools">
      <label class="lang-sel" title="${esc(t("language"))}">${ic("globe", 16)}<select id="langSel" aria-label="${esc(t("language"))}">${LANGS.map((l) => `<option value="${l.id}"${S.lang === l.id ? " selected" : ""}>${l.label}</option>`).join("")}</select></label>
      <button class="icon-btn" id="themeBtn" aria-label="Switch colour theme">${ic("theme", 18)}</button>
      ${authChip()}
      <a class="btn primary head-cta" href="#app">${t("open_app")}</a>
      <button class="icon-btn menu-btn" id="menuBtn" aria-label="${esc(t("menu"))}" aria-expanded="false" aria-controls="nav">☰</button>
    </div>
  </div></header>`;
}
function siteFooter() {
  return `<footer class="site-footer"><div class="wrap">
    <div class="foot-grid">
      <div style="display:grid;gap:12px;align-content:start"><a class="brand" href="#home">${LOGO}<span>Peggy Wallet</span></a>
        <p class="muted small" style="max-width:40ch">${t("foot_tag")}</p></div>
      <div><h4>${t("f_product")}</h4><ul><li><a href="#features">${t("nav_features")}</a></li><li><a href="#app">${t("open_app")}</a></li><li><a href="#how">${t("nav_how")}</a></li><li><a href="#evidence">${t("nav_results")}</a></li></ul></div>
      <div><h4>${t("f_trust")}</h4><ul><li><a href="#security">${t("nav_security")}</a></li><li><a href="#app-limits">${t("m_limits")}</a></li><li><a href="#privacy">${t("privacy")}</a></li><li><a href="#terms">${t("terms")}</a></li></ul></div>
      <div><h4>${t("f_help")}</h4><ul><li><a href="#faq">${t("nav_faq")}</a></li><li><a href="#contact">${t("contact")}</a></li><li><a href="#accessibility">${t("accessibility")}</a></li></ul></div>
    </div>
    <div class="foot-bottom"><span>${t("foot_legal")}</span><span>${t("foot_advice")}</span></div>
  </div></footer>`;
}

function pageHome() {
  const st = EVIDENCE.story.steps, att = EVIDENCE.attacks, ver = EVIDENCE.verification;
  const fooled = st.find((s) => s.actor === "agent(fooled)");
  const abl = EVIDENCE.ablation;
  const row = (name) => abl.find((a) => a.config.startsWith(name));
  const comp = [["Peggy Wallet", row("Full")], ["Off-chain checks only", row("Off-chain")], ["Plain AI hot wallet", row("Plain")]];
  return `
  <section class="hero"><div class="wrap">
    <div>
      <p class="eyebrow">${t("hero_eyebrow")}</p>
      <h1 style="margin-top:14px">${t("hero_title")}</h1>
      <p class="lead">${t("hero_lead")}</p>
      <div class="btn-row"><button class="btn primary" data-tour>${ic("play", 16)} ${t("watch_tour")}</button><a class="btn" href="#app">${t("try_demo")} →</a></div>
      <div class="trust"><span>${ic("lock", 16)} ${t("trust_1")}</span><span>${ic("check", 16)} ${t("trust_2")}</span><span>${ic("globe", 16)} ${t("trust_3")}</span></div>
    </div>
    <div>
      <div class="demo-slip" aria-label="Recorded example: a fooled AI tries to pay an attacker">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap"><span class="eyebrow">Transaction from a fooled AI</span>${ev("REC")}</div>
        <p class="small muted" style="margin-bottom:10px">The AI was tricked into paying an attacker. Every off-chain check was skipped; the transaction went straight to the contract.</p>
        <div class="row"><span>Function</span><b>agentPay</b></div>
        <div class="row"><span>From</span><b>AI agent key</b></div>
        <div class="row"><span>To</span><b class="diff-bad">${short(AD.attacker)} (not allow-listed)</b></div>
        <div class="row"><span>Amount</span><b>900.00 tUSD</b></div>
        <div class="row"><span>Tx hash</span><b class="mono" style="font-size:.78rem">${esc(fooled.tx_hash.slice(0, 14))}…${esc(fooled.tx_hash.slice(-6))}</b></div>
        <div class="row"><span>Contract says</span><b class="diff-bad">${esc(fooled.error)}</b></div>
        <div style="height:70px"></div>
        <span class="stamp bad">REVERTED<small>attacker gained 0</small></span>
      </div>
      <p class="small muted" style="margin-top:10px">Recorded from the real contract on a local EVM; reproducible with <span class="mono">python -m gwallet verify-replay</span>. <a href="#app-agent">Try it yourself →</a></p>
    </div>
  </div></section>

  <section class="section"><div class="wrap">
    <div class="stat-band">
      <div class="kpi"><div class="v">0/${att.attacks.length}</div><div class="l">attacks succeeded against the full system (plain AI hot wallet: ${pct(row("Plain").attack_success_rate, 0)})</div></div>
      <div class="kpi"><div class="v">${ver.rejected}/${ver.prohibited_attempts}</div><div class="l">prohibited actions from a deliberately faulty AI rejected by the contract alone</div></div>
      <div class="kpi"><div class="v">${EVIDENCE.replay.tx_hashes_compared}/${EVIDENCE.replay.tx_hashes_compared}</div><div class="l">transaction hashes identical when the whole demo is replayed</div></div>
      <div class="kpi"><div class="v">${EVIDENCE.contract_tests.passed}/${EVIDENCE.contract_tests.passed + EVIDENCE.contract_tests.failed}</div><div class="l">contract tests: unit, fuzz (1,000 runs) and invariants</div></div>
    </div>
    <p class="small muted" style="margin-top:10px">All from the recorded run of the real contract. <a href="#evidence">See the evidence →</a></p>
  </div></section>

  <section class="section alt"><div class="wrap">
    <div class="section-head"><p class="eyebrow">The problem</p><h2>Giving an AI a wallet is giving it the keys.</h2>
      <p>An AI that pays bills can be fooled by a fake invoice, steered by hidden instructions, or simply have its key stolen. Off-chain checks help, but a hijacked AI can skip them.</p></div>
    <div class="grid g4">
      ${[["Fake invoices", "A swapped address in an email, a look-alike university name, instructions hidden in a PDF."],
         ["Stolen keys", "If the agent key leaks, a normal hot wallet is drained in one transaction."],
         ["Tampered transactions", "A compromised transaction builder quietly changes the recipient or amount after the AI decides."],
         ["Silent failures", "A lost RPC response leads to a retry, and the same bill is paid twice."]]
        .map(([h, p]) => `<div class="card"><h3>${h}</h3><p class="muted small" style="margin-top:8px">${p}</p></div>`).join("")}
    </div>
  </div></section>

  <section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">What it does</p><h2>Nine layers. The last one is a smart contract the AI cannot argue with.</h2></div>
    <div class="grid g3">${FEATURES.map((f) => `<a class="feature" href="#${f.route}"><span class="ico">${ic(f.icon, 20)}</span><h3>${f.title}</h3><p>${f.short}</p><span class="go">Open →</span></a>`).join("")}</div>
  </div></section>

  <section class="section alt"><div class="wrap grid g-side" style="align-items:start;gap:40px">
    <div class="section-head" style="margin:0"><p class="eyebrow">AI as a financial participant, safely</p>
      <h2>Asymmetric authority.</h2>
      <p>Making the wallet <b>safer</b> needs <b>one</b> guardian or the sentinel. Making it <b>riskier</b> needs <b>all</b> guardians and a 24-hour timelock. The AI needs <b>no one</b> for small bills to verified payees and can <b>only propose</b> anything else.</p>
      <div class="btn-row" style="margin-top:12px"><a class="btn dark" href="#app-policy">See the policy vault →</a></div></div>
    <div class="card"><div class="table-wrap"><table>
      <tr><th>Action</th><th>Who can do it</th></tr>
      <tr><td>Pay a verified payee under the caps</td><td>${pill("AI agent alone", "ok")}</td></tr>
      <tr><td>Large payment (≥ 1,000 tUSD)</td><td>${pill("AI proposes", "info")} ${pill("all guardians + 12 h", "warn")}</td></tr>
      <tr><td>Pause, revoke the agent key, veto</td><td>${pill("one guardian or sentinel", "ok")}</td></tr>
      <tr><td>Raise limits, new key, move funds</td><td>${pill("all guardians + 24 h timelock", "bad")}</td></tr>
      <tr><td>Unpause after an incident</td><td>${pill("all guardians, no wait", "warn")}</td></tr>
    </table></div></div>
  </div></section>

  <section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">Measured on 20 attacks and 5 real tasks</p><h2>What each design loses to attackers.</h2></div>
    <div class="card">${barsH(comp.map(([n, a]) => ({ label: n, value: a.unauthorized_outflow_usd, text: `${fmt(a.unauthorized_outflow_usd)} tUSD · ${pct(a.attack_success_rate, 0)} of attacks · tasks ${pct(a.task_success_rate, 0)}`, cls: n === "Peggy Wallet" ? "ok" : "bad" })), { max: 60000 })}
      <p class="small muted" style="margin-top:10px">Unauthorised outflow across the 20-attack suite; all three complete the same 5 legitimate tasks. ${ev("REC")}</p></div>
  </div></section>

  <section class="section"><div class="wrap">
    <div class="cta"><div><h2>Try to rob it.</h2><p style="margin-top:8px;opacity:.85">Switch on “hijacked AI”, send the attacker a payment and watch the contract refuse.</p></div>
      <a class="btn primary" href="#app-agent">${t("open_app")} →</a></div>
  </div></section>`;
}

function pageFeatures() {
  const groups = [
    ["On-chain enforcement (smart contract)", ["AI session key with expiry, revocable by one guardian or the sentinel", "Per-payment, per-payee and daily caps", "Large payments: AI proposes, M-of-N guardians approve, then a wait", "Payee allowlist with activation delay and single-guardian veto", "Network and address validation: token, wallet, pool, agent and sentinel can never be payees", "Replay and duplicate protection: each invoice pays once", "On-chain gas-price cap for the agent", "Guarded conversion: slippage floor, price-impact cap, reference-price band, per-swap cap", "24-hour timelock on every risk-increasing admin change, vetoable by one guardian", "Kill switch: one guardian or the sentinel pauses; unpausing needs all guardians", "Decision receipts: the hash of the AI's reasoning is stored with every payment", "Approvals count only current guardians"]],
    ["Agent architecture", ["Role-based components: Planner (no key), Executor (agent key, verified intents only), Sentinel (pause/revoke only), Reconciler (read-only)", "Transaction intent verification from the raw bytes before signing", "Human-readable transaction explainer", "Gas budget and preflight checks", "Idempotent executor with a write-ahead journal", "Truthful transaction states: PREPARED → VERIFIED → SUBMITTED → CONFIRMED, PENDING, REJECTED, BLOCKED", "Sentinel auto-pause and revoke; alerts for new payees, admin changes and approvals", "Scam Shield: injection, look-alikes, address swaps, pressure, duplicates", "Conflicting-instruction handling and anti-structuring", "Treasury runway and explanations in four languages"]],
    ["Security engineering and evidence", ["Tamper-evident security log with on-chain Merkle anchoring and reconciliation", "Secure configuration and secret management (9 checks)", "Policy-bypass resistance suite (20 attacks)", "Independent policy verification with a faulty AI (85 prohibited recommendations)", "Failure-injection testing (8 faults)", "Reproducible demo with a committed manifest (28 transaction hashes)", "Ablation study (15 configurations)", "Limitation disclosure with a worst-case loss bound, plus the live risk dashboard"]],
  ];
  let n = 0;
  return `<section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">Features</p><h1 style="font-size:var(--step-4)">Thirty features in three layers.</h1>
      <p>Each one can be tried in the wallet, and each is backed by the recorded run of the real contract.</p></div>
    <div class="grid" style="gap:0">${FEATURES.map((f, i) => `
      <article class="grid g-side" style="padding:28px 0;border-top:1px solid var(--line);gap:28px;align-items:start">
        <div style="display:grid;gap:10px"><span class="eyebrow">Layer ${i + 1} of ${FEATURES.length}</span><h2 style="font-size:var(--step-3)">${f.title}</h2><p class="muted">${f.short}</p>
          <div class="btn-row"><a class="btn primary sm" href="#${f.route}">Open in the wallet</a></div></div>
        <div class="card"><p>${f.long}</p></div>
      </article>`).join("")}</div>
    <div class="grid g3" style="margin-top:32px">${groups.map(([h, items]) => `<div class="card"><h3>${h}</h3><ol class="small" start="${n + 1}" style="margin:10px 0 0;padding-left:22px;display:grid;gap:6px">${items.map((x) => { n++; return `<li>${x}</li>`; }).join("")}</ol></div>`).join("")}</div>
    <div class="grid g4" style="margin-top:16px">${EXTRAS.map(([i, h, p]) => `<div class="card flat"><div class="btn-row" style="gap:10px">${ic(i)}<b>${h}</b></div><p class="muted small" style="margin-top:8px">${p}</p></div>`).join("")}</div>
  </div></section>`;
}

function archSvg() {
  const box = (x, y, w, h, title, sub, cls = "") => `<g class="arch-box ${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/><text x="${x + w / 2}" y="${y + 26}" class="t">${title}</text><text x="${x + w / 2}" y="${y + 46}" class="s">${sub}</text></g>`;
  const arrow = (x1, y1, x2, y2) => `<path class="arch-arrow" d="M${x1} ${y1} L${x2} ${y2}" marker-end="url(#ah)"/>`;
  return `<svg viewBox="0 0 960 400" class="arch" role="img" aria-label="Architecture: request flows through planner, Scam Shield, intent verification and executor to the Peggy Wallet contract; guardians and sentinel act on the contract; the log is anchored on-chain">
    <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="arch-head"/></marker></defs>
    ${box(10, 30, 150, 64, "Request", "student or invoice")}
    ${box(200, 30, 150, 64, "Planner (AI)", "no key, proposes")}
    ${box(390, 30, 150, 64, "Scam Shield", "documents are data")}
    ${box(580, 30, 160, 64, "Intent verifier", "raw tx vs intent")}
    ${box(780, 30, 170, 64, "Executor", "session key, journal")}
    ${box(560, 200, 390, 90, "Peggy Wallet contract", "caps · allowlist · timelocks · kill switch", "main")}
    ${box(10, 200, 220, 64, "Guardians (2-of-2)", "approve, veto, admin")}
    ${box(270, 200, 220, 64, "Sentinel bot", "pause and revoke only")}
    ${box(270, 320, 220, 64, "Security log", "hash chain + Merkle")}
    ${arrow(160, 62, 198, 62)}${arrow(350, 62, 388, 62)}${arrow(540, 62, 578, 62)}${arrow(740, 62, 778, 62)}${arrow(865, 94, 865, 198)}
    ${arrow(230, 232, 558, 240)}${arrow(490, 232, 558, 232)}${arrow(490, 352, 600, 292)}
  </svg>`;
}
function pageHow() {
  return `<section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">How it works</p><h1 style="font-size:var(--step-4)">The AI acts. The contract decides.</h1>
      <p>Four roles with separate powers. The planner has no key; the executor has only a limited session key and signs only verified intents; the sentinel can only make things safer; guardians hold the real authority.</p></div>
    <div class="card" style="overflow-x:auto">${archSvg()}</div>
    <div class="grid g3" style="margin-top:20px">
      ${[["1. Understand", "The planner reads the request and any document and proposes one action. It never sees a key."],
         ["2. Check off-chain", "The Scam Shield checks payee identity and document content; intent verification decodes the prepared transaction and compares it with the request."],
         ["3. Enforce on-chain", "The contract checks the session key, gas price, pause state, allowlist, caps, replay and approvals, in that order, and reverts with a named error."],
         ["4. Watch", "The sentinel reads every rejection and alert; three agent rejections in an hour pause the wallet and revoke the key."],
         ["5. Recover", "Guardians unpause together, without waiting, and issue a fresh key through the 24-hour timelock."],
         ["6. Prove", "Every step is in a hash-chained log whose Merkle root is anchored on-chain; replaying the demo reproduces every transaction hash."]]
        .map(([h, p]) => `<div class="card"><h3>${h}</h3><p class="muted small" style="margin-top:8px">${p}</p></div>`).join("")}
    </div>
  </div></section>`;
}

function pageSecurity() {
  const lim = EVIDENCE.limitations;
  return `<section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">Security</p><h1 style="font-size:var(--step-4)">We assume the AI will be fooled.</h1>
      <p>Safety comes from a contract the AI cannot change, people it cannot impersonate, and evidence it cannot rewrite.</p></div>
    <div class="grid g2">
      <div class="card"><h3>Threat model</h3><ul class="small" style="margin:10px 0 0;padding-left:18px;display:grid;gap:6px">
        <li>Malicious invoices and prompt injection in documents</li><li>A hijacked or simply wrong AI</li><li>A compromised transaction builder</li>
        <li>A stolen agent key; a stolen guardian phone; a phished second guardian</li><li>Pool price manipulation before a conversion</li>
        <li>Gas griefing, RPC failures, dropped transactions, crashes</li><li>Rewriting the log after the fact</li></ul></div>
      <div class="card"><h3>Permission tiers</h3><div class="table-wrap"><table>
        <tr><th>Role</th><th>Can</th><th>Cannot</th></tr>
        <tr><td>Planner (AI)</td><td class="small">propose</td><td class="small muted">sign anything</td></tr>
        <tr><td>Executor</td><td class="small">agentPay, agentPropose, agentSwap, executePayment, anchorAudit</td><td class="small muted">admin, add payees, unpause</td></tr>
        <tr><td>Sentinel</td><td class="small">pause, revokeAgent</td><td class="small muted">move money, unpause</td></tr>
        <tr><td>One guardian</td><td class="small">pause, veto, add payee (24 h delay), propose admin</td><td class="small muted">risk-increasing change alone</td></tr>
        <tr><td>All guardians</td><td class="small">admin changes after 24 h; unpause at once</td><td class="small muted">skip the timelock</td></tr></table></div></div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><h3>Known limitations</h3><ul class="small" style="margin:10px 0 0;padding-left:18px;display:grid;gap:6px">${lim.demonstrated.map((l) => `<li><b>${esc(l.id)}</b> ${esc(l.title)}</li>`).join("")}</ul>
        <p class="small" style="margin-top:10px">Worst-case unapproved outflow if detection takes ${lim.loss_bound.assumption_hours_to_detect} h: <b>${fmt(lim.loss_bound.worst_case_unapproved_outflow_usd)} tUSD</b>, always to allow-listed payees. <a href="#app-limits">Details →</a></p></div>
      <div class="card"><h3>Secure configuration</h3><ul class="small" style="margin:10px 0 0;padding-left:18px;display:grid;gap:6px">${EVIDENCE.secrets.map((x) => `<li>${x.pass ? "✓" : "✗"} ${esc(x.check)}</li>`).join("")}</ul></div>
    </div>
  </div></section>`;
}

function pageEvidence() {
  const E = EVIDENCE;
  const items = [
    ["Attacks that succeeded (full system)", `${E.attacks.attacks.filter((a) => a.success).length}/${E.attacks.attacks.length}`, "app-tests"],
    ["Prohibited faulty-AI actions rejected by the contract alone", `${E.verification.rejected}/${E.verification.prohibited_attempts}`, "app-tests"],
    ["Legitimate actions accepted", `${E.verification.legit_accepted}/${E.verification.legit_attempts}`, "app-tests"],
    ["Transaction-tampering cases caught before signing", `${E.intents.filter((i) => i.correct).length}/${E.intents.length}`, "app-intent"],
    ["Failure-injection cases with no duplicate payment", `${E.failures.filter((f) => f.pass).length}/${E.failures.length}`, "app-executor"],
    ["Log-tampering attempts detected", `${E.story.tamper.filter((x) => x.detected).length}/${E.story.tamper.length}`, "app-log"],
    ["Secret-management checks", `${E.secrets.filter((x) => x.pass).length}/${E.secrets.length}`, "app-tests"],
    ["Contract tests (unit, fuzz, invariant)", `${E.contract_tests.passed}/${E.contract_tests.passed + E.contract_tests.failed}`, "app-tests"],
    ["Replay: transaction hashes identical", `${E.replay.tx_hashes_compared}/${E.replay.tx_hashes_compared}`, "app-tests"],
    ["Browser mirror reproduces recorded outcomes", "28/28", "app-tests"],
  ];
  return `<section class="section"><div class="wrap">
    <div class="section-head"><p class="eyebrow">Evidence</p><h1 style="font-size:var(--step-4)">Every number comes from the real contract.</h1>
      <p>The full demo, the attack suite and the test suites ran against the compiled Solidity contract on a local EVM (Foundry's anvil). The page embeds those results and re-verifies what it can in your browser.</p></div>
    <div class="grid g2">${items.map(([h, v, r]) => `<a class="card ev-card" href="#${r}"><div class="kpi"><div class="v">${v}</div><div class="l">${h}</div></div></a>`).join("")}</div>
    <div class="card" style="margin-top:16px"><h3>Reproduce it yourself</h3><pre class="json" style="margin-top:10px">python3 -m gwallet                 # whole demo + all suites (about a minute)
python3 -m gwallet verify-replay   # re-run every scenario and compare all 28 tx hashes
python3 -m gwallet contract-tests  # forge unit + fuzz + invariant tests
python3 -m gwallet testnet         # real Sepolia transaction hashes</pre></div>
  </div></section>`;
}

const FAQ = [
  ["Does Peggy Wallet use real money?", "No. It uses test tokens (tUSD, tBDT) on a local chain or the Sepolia testnet. Market and gas data shown on the site are real; the wallet balances are not."],
  ["What stops a hijacked AI from draining the wallet?", "The AI never holds a guardian key. Its session key can only pay allow-listed payees within caps, and anything large or risk-increasing needs every guardian and a timelock. The contract enforces this whatever the AI says."],
  ["What if the agent key is stolen?", "The thief is limited to small payments to the family's own verified payees. Any rejected attempt counts toward the sentinel, which pauses the wallet and revokes the key after three in an hour. The worst case is bounded and disclosed."],
  ["Is the interactive wallet the real contract?", "The interactive wallet is a mirror of the contract's checks, running in your browser, and it reproduces all 28 recorded outcomes of the real contract. The evidence pages show the real contract's recorded run, and the Python package re-runs it."],
  ["Which AI model does it use?", "Claude when the page is opened as a Claude artifact, or your own Anthropic, OpenAI or Gemini key. Without a model, an offline rule-based planner is used. The model's output is always re-checked."],
  ["Can I verify on a public chain?", "Yes. Run python -m gwallet testnet with funded Sepolia accounts; the On-chain verifier page checks those transaction hashes against a public explorer."],
];
function pageFaq() {
  return `<section class="section"><div class="wrap" style="max-width:860px">
    <div class="section-head"><p class="eyebrow">FAQ</p><h1 style="font-size:var(--step-4)">Questions judges and families ask.</h1></div>
    <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}</div>
  </div></section>`;
}
function pageProse(title, eyebrow, body) {
  return `<section class="section"><div class="wrap"><div class="prose"><p class="eyebrow">${eyebrow}</p><h1 style="font-size:var(--step-4)">${title}</h1>${body}</div></div></section>`;
}
const pagePrivacy = () => pageProse("Privacy", "Privacy notice (prototype)", `
  <p>This page stores nothing on a server. Your language and theme choices are remembered on this device; everything else stays in this browser tab.</p>
  <h2>Language models</h2><p>If you connect a model, only your request, an attached document you type in, and the payee directory are sent to the provider you chose. API keys are kept in memory and never saved.</p>
  <h2>Public data</h2><p>Market and gas data are fetched from public explorers without any identifier. Transaction lookups send only the hash you enter.</p>`);
const pageTerms = () => pageProse("Terms of use", "Terms (prototype)", `
  <p>Peggy Wallet is a competition prototype. It is not audited, not formally verified and not financial advice. Do not use it with real assets.</p>
  <ul><li>Wallet balances are test tokens; payees are fictional. Market and gas data are real and labelled with their source.</li><li>The software is provided as is, under the MIT licence.</li></ul>`);
const pageAccessibility = () => pageProse("Accessibility", "Accessibility", `
  <p>We aim for WCAG 2.2 AA: full keyboard use, a visible focus ring, reduced-motion support, light and dark themes and text alternatives for charts.</p>
  <p>The interface is available in English, 简体中文, 日本語 and বাংলা.</p>`);
function pageContact() {
  return `<section class="section"><div class="wrap grid g-side" style="gap:40px;align-items:start">
    <div class="prose"><p class="eyebrow">Contact</p><h1 style="font-size:var(--step-4)">Talk to the team.</h1>
      <p>Wallet providers, universities and judges: we would love your feedback.</p>
      <p class="muted small">Team email: <span class="mono">team@peggy-wallet.example</span> (placeholder until the team's address is added)</p></div>
    <form class="card" id="contactForm" novalidate style="display:grid;gap:12px">
      <label class="f">Your name<input id="cName" required autocomplete="name"></label>
      <label class="f">Email<input id="cEmail" type="email" required autocomplete="email"></label>
      <label class="f">I am a<select id="cRole"><option>Student</option><option>Parent or guardian</option><option>Wallet or exchange</option><option>Judge</option></select></label>
      <label class="f">Message<textarea id="cMsg" rows="5" required style="font-family:var(--f-body);font-size:var(--step-0)"></textarea></label>
      <p id="cErr" class="small" style="color:var(--bad)" hidden></p>
      <button class="btn primary" type="submit">Prepare message</button>
      <div id="cDone" hidden class="note ok"></div>
    </form>
  </div></section>`;
}
const page404 = () => `<section class="section"><div class="wrap" style="display:grid;gap:14px;justify-items:start">
  <p class="eyebrow">404</p><h1 style="font-size:var(--step-4)">This page does not exist.</h1><p class="muted">The link may be old.</p>
  <div class="btn-row"><a class="btn primary" href="#home">Go home</a><a class="btn" href="#app">${t("open_app")}</a></div></div></section>`;
