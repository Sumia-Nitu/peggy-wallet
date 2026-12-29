/* ===================================================================== core
   Utilities, seeded randomness, dates, SHA-256, sample data. Everything here
   is deterministic so judges see the same numbers on every load. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 0) => (n == null || isNaN(n)) ? "–" : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (p, d = 1) => (p == null || isNaN(p)) ? "–" : (p * 100).toFixed(d) + "%";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function rng(seed) {             // mulberry32
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function pick(r, dist) { let x = r(), acc = 0; for (const [v, p] of dist) { acc += p; if (x < acc) return v; } return dist[dist.length - 1][0]; }
function quantile(sorted, q) { if (!sorted.length) return NaN; const i = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1); return sorted[i]; }

/* ---------------------------------------------------------------- dates */
const DAY = 86400000;
const TODAY = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const dayDiff = (a, b) => Math.round((b - a) / DAY);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fdate = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const fdateShort = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/* ---------------------------------------------------------------- SHA-256 (sync, for the audit chain) */
function sha256(ascii) {
  const rr = (v, a) => (v >>> a) | (v << (32 - a));
  const K = [], H = [];
  let primeCounter = 0; const isComposite = {};
  for (let c = 2; primeCounter < 64; c++) {
    if (!isComposite[c]) {
      for (let i = 0; i < 313; i += c) isComposite[i] = c;
      H[primeCounter] = (Math.pow(c, 0.5) * 4294967296) | 0;
      K[primeCounter++] = (Math.pow(c, 1 / 3) * 4294967296) | 0;
    }
  }
  const bytes = new TextEncoder().encode(ascii);
  const words = [];
  const len = bytes.length;
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << ((3 - i) % 4) * 8;
  words[len >> 2] |= 0x80 << ((3 - len) % 4) * 8;
  const bitLen = len * 8;
  const total = (((len + 8) >> 6) + 1) * 16;
  words[total - 1] = bitLen;
  for (let i = 0; i < total; i++) words[i] = words[i] | 0;
  let hash = H.slice(0, 8);
  for (let j = 0; j < total; j += 16) {
    const w = words.slice(j, j + 16);
    const old = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + K[i] +
        (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
      const t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(t1 + t2) | 0].concat(hash);
      hash[4] = (hash[4] + t1) | 0;
      hash.length = 8;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
  }
  return hash.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}
const canon = (o) => JSON.stringify(o, Object.keys(o).sort());
function canonDeep(o) {
  if (Array.isArray(o)) return "[" + o.map(canonDeep).join(",") + "]";
  if (o && typeof o === "object") return "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + canonDeep(o[k])).join(",") + "}";
  return JSON.stringify(o);
}

const CONFUSABLES = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ӏ": "l", "Ι": "I", "Ο": "O", "Α": "A", "Ε": "E", "Ν": "N", "Κ": "K", "Μ": "M", "Τ": "T", "Β": "B", "ν": "v", "ο": "o", "0": "o", "1": "l" };
const skeleton = (s) => (s || "").normalize("NFKC").split("").map((c) => CONFUSABLES[c] || c).join("").toLowerCase().replace(/[^a-z0-9]/g, "");
const clone = (o) => JSON.parse(JSON.stringify(o));
const store = {
  get(k, d) { try { const v = localStorage.getItem("gw_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("gw_" + k, JSON.stringify(v)); } catch { /* storage may be blocked */ } },
};


/* ---------------------------------------------------------------- toast */
function toast(msg) {
  const host = $("#toasts");
  const el = document.createElement("div");
  el.className = "toast"; el.setAttribute("role", "status"); el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); toast("Copied to clipboard"); }
  catch { const ta = document.createElement("textarea"); ta.value = text; btn.after(ta); ta.select(); toast("Select-all is ready: press Ctrl+C / ⌘C"); }
}


function gauge(p, label) {
  const cls = p >= 0.95 ? "ok" : p >= 0.8 ? "warn" : "bad";
  return `<div class="kpi gauge"><div class="v">${pct(p, 1)}</div><div class="meter ${cls === "ok" ? "" : cls}"><i style="width:${(p * 100).toFixed(1)}%"></i></div><div class="l">${esc(label)}</div></div>`;
}

/* ---------------------------------------------------------------- icons (inline, stroke) */
const ICON = {
  wallet: '<path d="M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H5a1 1 0 01-1-1V7z"/><path d="M4 7l11-3v3"/><circle cx="16" cy="13.5" r="1.2"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  cpu: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"/><path d="M7.5 15h9"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  bolt: '<path d="M13 3L5 13h6l-1 8 8-10h-6l1-8z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z"/>',
  play: '<path d="M8 5.5v13l10.5-6.5L8 5.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  wave: '<path d="M3 15c3 0 3-6 6-6s3 6 6 6 3-6 6-6"/><path d="M3 20h18"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19c.8-3.2 3-5 5.5-5s4.7 1.8 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.4c2.3.3 4 1.9 4.6 4.6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2c0 3 6 3 6 8M18 7v2c0 3-6 3-6 8"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  heal: '<path d="M4 12a8 8 0 0114-5.3M20 12a8 8 0 01-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
  check: '<path d="M5 12l4 4 10-10"/>',
  log: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1 2h6l1-2h5"/>',
  theme: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 000 17z" fill="currentColor"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
};
const ic = (k, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

const LOGO = `<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2.5l11 4.6v7.6c0 7-4.6 12.6-11 14.8C9.6 27.3 5 21.7 5 14.7V7.1L16 2.5z" fill="var(--accent)"/><path d="M20.4 11.6a5 5 0 1 0 .6 5.2h-4.2" fill="none" stroke="var(--accent-ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const EVTAG = {
  SIM: ["sim", "Interactive mirror of the contract rules, running in your browser", "SIMULATED"],
  REC: ["ver", "Recorded from the real contract on a local EVM (anvil); reproducible with verify-replay", "RECORDED RUN"],
  VER: ["ver", "Recomputed and checked in your browser", "VERIFIED"],
  LIVE: ["live", "Fetched live from a public source", "LIVE"],
  SNAP: ["snap", "Real data, dated snapshot built into the page", "SNAPSHOT"],
  AI: ["ai", "Written by a connected language model", "AI"],
  CHAIN: ["live", "Read from a public blockchain", "ON-CHAIN"],
  TEST: ["", "Test tokens only (tUSD, tBDT); no real assets", "TEST TOKENS"],
};
const ev = (k) => { const [c, title, label] = EVTAG[k]; return `<span class="ev ${c}" title="${title}">${label}</span>`; };
