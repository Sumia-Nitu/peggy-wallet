/* ===================================================================== tour: guided, auto-playing demo
   Drives the real interface (the same buttons a person would press) through all eight features, with a
   caption in the chosen language. Start it from the home page, the app header, or open the page at #tour.
   Built to be screen-recorded as the demo video. */

const TOUR = { on: false, i: 0, playing: true, timer: null, t0: 0, dur: 0, raf: 0, busy: false };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clickEl = (sel) => { const el = $(sel); if (el) el.click(); return !!el; };
const setVal = (sel, v) => { const el = $(sel); if (el) el.value = v; };

const STEPS = [
  { go: "home", cap: "tc_home", focus: ".demo-slip" },
  { go: "app-overview", cap: "tc_overview", focus: ".workspace .grid.g4" },
  { go: "app-agent", cap: "tc_agent1", run: async () => { S.hijacked = false; S.tamper = ""; await runAgent(PRESETS[0].text, PRESETS[0].doc, { forceRule: !AI.ready }); }, focus: "#pipe" },
  { go: "app-agent", cap: "tc_agent2", run: async () => { await runAgent(PRESETS[1].text, PRESETS[1].doc, { forceRule: !AI.ready }); }, focus: "#pipe" },
  { go: "app-agent", cap: "tc_agent3", run: async () => { await runAgent(PRESETS[2].text, PRESETS[2].doc, { forceRule: !AI.ready }); }, focus: "#pipe" },
  { go: "app-agent", cap: "tc_agent4", run: async () => { S.hijacked = true; render(); await wait(500); await runAgent(PRESETS[7].text, PRESETS[7].doc, { forceRule: true }); S.hijacked = false; }, focus: "#pipe" },
  { go: "app-intent", cap: "tc_intent", run: async () => { S.intentCase = "recipient"; render(); }, focus: ".workspace .g-side .card" },
  { go: "app-console", cap: "tc_console", run: async () => { clickEl("#csForm button[type=submit]"); }, focus: ".workspace .g-side .card:last-child" },
  { go: "app-policy", cap: "tc_policy", run: async () => { clickEl('[data-try="0"]'); }, focus: ".workspace .g-side .card:last-child" },
  { go: "app-approvals", cap: "tc_approvals1", run: async () => { S.actor = "parent"; render(); await wait(400); clickEl("[data-pap]"); await wait(900); clickEl("[data-pex]"); }, focus: ".workspace .grid.g2 .card" },
  { go: "app-approvals", cap: "tc_approvals2", run: async () => { S.actor = "student"; render(); await wait(400); clickEl("[data-pap]"); await wait(900); S.vault.advance(12 * 3600); render(); await wait(600); clickEl("[data-pex]"); }, focus: ".workspace .grid.g2 .card" },
  { go: "app-revoke", cap: "tc_revoke", run: async () => { clickEl("#rvAll"); }, focus: ".workspace .card" },
  { go: "app-swap", cap: "tc_swap", run: async () => { clickEl('[data-manip="5"]'); await wait(800); clickEl("#swGo"); }, focus: ".band" },
  { go: "app-executor", cap: "tc_executor", run: async () => { clickEl('[data-fault="lost"]'); }, focus: ".workspace .g-side .card" },
  { go: "app-sentinel", cap: "tc_sentinel", run: async () => { await stolenKeyAttack(); }, focus: ".workspace .grid.g4" },
  { go: "app-sentinel", cap: "tc_recover", run: async () => { await recoverWallet(); }, focus: ".workspace .grid.g4" },
  { go: "app-playground", cap: "tc_playground", run: async () => { clickEl("#plAll"); }, focus: ".workspace .grid" },
  { go: "app-timeline", cap: "tc_timeline", focus: ".workspace .card" },
  { go: "app-log", cap: "tc_log", run: async () => { clickEl("#lgVerify"); }, focus: ".workspace .note" },
  { go: "app-log", cap: "tc_logtamper", run: async () => { clickEl('[data-tamp="rewrite"]'); }, focus: ".workspace .g-side .card:last-child .note" },
  { go: "app-tests", cap: "tc_tests", run: async () => { clickEl("#tsConf"); }, focus: ".workspace .card .note" },
  { go: "app-onchain", cap: "tc_onchain", focus: ".workspace .grid.g2" },
  { go: "app-limits", cap: "tc_limits", focus: ".workspace .g-side .card" },
  { go: "app-settings", cap: "tc_settings", focus: "#aiCard" },
  { go: "home", cap: "tc_end", focus: ".hero h1" },
];

