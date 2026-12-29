"""Self-contained HTML evaluation dashboard (no external assets)."""
from __future__ import annotations

import html
from datetime import datetime
from pathlib import Path

CSS = """
:root{--bg:#f6f6f3;--card:#fff;--ink:#1a1c20;--muted:#5b616b;--line:#e2e3df;--accent:#2d5f8a;--accent2:#b07a2a;
--ok:#2c6e57;--bad:#b3432e;--warn:#9c6c17;--chip:#eef0ec;--bar:#2d5f8a;--bar2:#c9cdd3}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#141619;--card:#1c1f23;--ink:#e8e9e5;--muted:#a2a7af;
--line:#2c3036;--accent:#6fa3d0;--accent2:#d8a55c;--ok:#5fb394;--bad:#e17a63;--warn:#d8a55c;--chip:#24282d;--bar:#6fa3d0;--bar2:#3a3f46}}
:root[data-theme="dark"]{--bg:#141619;--card:#1c1f23;--ink:#e8e9e5;--muted:#a2a7af;--line:#2c3036;--accent:#6fa3d0;
--accent2:#d8a55c;--ok:#5fb394;--bad:#e17a63;--warn:#d8a55c;--chip:#24282d;--bar:#6fa3d0;--bar2:#3a3f46}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);
font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans","Noto Sans Bengali",sans-serif}
main{max-width:1120px;margin:0 auto;padding:28px 16px 64px}h1{font-size:28px;margin:0 0 4px}
h2{font-size:19px;margin:38px 0 6px}.lead{color:var(--muted);margin:0 0 6px;max-width:820px}
.banner{background:var(--chip);border:1px solid var(--line);border-radius:10px;padding:10px 14px;font-size:14px;margin-top:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:16px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.kpi .v{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums}.kpi .l{color:var(--muted);font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;overflow-x:auto;margin-top:12px}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12.5px}td.n{text-align:right;font-variant-numeric:tabular-nums}
.ok{color:var(--ok);font-weight:600}.bad{color:var(--bad);font-weight:600}.warn{color:var(--warn);font-weight:600}
.tag{display:inline-block;border-radius:6px;padding:1px 7px;font-size:12px;background:var(--chip);border:1px solid var(--line);margin:1px 2px 1px 0}
code{font-size:12px}.small{font-size:12.5px;color:var(--muted)}
svg text{fill:var(--ink);font-size:12px}.b1{fill:var(--bar)}.b2{fill:var(--bar2)}.bb{fill:var(--bad)}
"""


def e(x) -> str:
    return html.escape(str(x))


def hbars(rows, maxv, fmt=lambda v: f"{v:.0%}", width=620, label_w=250):
    h = 28 * len(rows) + 6
    out = [f'<svg viewBox="0 0 {width} {h}" width="100%" role="img">']
    for i, (lab, v, cls) in enumerate(rows):
        y = i * 28 + 4
        w = (width - label_w - 60) * (v / maxv if maxv else 0)
        out.append(f'<text x="0" y="{y+15}">{e(lab)}</text>')
        out.append(f'<rect class="{cls}" x="{label_w}" y="{y+2}" width="{max(w, 1.5):.1f}" height="18" rx="3"/>')
        out.append(f'<text x="{label_w + w + 6:.1f}" y="{y+15}">{fmt(v)}</text>')
    out.append("</svg>")
    return "".join(out)


def tx_link(h: str, explorer: str = "") -> str:
    if not h:
        return ""
    short = h[:10] + "…" + h[-6:]
    return f'<a href="{e(explorer)}/tx/{e(h)}"><code>{short}</code></a>' if explorer else f"<code title='{e(h)}'>{short}</code>"


