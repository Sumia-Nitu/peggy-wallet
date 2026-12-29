/* ===================================================================== router & boot */
const SITE = { home: pageHome, features: pageFeatures, how: pageHow, security: pageSecurity, evidence: pageEvidence, faq: pageFaq,
  privacy: pagePrivacy, terms: pageTerms, contact: pageContact, accessibility: pageAccessibility,
  login: pageLogin, signup: pageSignup, forgot: pageForgot, reset: pageReset, account: pageAccount };
const AUTH_ROUTES = ["login", "signup", "forgot", "reset", "account"];
const TITLES = { home: "Peggy Wallet", features: "Features", how: "How it works", security: "Security", evidence: "Evidence", faq: "FAQ",
  privacy: "Privacy", terms: "Terms", contact: "Contact", accessibility: "Accessibility", login: "Sign in", signup: "Create account", forgot: "Reset password", reset: "Reset password", account: "Account" };

function currentRoute() {
  const h = (location.hash || "#home").slice(1).split("?")[0];
  if (h === "" || h === "main" || h === "tour") return { kind: "site", id: "home" };
  if (h === "app") return { kind: "app", id: "overview" };
  if (h.startsWith("app-")) return M[h.slice(4)] ? { kind: "app", id: h.slice(4) } : { kind: "404" };
  return SITE[h] ? { kind: "site", id: h } : { kind: "404" };
}

let lastRouteKey = "";
function render() {
  if (!Auth.ready) return;
  const r = currentRoute();
  if (r.kind === "app" && !Auth.user && !Auth.guest) { location.replace(`#login?next=${r.id === "overview" ? "app" : "app-" + r.id}`); return; }
  if (r.kind === "site" && (r.id === "login" || r.id === "signup") && Auth.user) { location.replace("#account"); return; }
  const key = r.kind + ":" + r.id;
  const scrollY = window.scrollY;
  let inner, mount = null, active;
  if (r.kind === "site") { inner = SITE[r.id](); active = r.id; }
  else if (r.kind === "app") { const res = M[r.id](); inner = appShell(r.id, res.html); mount = res.mount; active = "app"; }
  else { inner = page404(); active = ""; }
  document.body.className = `lang-${S.lang}${TOUR.on ? " touring" : ""}`;
  document.documentElement.lang = (LANGS.find((l) => l.id === S.lang) || LANGS[0]).html;
  $("#root").innerHTML = siteHeader(active) + `<main id="main" tabindex="-1">${inner}</main>` + siteFooter();
  document.title = r.kind === "app" ? `${t("m_" + r.id)} · Peggy Wallet` : r.kind === "site" ? (r.id === "home" ? "Peggy Wallet" : `${TITLES[r.id]} · Peggy Wallet`) : "Not found · Peggy Wallet";
  bindShell();
  if (mount) mount($("#main"));
  if (r.kind === "site" && r.id === "contact") bindContact();
  if (r.kind === "site" && AUTH_ROUTES.includes(r.id)) bindAuthPage(r.id);
  if (TOUR.on) { const s0 = STEPS[TOUR.i]; if (s0 && !TOUR.busy) setTimeout(() => tourFocus(s0.focus), 50); }
  if (key !== lastRouteKey) { window.scrollTo(0, 0); lastRouteKey = key; } else window.scrollTo(0, scrollY);
  $$("[data-tour]").forEach((b) => b.onclick = () => tourStart());
}

function setTheme(v) {
  if (v === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
  store.set("theme", v); Auth.savePrefs({ theme: v });
}
function setLang(v) { if (!I18N[v]) return; S.lang = v; store.set("lang", v); Auth.savePrefs({ lang: v }); render(); if (TOUR.on) tourRender(); }

function bindShell() {
  $("#themeBtn").onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    setTheme(cur === "dark" ? "light" : "dark");
  };
  $("#langSel").onchange = (e) => setLang(e.target.value);
  const mb = $("#menuBtn");
  mb.onclick = () => { const n = $("#nav"); const open = n.classList.toggle("open"); mb.setAttribute("aria-expanded", open); };
  $$("#nav a").forEach((a) => a.addEventListener("click", () => $("#nav").classList.remove("open")));
  const skip = $("[data-skip]");
  skip.onclick = (e) => { e.preventDefault(); $("#main").focus(); };
}

function bindContact() {
  $("#contactForm").onsubmit = (e) => {
    e.preventDefault();
    const name = $("#cName").value.trim(), email = $("#cEmail").value.trim(), msg = $("#cMsg").value.trim();
    const err = !name ? "Please add your name." : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? "Please add a valid email address so we can reply." : msg.length < 10 ? "Please write a message of at least 10 characters." : "";
    $("#cErr").hidden = !err; $("#cErr").textContent = err;
    if (err) return;
    const text = `From: ${name} <${email}> (${$("#cRole").value})\n\n${msg}`;
    $("#cDone").hidden = false;
    $("#cDone").innerHTML = `This prototype cannot send email. Your message is ready to copy and send to the team address above.<pre class="json" style="white-space:pre-wrap;margin-top:8px">${esc(text)}</pre><button class="btn sm" type="button" id="cCopy" style="margin-top:8px">Copy message</button>`;
    $("#cCopy").onclick = (ev2) => copyText(text, ev2.target);
  };
}

async function boot() {
  const th = store.get("theme", "system");
  if (th !== "system") document.documentElement.dataset.theme = th;
  resetDemo();
  await Auth.init();
  applyUserPrefs();
  window.addEventListener("hashchange", render);
  render();
  detectClaude();
  loadLive();
  if (location.hash === "#tour") setTimeout(tourStart, 400);
}
boot();
