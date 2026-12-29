/* ===================================================================== web3login: Connect wallet + Sign-In with Ethereum (EIP-4361)
   Uses the browser wallet (MetaMask or any EIP-1193 provider). The signature is verified in the browser with
   ethers.js (loaded on demand from a pinned CDN version). Nothing is sent to a server, and no transaction is made.
   Inside a Claude artifact there is no browser wallet; the page says so and offers email or guest sign-in. */
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ETHERS_URL = "https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js";
const CHAINS = { 1: "Ethereum", 11155111: "Sepolia", 31337: "Local (anvil)", 8453: "Base", 137: "Polygon" };
const Web3 = {
  address: null, chainId: null, balance: null, provider: null,
  available() { return typeof window !== "undefined" && !!window.ethereum; },
  async connect() {
    if (!this.available()) throw new Error(t("w_nowallet"));
    const eth = window.ethereum;
    const accts = await eth.request({ method: "eth_requestAccounts" });
    if (!accts || !accts.length) throw new Error("No account was shared.");
    this.address = accts[0].toLowerCase();
    this.chainId = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    try { this.balance = parseInt(await eth.request({ method: "eth_getBalance", params: [this.address, "latest"] }), 16) / 1e18; } catch { this.balance = null; }
    if (eth.on && !this.listening) { this.listening = true; eth.on("accountsChanged", () => { if (Auth.user && Auth.user.address) { Auth.signOut().then(render); } }); eth.on("chainChanged", (c) => { this.chainId = parseInt(c, 16); render(); }); }
    return this.address;
  },
  siweMessage(address, chainId, nonce) {
    const host = location.host || "peggy-wallet.local";
    const uri = /^https?:/.test(location.protocol) ? location.origin : "https://peggy-wallet.local";
    return `${host} wants you to sign in with your Ethereum account:\n${toChecksumSafe(address)}\n\nSign in to Peggy Wallet. This request will not trigger a transaction or cost any gas.\n\nURI: ${uri}\nVersion: 1\nChain ID: ${chainId}\nNonce: ${nonce}\nIssued At: ${new Date().toISOString()}\nExpiration Time: ${new Date(Date.now() + 10 * 60000).toISOString()}`;
  },
  async signIn() {
    const address = await this.connect();
    await loadScriptOnce(ETHERS_URL);   // needed first: EIP-4361 requires the EIP-55 checksummed address
    const nonce = randomHex(8);
    const message = this.siweMessage(address, this.chainId, nonce);
    const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const signature = await window.ethereum.request({ method: "personal_sign", params: [hex, address] });
    const recovered = window.ethers.verifyMessage(message, signature).toLowerCase();
    if (recovered !== address) throw new Error("The signature does not match the connected account.");
    const user = { address, name: short(address), since: Math.floor(Date.now() / 1000), method: "Sign-In with Ethereum", chainId: this.chainId, activity: [{ kind: "siwe_login", at: Math.floor(Date.now() / 1000) }] };
    try { sessionStorage.setItem(`${APP_AUTH.id}:wallet`, JSON.stringify({ user, message, signature, expires: Date.now() + 8 * 3600e3 })); } catch { /* storage blocked */ }
    Auth.setUser(user, "", user.activity);
    return { message, signature };
  },
};
function toChecksumSafe(a) { try { return window.ethers ? window.ethers.getAddress(a) : a; } catch { return a; } }
function loadScriptOnce(src) {
  return new Promise((res, rej) => { if (window.ethers) return res(); const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load the signature verifier.")); document.head.appendChild(s); });
}
/* hooks used by auth.js */
APP_AUTH.restore = () => {
  try { const s = JSON.parse(sessionStorage.getItem(`${APP_AUTH.id}:wallet`)); if (s && s.expires > Date.now()) { Web3.address = s.user.address; Web3.chainId = s.user.chainId; return s.user; } } catch { /* ignore */ }
  return null;
};
APP_AUTH.onSignOut = () => { try { sessionStorage.removeItem(`${APP_AUTH.id}:wallet`); } catch { /* ignore */ } Web3.address = null; };
APP_AUTH.extraLogin = () => `<div class="wallet-login">
    <button class="btn primary block wallet-btn" id="siweBtn" type="button">${ic("wallet", 18)} ${t("w_siwe")}</button>
    <button class="btn block wallet-btn" id="connectBtn" type="button">${ic("link", 16)} ${t("w_connect")}</button>
    <p class="small muted" id="w3Msg" aria-live="polite">${Web3.available() ? t("w_detected") : t("w_nowallet")}</p>
  </div><div class="auth-sep"><span>${t("a_or")} ${t("a_email").toLowerCase()}</span></div>`;
APP_AUTH.bindExtraLogin = (go) => {
  const msg = (x, bad) => { const el = $("#w3Msg"); el.textContent = x; el.className = "small " + (bad ? "form-err" : "muted"); };
  $("#siweBtn").onclick = async (e) => { e.target.disabled = true; try { msg(t("w_check")); await Web3.signIn(); toast(t("a_signed_in")); go(); } catch (err) { msg(err.message || String(err), true); } e.target.disabled = false; };
  $("#connectBtn").onclick = async () => { try { await Web3.connect(); msg(`${t("w_connected")}: ${short(Web3.address)} · ${CHAINS[Web3.chainId] || "chain " + Web3.chainId}${Web3.balance != null ? ` · ${Web3.balance.toFixed(4)} ETH` : ""}`); } catch (err) { msg(err.message || String(err), true); } };
};
APP_AUTH.accountExtra = () => Auth.user && Auth.user.address ? `<div class="slip small"><dl><dt>Signed in with</dt><dd>${esc(Auth.user.method)}</dd><dt>Address</dt><dd>${esc(Auth.user.address)}</dd><dt>Network</dt><dd>${esc(CHAINS[Auth.user.chainId] || "chain " + Auth.user.chainId)}</dd></dl></div>` : "";
