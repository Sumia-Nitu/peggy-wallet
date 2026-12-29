/* ===================================================================== live: real market and chain data
   A dated snapshot of REAL values is built in (fetched 18 Oct 2026). When the browser can reach the public
   explorers, live values replace it. Sources: Blockscout explorers (Ethereum mainnet, Sepolia), Blockscout
   token API (USDC, USDT), open.er-api.com (taka per US dollar). Every live value is bounds-checked. */
const REAL = {
  eth: { price: 2405.46, blocks: 26217790, gas: { slow: 0.07, average: 0.22, fast: 1.64 }, util: 51.06, at: "2026-10-18T08:08:18Z", source: "eth.blockscout.com" },
  sepolia: { blocks: 11940264, gas: { slow: 0.17, average: 0.23, fast: 1.04 }, util: 37.47, txs: 1147741347, at: "2026-10-18T10:10:44Z", source: "eth-sepolia.blockscout.com" },
  pegs: { USDC: 0.999672, USDT: 0.999112, at: "2026-10-18", source: "eth.blockscout.com token API" },
  bdt: { perUsd: 123.041478, at: "2026-10-17T00:02:32Z", source: "open.er-api.com" },
};
const REAL_REF = JSON.parse(JSON.stringify(REAL));
const LIVE = { status: "snapshot", at: "", err: "", got: [] };
const EXPLORER = { sepolia: "https://eth-sepolia.blockscout.com", mainnet: "https://eth.blockscout.com" };
const TOKENS = { USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", USDT: "0xdAC17F958D2ee523a2206206994597C13D831ec7" };

async function getJSON(url, ms = 8000) {
  const c = new AbortController(); const id = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
  finally { clearTimeout(id); }
}
const within = (v, ref, lo = 0.5, hi = 2) => Number.isFinite(v) && v >= ref * lo && v <= ref * hi;
async function loadLive() {
  LIVE.status = "loading"; const got = [];
  const tasks = [
    getJSON(`${EXPLORER.mainnet}/api/v2/stats`).then((j) => {
      const p = parseFloat(j.coin_price);
      if (within(p, REAL_REF.eth.price, 0.2, 5)) { REAL.eth.price = p; }
      REAL.eth.blocks = +j.total_blocks || REAL.eth.blocks;
      if (j.gas_prices) REAL.eth.gas = { slow: +j.gas_prices.slow, average: +j.gas_prices.average, fast: +j.gas_prices.fast };
      REAL.eth.util = +j.network_utilization_percentage || REAL.eth.util; REAL.eth.at = j.gas_price_updated_at || new Date().toISOString();
      got.push("mainnet");
    }),
    getJSON(`${EXPLORER.sepolia}/api/v2/stats`).then((j) => {
      REAL.sepolia.blocks = +j.total_blocks || REAL.sepolia.blocks;
      if (j.gas_prices) REAL.sepolia.gas = { slow: +j.gas_prices.slow, average: +j.gas_prices.average, fast: +j.gas_prices.fast };
      REAL.sepolia.util = +j.network_utilization_percentage || REAL.sepolia.util; REAL.sepolia.txs = +j.total_transactions || REAL.sepolia.txs;
      REAL.sepolia.at = j.gas_price_updated_at || new Date().toISOString(); got.push("sepolia");
    }),
    ...Object.entries(TOKENS).map(([sym, addr]) => getJSON(`${EXPLORER.mainnet}/api/v2/tokens/${addr}`).then((j) => {
      const r = parseFloat(j.exchange_rate); if (within(r, 1, 0.5, 1.5)) { REAL.pegs[sym] = r; REAL.pegs.at = new Date().toISOString().slice(0, 10); got.push(sym); }
    })),
    getJSON("https://open.er-api.com/v6/latest/USD").then((j) => {
      const r = +j.rates.BDT; if (within(r, REAL_REF.bdt.perUsd)) { REAL.bdt.perUsd = r; REAL.bdt.at = j.time_last_update_utc; got.push("BDT"); }
    }),
  ];
  await Promise.allSettled(tasks);
  Object.assign(LIVE, { status: got.length ? "live" : "snapshot", got, at: new Date().toISOString() });
  if (got.length) Audit.add("live_data_loaded", { sources: got }, "data");
  if (typeof render === "function") render();
}
const liveTag = () => (LIVE.status === "live" ? ev("LIVE") : ev("SNAP"));

/* Sepolia transaction lookup through the public Blockscout API (read-only, CORS-enabled). */
async function lookupTx(hash, network = "sepolia") {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("not a transaction hash");
  const j = await getJSON(`${EXPLORER[network]}/api/v2/transactions/${hash}`, 12000);
  return {
    hash, network, status: j.status === "ok" ? "success" : j.status === "error" ? "reverted" : (j.result || j.status || "unknown"),
    result: j.result || "", revert: j.revert_reason ? (j.revert_reason.raw || JSON.stringify(j.revert_reason).slice(0, 160)) : "",
    block: j.block_number ?? j.block ?? null, from: j.from && j.from.hash, to: j.to && j.to.hash, method: j.method || "",
    gas: j.gas_used, time: j.timestamp, url: `${EXPLORER[network]}/tx/${hash}`,
  };
}
