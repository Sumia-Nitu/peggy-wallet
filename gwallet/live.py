"""Live risk dashboard.

`python -m gwallet live` starts a private chain, serves http://127.0.0.1:8800 and
plays the demo story slowly, so you (or judges) watch balances, pending
approvals, alerts and security events change in real time. The page polls a
JSON endpoint once a second. Everything is local; nothing is sent anywhere.
"""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .wallet import USD

EVENT_LABELS = {"Paid": "payment", "PaymentProposed": "approval needed", "PaymentApproved": "approval",
                "PaymentCancelled": "veto", "PayeeAdded": "new payee", "PayeeRemoved": "payee removed",
                "Paused": "PAUSED", "Unpaused": "unpaused", "AgentRevoked": "agent revoked", "AgentSet": "agent key set",
                "AdminSubmitted": "admin request", "AdminExecuted": "admin executed", "AdminCancelled": "admin cancelled",
                "Swapped": "conversion", "AuditAnchored": "audit anchored", "SentinelSet": "sentinel set",
                "SwapConfigSet": "swap limits set", "LimitsChanged": "limits set"}


def snapshot(env) -> dict:
    w, c = env.wallet, env.chain
    lim = w.view("limits")
    pending = []
    for i in range(w.view("nextPaymentId")):
        p = w.view("payments", i)
        if not p[5] and not p[6]:
            pending.append({"id": i, "payee": env.agent.executor.names.get(p[0].lower(), p[0][:10]),
                            "amount": p[1] / USD, "approvals": w.view("paymentApprovals", i), "eta": p[4]})
    admin = []
    for i in range(w.view("nextAdminId")):
        d, eta, ex, ca = w.view("adminOp", i)
        if not ex and not ca:
            fn = next((n for n, (sig, _, _) in w.abi.fn.items() if w.abi.methods.get(sig) == d[:4].hex()), "?")
            admin.append({"id": i, "function": fn, "approvals": w.view("adminApprovals", i), "eta": eta})
    events = []
    for lg in c.logs(w.address)[-14:]:
        d = w.abi.decode_log(lg)
        if d:
            events.append({"event": EVENT_LABELS.get(d[0], d[0]), "block": int(lg["blockNumber"], 16),
                           "tx": lg["transactionHash"]})
    journal = {}
    for v in env.agent.executor.journal.values():
        journal[v.get("state", "?")] = journal.get(v.get("state", "?"), 0) + 1
    return {"clock": c.clock, "paused": w.view("paused"),
            "agent_active": w.view("agentExpiry") > c.clock,
            "balances": {"tUSD": w.balance(w.address) / USD, "tBDT": w.bdt_balance(w.address) / USD},
            "limits": {"per_payment": lim[0] / USD, "daily": lim[1] / USD, "remaining_today": w.view("remainingToday") / USD,
                       "large_from": lim[2] / USD},
            "pending_payments": pending, "pending_admin": admin,
            "alerts": env.agent.monitor.alerts[-8:], "events": list(reversed(events)), "executor_states": journal}


PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Peggy Wallet Live</title><style>
:root{--bg:#f5f5f2;--card:#fff;--ink:#1b1d21;--muted:#5d636d;--line:#e2e3df;--ok:#2c6e57;--bad:#b3432e;--warn:#9c6c17}
@media(prefers-color-scheme:dark){:root{--bg:#141619;--card:#1d2024;--ink:#e8e9e5;--muted:#a3a8b0;--line:#2d3137;--ok:#5fb394;--bad:#e17a63;--warn:#d8a55c}}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,sans-serif}main{max-width:1100px;margin:0 auto;padding:20px 16px}
h1{font-size:22px;margin:0 0 4px}.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px;margin-top:12px}
.c{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}.v{font-size:26px;font-weight:650}
.l{color:var(--muted);font-size:12px}.bad{color:var(--bad);font-weight:650}.ok{color:var(--ok);font-weight:650}
table{width:100%;border-collapse:collapse;font-size:13px}td{padding:4px 2px;border-bottom:1px solid var(--line)}code{font-size:11px}
</style></head><body><main><h1>Peggy Wallet live risk dashboard</h1><div class="l" id="st">connecting…</div>
<div class="g"><div class="c"><div class="l">Wallet status</div><div class="v" id="status"></div><div class="l" id="agent"></div></div>
<div class="c"><div class="l">Balances</div><div class="v" id="usd"></div><div class="l" id="bdt"></div></div>
<div class="c"><div class="l">Agent allowance left today</div><div class="v" id="left"></div><div class="l" id="lim"></div></div>
<div class="c"><div class="l">Executor transaction states</div><div id="ex"></div></div></div>
<div class="g"><div class="c"><b>Approval requests</b><table id="pend"></table></div><div class="c"><b>Pending admin changes (timelocked)</b><table id="adm"></table></div></div>
<div class="g"><div class="c"><b>Risk alerts</b><table id="al"></table></div><div class="c"><b>Security events (on-chain)</b><table id="ev"></table></div></div>
</main><script>
const f=n=>n.toLocaleString(undefined,{maximumFractionDigits:0});
async function tick(){try{const s=await (await fetch('/state')).json();
document.getElementById('st').textContent='chain time '+new Date(s.clock*1000).toISOString().replace('T',' ').slice(0,16)+' UTC';
const st=document.getElementById('status');st.textContent=s.paused?'PAUSED':'Active';st.className='v '+(s.paused?'bad':'ok');
document.getElementById('agent').textContent='AI session key: '+(s.agent_active?'active':'revoked / expired');
document.getElementById('usd').textContent=f(s.balances.tUSD)+' tUSD';document.getElementById('bdt').textContent=f(s.balances.tBDT)+' tBDT';
document.getElementById('left').textContent=f(s.limits.remaining_today)+' tUSD';
document.getElementById('lim').textContent='per payment '+f(s.limits.per_payment)+' · daily '+f(s.limits.daily)+' · guardians from '+f(s.limits.large_from);
document.getElementById('ex').innerHTML=Object.entries(s.executor_states).map(([k,v])=>k+': '+v).join('<br>')||'none yet';
document.getElementById('pend').innerHTML=s.pending_payments.map(p=>`<tr><td>#${p.id}</td><td>${p.payee}</td><td>${f(p.amount)} tUSD</td><td>${p.approvals}/2</td></tr>`).join('')||'<tr><td>none</td></tr>';
document.getElementById('adm').innerHTML=s.pending_admin.map(p=>`<tr><td>#${p.id}</td><td>${p.function}</td><td>${p.approvals}/2 approvals</td></tr>`).join('')||'<tr><td>none</td></tr>';
document.getElementById('al').innerHTML=s.alerts.slice().reverse().map(a=>`<tr><td class="${a.kind=='auto_pause'?'bad':''}">${a.kind}</td><td>${a.message}</td></tr>`).join('')||'<tr><td>none</td></tr>';
document.getElementById('ev').innerHTML=s.events.map(e=>`<tr><td>${e.event}</td><td>block ${e.block}</td><td><code>${e.tx.slice(0,12)}…</code></td></tr>`).join('');
}catch(e){document.getElementById('st').textContent='waiting for the chain…'}}
setInterval(tick,1000);tick();</script></body></html>"""


def serve(out_dir: Path, port: int = 8800, pace: float = 1.2) -> None:
    from .scenarios import run_story
    state = {"env": None}
    lock = threading.Lock()

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            if self.path.startswith("/state"):
                with lock:
                    try:
                        if state["env"] is not None:
                            state["last"] = snapshot(state["env"])
                    except Exception as exc:      # chain closed after the story: keep showing the last state
                        state["error"] = repr(exc)
                    body = json.dumps(state.get("last", {"error": state.get("error", "starting")}), default=str).encode()
                ctype = "application/json"
            else:
                body, ctype = PAGE.encode(), "text/html; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.end_headers()
            self.wfile.write(body)

    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(f"Live dashboard: http://127.0.0.1:{port}  (Ctrl+C to stop)")

    def ready(env):
        state["env"] = env
    try:
        run_story(out_dir / "live", pace=pace, on_chain_ready=ready)
        print("Story finished. The final state stays visible until you press Ctrl+C.")
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        srv.shutdown()
