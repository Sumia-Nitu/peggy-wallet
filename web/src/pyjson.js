/* ===================================================================== pyjson: verify Python-written hash chains in the browser
   The security log is written by Python: hash = sha256(json.dumps(record_without_hash, sort_keys=True,
   separators=(",", ":"), ensure_ascii=True)). To recompute it byte for byte, numbers must keep their exact
   source text (600.0 stays "600.0"), keys are sorted, and non-ASCII is escaped as \uXXXX like Python. */
class PyNum { constructor(raw) { this.raw = raw; } valueOf() { return Number(this.raw); } toJSON() { return Number(this.raw); } }
function pyParse(text) {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\n\r".includes(text[i])) i++; };
  const val = () => {
    ws();
    const c = text[i];
    if (c === "{") { i++; const o = {}; ws(); if (text[i] === "}") { i++; return o; }
      for (;;) { ws(); const k = str(); ws(); i++; o[k] = val(); ws(); if (text[i] === ",") { i++; continue; } i++; return o; } }
    if (c === "[") { i++; const a = []; ws(); if (text[i] === "]") { i++; return a; }
      for (;;) { a.push(val()); ws(); if (text[i] === ",") { i++; continue; } i++; return a; } }
    if (c === '"') return str();
    if (text.startsWith("true", i)) { i += 4; return true; }
    if (text.startsWith("false", i)) { i += 5; return false; }
    if (text.startsWith("null", i)) { i += 4; return null; }
    const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 40));
    if (!m) throw new Error("bad JSON at " + i);
    i += m[0].length; return new PyNum(m[0]);
  };
  const str = () => { let j = i + 1, out = "";
    for (;;) { const ch = text[j];
      if (ch === '"') { i = j + 1; return out; }
      if (ch === "\\") { const n = text[j + 1];
        if (n === "u") { out += String.fromCharCode(parseInt(text.slice(j + 2, j + 6), 16)); j += 6; continue; }
        out += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "/": "/", "\\": "\\", '"': '"' }[n]; j += 2; continue; }
      out += ch; j++; } };
  const v = val(); return v;
}
function pyStr(s) {
  let o = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (ch === '"') o += '\\"'; else if (ch === "\\") o += "\\\\"; else if (ch === "\n") o += "\\n"; else if (ch === "\r") o += "\\r";
    else if (ch === "\t") o += "\\t"; else if (ch === "\b") o += "\\b"; else if (ch === "\f") o += "\\f";
    else if (cp < 0x20 || cp > 0x7e) {
      if (cp > 0xffff) { const v = cp - 0x10000; o += "\\u" + (0xd800 + (v >> 10)).toString(16).padStart(4, "0") + "\\u" + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0"); }
      else o += "\\u" + cp.toString(16).padStart(4, "0");
    } else o += ch;
  }
  return o + '"';
}
function pyCanon(v) {
  if (v === null) return "null";
  if (v === true) return "true"; if (v === false) return "false";
  if (v instanceof PyNum) return v.raw;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "string") return pyStr(v);
  if (Array.isArray(v)) return "[" + v.map(pyCanon).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => pyStr(k) + ":" + pyCanon(v[k])).join(",") + "}";
}
const GENESIS = "0".repeat(64);
function verifyPyChain(records) {
  let prev = GENESIS;
  for (let i = 0; i < records.length; i++) {
    const r = records[i]; const body = {}; for (const k of Object.keys(r)) if (k !== "hash") body[k] = r[k];
    if (r.prev !== prev || sha256(pyCanon(body)) !== r.hash || Number(r.seq) !== i) return { ok: false, at: i };
    prev = r.hash;
  }
  return { ok: true, at: null };
}
function pyMerkle(hashes) {
  let layer = hashes.length ? hashes.slice() : [GENESIS];
  while (layer.length > 1) { if (layer.length % 2) layer.push(layer[layer.length - 1]); const n = []; for (let i = 0; i < layer.length; i += 2) n.push(sha256(layer[i] + layer[i + 1])); layer = n; }
  return layer[0];
}