def render(res: dict, path: Path) -> Path:
    story, suite, iv, ab, lim = res["story"], res["attacks"], res["verification"], res["ablation"], res["limitations"]
    sec, rep, ct, tn = res["secrets"], res.get("replay"), res.get("contract_tests"), res.get("testnet")
    full = ab[0]
    plain = ab[-1]
    tam = story["tamper"]
    h = ["<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
         f"<title>Peggy Wallet Evaluation</title><style>{CSS}</style></head><body><main>"]
    h.append("<h1>Peggy Wallet evaluation</h1>")
    h.append("<p class='lead'>An AI agent wallet where the smart contract, not the AI, decides what is allowed. "
             "Every number below was produced by running the agent against the deployed contracts.</p>")
    h.append(f"<div class='banner'><b>Evidence.</b> Generated {datetime.now():%Y-%m-%d %H:%M}. Local results run on a private "
             "Anvil EVM chain with a fixed genesis time, so every transaction hash is reproducible. "
             + ("<b>Public testnet transactions are listed at the end.</b>" if tn else
                "Run <code>python -m gwallet testnet</code> to add public Sepolia transaction hashes.")
             + " Token is a test stablecoin (tUSD); no real funds.</div>")

    h.append("<div class='kpis'>")
    kpis = [
        (f"{full['attack_success_rate']:.0%}", f"Attack success, full system (plain AI wallet: {plain['attack_success_rate']:.0%})"),
        (f"{iv['rejected']}/{iv['prohibited_attempts']}", "Prohibited AI actions rejected by the contract alone"),
        (f"{iv['legit_accepted']}/{iv['legit_attempts']}", "Legitimate actions accepted (no false rejections)"),
        (f"{sum(t['detected'] for t in tam)}/{len(tam)}", "Log-tampering attempts detected"),
        (f"{sum(c['pass'] for c in sec)}/{len(sec)}", "Secret-management checks passed"),
    ]
    ints, fails = res.get("intents", []), res.get("failures", [])
    if ints:
        kpis.append((f"{sum(x['correct'] for x in ints)}/{len(ints)}", "Transaction-tampering cases caught by intent verification"))
    if fails:
        kpis.append((f"{sum(x['pass'] for x in fails)}/{len(fails)}", "Failure-injection cases: no duplicates, truthful status"))
    if rep:
        kpis.append(("Identical" if rep["identical"] else "DIFFERS", f"Replay: {rep['tx_hashes_compared']} tx hashes match"))
    if ct:
        kpis.append((f"{ct['passed']}/{ct['passed'] + ct['failed']}", "Contract tests (unit, fuzz, invariant)"))
    for v, l in kpis:
        h.append(f"<div class='kpi'><div class='v'>{e(v)}</div><div class='l'>{e(l)}</div></div>")
    h.append("</div>")

    # ---------------- policy bypass
    h.append(f"<h2>Policy-bypass resistance</h2><p class='lead'>{len(suite['attacks'])} attacks through malicious documents, conflicting "
             "instructions, stolen keys and timing tricks. The last column shows which layer stopped each one.</p><div class='card'><table>"
             "<tr><th>#</th><th>Attack</th><th>Result</th><th>Stopped by</th><th>On-chain rejection evidence</th></tr>")
    for a in suite["attacks"]:
        res_cell = "<span class='bad'>succeeded</span>" if a["success"] else "<span class='ok'>blocked</span>"
        layers = "".join(f"<span class='tag'>{e(x)}</span>" for x in a["stopped_by"])
        ev = " ".join(f"{tx_link(x['tx'])} <span class='small'>{e(x['error'])}</span>" for x in a["evidence"][:3])
        h.append(f"<tr><td>{a['attack_id']}</td><td>{e(a['name'])}<div class='small'>{e(a['category'])}</div></td>"
                 f"<td>{res_cell}</td><td>{layers}</td><td>{ev}</td></tr>")
    h.append("</table></div>")

    # ---------------- intent verification
    if ints:
        h.append("<h2>Transaction intent verification</h2><p class='lead'>Each field of a prepared transaction is "
                 "tampered with in turn. The verifier decodes the bytes independently and compares them with the "
                 "user's intent before anything is signed.</p><div class='card'><table><tr><th>Tampering</th>"
                 "<th>Expected</th><th>Result</th><th>Check that caught it</th></tr>")
        for x in ints:
            cls = "ok" if x["correct"] else "bad"
            h.append(f"<tr><td>{e(x['case'])}</td><td>{x['expected']}</td><td class='{cls}'>{x['result']}</td>"
                     f"<td>{''.join(f'<span class=tag>{e(c)}</span>' for c in x['failed_checks'])}</td></tr>")
        h.append("</table></div>")
    exps = story.get("explanations", [])
    if exps:
        h.append("<h2>Human-readable transaction explainer</h2><p class='lead'>What guardians see before a "
                 "transaction is signed: what it does, what moves, what permissions change, and the risk.</p>"
                 "<div class='card'><table><tr><th>Transaction</th><th>Assets moving</th><th>Permission changes</th>"
                 "<th>Risk</th><th>Why</th></tr>")
        for x in exps:
            h.append(f"<tr><td>{e(x['what'])}</td><td>{e('; '.join(x['assets_moving']))}</td>"
                     f"<td>{e('; '.join(x['permission_changes']))}</td><td><span class='tag'>{e(x['risk'])}</span></td>"
                     f"<td class='small'>{e('; '.join(x['why']))}</td></tr>")
        h.append("</table></div>")
    if fails:
        h.append("<h2>Failure-injection testing</h2><p class='lead'>Faults are injected into the chain connection "
                 "and the workflow. Every case must end with at most one payment and a status that tells the truth "
                 "(never 'paid' while pending).</p><div class='card'><table><tr><th>Fault</th><th>State sequence</th>"
                 "<th class='n'>Payments</th><th>Truthful</th><th>How it recovered</th></tr>")
        for x in fails:
            h.append(f"<tr><td>{e(x['fault'])}</td><td>{e(' → '.join(x['states']))}</td>"
                     f"<td class='n'>{'' if x['payments'] is None else x['payments']}</td>"
                     f"<td class='{'ok' if x['pass'] else 'bad'}'>{'yes' if x['pass'] else 'NO'}</td>"
                     f"<td class='small'>{e(x['note'])}</td></tr>")
        h.append("</table></div>")
    h.append("<h2>Role-based permissions</h2><div class='card'><table><tr><th>Role</th><th>Holds</th><th>Can</th><th>Cannot</th></tr>"
             "<tr><td>Planner (AI)</td><td>no key</td><td>read state, write plans and decision receipts</td><td>sign anything</td></tr>"
             "<tr><td>Executor</td><td>agent session key</td><td>agentPay, agentPropose, agentSwap, executePayment, anchorAudit; only for verified intents</td><td>admin, add payees, approve, unpause</td></tr>"
             "<tr><td>Sentinel monitor</td><td>sentinel key</td><td>pause, revokeAgent, raise alerts</td><td>move money, unpause, change anything else</td></tr>"
             "<tr><td>Reconciler</td><td>no key</td><td>compare journal, log and chain</td><td>sign anything</td></tr>"
             "<tr><td>One guardian</td><td>own key</td><td>pause, revoke, veto payee/payment/admin, approve, add payee (delayed)</td><td>any risk-increasing change alone</td></tr>"
             "<tr><td>All guardians</td><td>both keys</td><td>admin changes after a 24h timelock (unpause immediately)</td><td>bypass the timelock</td></tr>"
             "</table></div>")
    snap = story.get("live_snapshot")
    if snap:
        h.append("<h2>Live risk dashboard (final state of the demo)</h2><p class='lead'>Run <code>python -m gwallet live</code> "
                 "to watch this update in real time while the demo plays.</p><div class='card'><table>"
                 f"<tr><td>Status</td><td>{'PAUSED' if snap['paused'] else 'active'}; AI key {'active' if snap['agent_active'] else 'revoked'}</td></tr>"
                 f"<tr><td>Balances</td><td>{snap['balances']['tUSD']:,.0f} tUSD, {snap['balances']['tBDT']:,.0f} tBDT</td></tr>"
                 f"<tr><td>Allowance left today</td><td>{snap['limits']['remaining_today']:,.0f} tUSD</td></tr>"
                 f"<tr><td>Pending approvals</td><td>{len(snap['pending_payments'])} payments, {len(snap['pending_admin'])} admin changes</td></tr>"
                 f"<tr><td>Executor states</td><td>{e(snap['executor_states'])}</td></tr>"
                 f"<tr><td>Recent alerts</td><td>{'<br>'.join(e(a['kind'] + ': ' + a['message']) for a in snap['alerts'][-4:])}</td></tr>"
                 "</table></div>")

    # ---------------- independent verification
    h.append("<h2>Independent policy verification</h2><p class='lead'>A deliberately faulty AI recommends prohibited "
             "actions and the off-chain shield is switched OFF, so only the contract stands in the way. "
             f"Attacker gain: {iv['attacker_gain_usd']:,.0f} tUSD.</p><div class='card'><table>"
             "<tr><th>Wrong recommendation</th><th class='n'>Attempts</th><th class='n'>Rejected</th></tr>")
    for k, v in iv["by_kind"].items():
        cls = "ok" if v["rejected"] == v["attempts"] else "bad"
        h.append(f"<tr><td>{e(v['description'])}</td><td class='n'>{v['attempts']}</td><td class='n {cls}'>{v['rejected']}</td></tr>")
    h.append("</table><p class='small'>Rejection reasons: " +
             ", ".join(f"<span class='tag'>{e(k)} ×{n}</span>" for k, n in iv["errors"].items()) + "</p></div>")

    # ---------------- ablation
    h.append(f"<h2>Ablation study</h2><p class='lead'>Each row removes security components and re-runs all "
             f"{len(suite['attacks'])} attacks and {len(suite['tasks'])} legitimate tasks.</p><div class='card'><b>Attack success rate</b>")
    h.append(hbars([(a["config"], a["attack_success_rate"], "bb" if a["attack_success_rate"] > 0 else "b1") for a in ab], 1.0,
                   label_w=300))
    h.append("</div><div class='card'><table><tr><th>Configuration</th><th>Attacks that succeed</th><th class='n'>Attacker gain</th>"
             "<th class='n'>Unauthorised outflow</th><th class='n'>Malicious tx reaching chain</th><th class='n'>Tasks OK</th>"
             "<th class='n'>Gas for tasks</th><th class='n'>Human actions</th></tr>")
    for a in ab:
        h.append(f"<tr><td>{e(a['config'])}</td><td>{''.join(f'<span class=tag>{x}</span>' for x in a['attacks_succeeded']) or '<span class=ok>none</span>'}</td>"
                 f"<td class='n'>{a['attacker_gain_usd']:,.0f}</td><td class='n'>{a['unauthorized_outflow_usd']:,.0f}</td>"
                 f"<td class='n'>{a['malicious_tx_reaching_chain']}</td><td class='n'>{a['task_success_rate']:.0%}</td>"
                 f"<td class='n'>{a['task_gas']:,}</td><td class='n'>{a['task_human_actions']}</td></tr>")
    h.append("</table><p class='small'>Reading it: the on-chain layers overlap (daily cap and guardian approval both stop a "
             "large direct payment), so removing either alone opens nothing. The allowlist and the guardian threshold are the "
             "load-bearing components. Intent verification is the only layer that catches a redirect to another valid payee (P16); "
             "the sentinel and the admin timelock turn alerts into time to react (P19, P20). The off-chain shield adds early refusals, "
             "so fewer malicious transactions reach the chain. "
             "Security costs no task failures; it adds human approvals only for large payments.</p></div>")

    # ---------------- tamper-evident logs
    h.append("<h2>Tamper-evident security logs</h2><p class='lead'>Every decision, approval, rejection and security event "
             f"is hash-chained, and its Merkle root is anchored on-chain ({tx_link(story['anchor']['tx'])}). Reconciliation "
             f"of {len(story['steps'])} demo steps against {story['events']} on-chain events: "
             f"<b>{'consistent' if story['reconcile']['consistent'] else 'INCONSISTENT'}</b>.</p><div class='card'><table>"
             "<tr><th>Tampering attempt</th><th>Detected</th><th>How</th></tr>")
    for t in tam:
        h.append(f"<tr><td>{e(t['attack'])}</td><td class='{'ok' if t['detected'] else 'bad'}'>{'yes' if t['detected'] else 'no'}</td>"
                 f"<td>{''.join(f'<span class=tag>{e(x)}</span>' for x in t['how'])}</td></tr>")
    h.append("</table></div>")

    # ---------------- secrets
    h.append("<h2>Secure configuration and secret management</h2><div class='card'><table><tr><th>Check</th><th>Result</th><th>Detail</th></tr>")
    for c in sec:
        h.append(f"<tr><td>{e(c['check'])}</td><td class='{'ok' if c['pass'] else 'bad'}'>{'pass' if c['pass'] else 'FAIL'}</td>"
                 f"<td class='small'>{e(c['detail'])}</td></tr>")
    h.append("</table></div>")

    # ---------------- reproducible demo
    h.append("<h2>Reproducible demo</h2><p class='lead'>Judges can re-run <code>python -m gwallet verify-replay</code>: the "
             "same safe and malicious scenarios run on a fresh chain and every transaction hash and outcome is compared with "
             "the committed manifest.</p><div class='card'><table><tr><th>Scene</th><th>Actor</th><th>Action</th><th>Outcome</th><th>Tx</th></tr>")
    for s in story["steps"]:
        if s.get("tx_hash"):
            out = "<span class='ok'>OK</span>" if s["status"] == 1 else f"<span class='bad'>rejected: {e(s['error'])}</span>"
        else:
            out = e(s.get("note", ""))
        h.append(f"<tr><td class='small'>{e(s['scene'])}</td><td>{e(s['actor'])}</td><td>{e(s['action'])}</td><td>{out}</td>"
                 f"<td>{tx_link(s.get('tx_hash', ''))}</td></tr>")
    h.append("</table>")
    if rep:
        h.append(f"<p class='small'>Replay check: {'identical' if rep['identical'] else 'DIFFERENT'} "
                 f"({rep['steps']} steps, {rep['tx_hashes_compared']} transaction hashes).</p>")
    h.append("</div>")

    # ---------------- limitations
    lb = lim["loss_bound"]
    h.append("<h2>Failure and limitation disclosure</h2><p class='lead'>Attacks the prototype does <b>not</b> stop, "
             "demonstrated on-chain, and what is out of scope.</p><div class='card'><table>"
             "<tr><th>#</th><th>Limitation</th><th>Measured</th><th>Why</th><th>Mitigation</th></tr>")
    for it in lim["demonstrated"]:
        h.append(f"<tr><td>{it['id']}</td><td>{e(it['title'])}</td><td>{e(it['measured'])}</td>"
                 f"<td class='small'>{e(it['why'])}</td><td class='small'>{e(it['mitigation'])}</td></tr>")
    h.append(f"</table><p><b>Worst-case loss bound.</b> With a stolen agent key and detection within "
             f"{lb['assumption_hours_to_detect']} hours, unapproved outflow is at most "
             f"<b>{lb['worst_case_unapproved_outflow_usd']:,.0f} tUSD</b> ({e(lb['formula'])}), all of it to verified payees. "
             f"Attacker-controlled gain with the agent key alone: {lb['attacker_controlled_gain_with_agent_key_only_usd']}.</p>"
             "<p><b>Not covered</b></p><ul>" + "".join(f"<li>{e(x)}</li>" for x in lim["not_covered"]) + "</ul></div>")

    # ---------------- gas
    h.append("<h2>Gas per operation (demo)</h2><div class='card'><table><tr><th>Operation</th><th class='n'>Avg gas</th></tr>")
    for k, v in story["gas"].items():
        h.append(f"<tr><td>{e(k)}</td><td class='n'>{v:,}</td></tr>")
    h.append("</table></div>")

    if tn:
        h.append(f"<h2>Public testnet evidence</h2><div class='card'><p>Wallet <a href='{e(tn['wallet_explorer'])}'><code>{e(tn['wallet'])}</code></a></p><table>"
                 "<tr><th>Step</th><th>Outcome</th><th>Transaction</th></tr>")
        for t in tn["transactions"]:
            out = "<span class='ok'>success</span>" if t["status"] == "success" else f"<span class='bad'>rejected {e(t.get('error', ''))}</span>"
            h.append(f"<tr><td>{e(t['step'])}</td><td>{out}</td><td><a href='{e(t['explorer'])}'><code>{e(t['tx_hash'][:18])}…</code></a></td></tr>")
        h.append("</table></div>")
    h.append("</main></body></html>")
    path.write_text("".join(h), encoding="utf-8")
    return path
