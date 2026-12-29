// Loads the website's classic scripts into one isolated context, like the browser does.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "src");
export function load(files) {
  const store = new Map();
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const ctx = vm.createContext({ console, TextEncoder, crypto: globalThis.crypto, btoa, atob, localStorage, sessionStorage: localStorage, Date, Math, JSON, setTimeout,
    APP_AUTH: { id: "test", name: "Test", points: [] }, Auth: { user: null }, I18N: { en: {}, zh: {}, ja: {}, bn: {} }, S: { lang: "en" } });
  for (const f of files) vm.runInContext(readFileSync(join(SRC, f), "utf8"), ctx, { filename: f });
  return (expr) => vm.runInContext(expr, ctx);
}