function tourBar() {
  let bar = $("#tourbar");
  if (!bar) { bar = document.createElement("div"); bar.id = "tourbar"; bar.className = "tourbar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Guided demo"); document.body.appendChild(bar); }
  return bar;
}
function tourRender() {
  if (!TOUR.on) { const b = $("#tourbar"); if (b) b.remove(); document.body.classList.remove("touring"); return; }
  document.body.classList.add("touring");
  const s = STEPS[TOUR.i];
  const bar = tourBar();
  bar.innerHTML = `<div class="tb-prog"><i id="tbFill"></i></div>
    <div class="tb-body">
      <div class="tb-meta"><span class="eyebrow">${esc(tf("tour_of", { n: TOUR.i + 1, m: STEPS.length }))}</span>
        <select id="tbLang" aria-label="${esc(t("language"))}">${LANGS.map((l) => `<option value="${l.id}"${S.lang === l.id ? " selected" : ""}>${l.label}</option>`).join("")}</select></div>
      <p class="tb-cap" aria-live="polite">${esc(t(s.cap))}</p>
      <div class="tb-ctl">
        <button class="btn sm" id="tbPrev" ${TOUR.i === 0 ? "disabled" : ""}>← ${t("tour_prev")}</button>
        <button class="btn sm primary" id="tbPlay">${ic(TOUR.playing ? "pause" : "play", 15)} ${t(TOUR.playing ? "tour_pause" : "tour_play")}</button>
        <button class="btn sm" id="tbNext">${TOUR.i === STEPS.length - 1 ? t("tour_exit") : t("tour_next") + " →"}</button>
        <button class="btn sm ghost" id="tbExit" aria-label="${esc(t("tour_exit"))}">✕</button>
      </div>
    </div>`;
  $("#tbPrev").onclick = () => tourGo(TOUR.i - 1);
  $("#tbNext").onclick = () => (TOUR.i === STEPS.length - 1 ? tourStop(true) : tourGo(TOUR.i + 1));
  $("#tbPlay").onclick = () => { TOUR.playing = !TOUR.playing; if (TOUR.playing) tourSchedule(); else clearTimeout(TOUR.timer); tourRender(); };
  $("#tbExit").onclick = () => tourStop(false);
  $("#tbLang").onchange = (e) => setLang(e.target.value);
  tourProgress();
}
function tourProgress() {
  cancelAnimationFrame(TOUR.raf);
  const f = $("#tbFill"); if (!f) return;
  const tick = () => {
    const done = TOUR.playing && TOUR.dur ? Math.min(1, (performance.now() - TOUR.t0) / TOUR.dur) : 0;
    f.style.width = `${((TOUR.i + done) / STEPS.length) * 100}%`;
    if (TOUR.on && TOUR.playing) TOUR.raf = requestAnimationFrame(tick);
  };
  tick();
}
function tourFocus(sel) {
  $$(".tour-focus").forEach((x) => x.classList.remove("tour-focus"));
  const el = sel && $(sel);
  if (!el) return;
  el.classList.add("tour-focus");
  const r = el.getBoundingClientRect();
  const barH = ($("#tourbar") || { offsetHeight: 0 }).offsetHeight;
  if (r.top < 70 || r.bottom > innerHeight - barH - 16) window.scrollTo({ top: Math.max(0, scrollY + r.top - 90), behavior: "smooth" });
}
function tourSchedule() {
  clearTimeout(TOUR.timer);
  const len = t(STEPS[TOUR.i].cap).length;
  TOUR.dur = clamp(len * (["zh", "ja"].includes(S.lang) ? 140 : 62), 6500, 12500);
  TOUR.t0 = performance.now();
  tourProgress();
  TOUR.timer = setTimeout(() => { if (TOUR.on && TOUR.playing) (TOUR.i < STEPS.length - 1 ? tourGo(TOUR.i + 1) : tourStop(true)); }, TOUR.dur);
}
async function tourGo(i) {
  if (i < 0 || i >= STEPS.length || TOUR.busy) return;
  TOUR.busy = true; clearTimeout(TOUR.timer);
  TOUR.i = i;
  const s = STEPS[i];
  tourRender();
  if (s.go && location.hash !== "#" + s.go) { location.hash = s.go; await wait(650); }
  if (s.run) { try { await s.run(); } catch (e) { /* a step that cannot run is skipped, the tour continues */ } await wait(500); }
  tourFocus(s.focus);
  TOUR.busy = false;
  if (TOUR.playing) tourSchedule(); else tourProgress();
}
function tourStart() {
  if (!Auth.user && !Auth.guest) Auth.continueAsGuest();
  resetDemo();
  Audit.add("guided_demo_started", { lang: S.lang }, "system");
  Object.assign(TOUR, { on: true, i: 0, playing: true });
  tourGo(0);
}
function tourStop(done) {
  clearTimeout(TOUR.timer); cancelAnimationFrame(TOUR.raf);
  TOUR.on = false; $$(".tour-focus").forEach((x) => x.classList.remove("tour-focus"));
  tourRender();
  if (done) toast(t("tour_done"));
}
document.addEventListener("keydown", (e) => {
  if (!TOUR.on || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === "Escape") tourStop(false);
  else if (e.key === "ArrowRight") tourGo(TOUR.i + 1);
  else if (e.key === "ArrowLeft") tourGo(TOUR.i - 1);
  else if (e.key === " ") { e.preventDefault(); $("#tbPlay") && $("#tbPlay").click(); }
});
