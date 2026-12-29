/* ===================================================================== auth: email + password accounts
   Two modes, chosen automatically:
   • server — the page is served by the included Python server (python -m server). Real accounts in
     SQLite, PBKDF2 (600,000 iterations), HttpOnly SameSite=Strict session cookie, CSRF token, lockout,
     single-use reset links.
   • device — static hosting (GitHub Pages) or a Claude artifact. The account lives only in this browser:
     the password is hashed with PBKDF2-SHA-256 (310,000 iterations, random salt) through Web Crypto and
     never stored. The page says so plainly.
   Guests can explore everything without an account. Requires from the host page: $, $$, esc, toast,
   store, t, render, LOGO, APP_AUTH = { id, name }. */

const AUTH_I18N = {
  en: { a_saved: "File saved.",
    a_signin: "Sign in", a_signup: "Create account", a_signout: "Sign out", a_account: "Account", a_guest: "Continue as guest",
    a_email: "Email", a_password: "Password", a_name: "Your name (optional)", a_confirm: "Confirm password", a_remember: "Keep me signed in on this device",
    a_forgot: "Forgot password?", a_have: "Already have an account?", a_new: "New here?", a_show: "Show", a_hide: "Hide",
    a_welcome: "Welcome back", a_join: "Create your account", a_sub_in: "Sign in to see your payments, approvals and audit trail.",
    a_sub_up: "One account for your payments, approvals and settings.", a_or: "or",
    a_err_cred: "Email or password is incorrect.", a_err_email: "Enter a valid email address.", a_err_match: "The passwords do not match.",
    a_err_locked: "Too many attempts. Wait a few minutes and try again.", a_err_exists: "This email cannot be used to create an account. Try signing in instead.",
    a_strength: "Password strength", a_s0: "Too weak", a_s1: "Weak", a_s2: "Fair", a_s3: "Good", a_s4: "Strong",
    a_rules: "At least 10 characters, with three of: lower case, upper case, a digit, a symbol (or 16+ characters).",
    a_mode_server: "Secure server account: stored on this site's server, protected by an HttpOnly session cookie.",
    a_mode_device: "Prototype account stored only in this browser. Your password is hashed with PBKDF2 and never saved. Run the included server for real server-side accounts.",
    a_reset_title: "Reset your password", a_reset_sub: "Enter your email and we will send a reset link.", a_reset_send: "Send reset link",
    a_reset_sent: "If that email has an account, a reset link has been sent. (On the development server, the link is printed in the server console.)",
    a_reset_device: "Accounts in this mode live only in this browser, so there is no email to reset. You can remove the account from this browser and create it again.",
    a_reset_remove: "Remove this browser's account", a_newpw: "New password", a_set: "Set new password", a_back: "Back to sign in",
    a_profile: "Profile", a_security: "Security", a_current: "Current password", a_change: "Change password", a_changed: "Password changed. Other sessions were signed out.",
    a_activity: "Recent activity", a_data: "Your data", a_export: "Download my data", a_delete: "Delete account", a_delete_confirm: "Enter your password to delete the account permanently.",
    a_deleted: "Account deleted.", a_member: "Member since", a_guest_note: "You are exploring as a guest. Create an account to keep your settings.",
    a_signed_in: "Signed in", a_signed_out: "Signed out", a_need: "Sign in or continue as a guest to open the app.",
  },
  zh: { a_saved: "文件已保存。",
    a_signin: "登录", a_signup: "创建账户", a_signout: "退出登录", a_account: "账户", a_guest: "以访客身份继续",
    a_email: "电子邮箱", a_password: "密码", a_name: "姓名（可选）", a_confirm: "确认密码", a_remember: "在此设备上保持登录",
    a_forgot: "忘记密码？", a_have: "已有账户？", a_new: "第一次使用？", a_show: "显示", a_hide: "隐藏",
    a_welcome: "欢迎回来", a_join: "创建你的账户", a_sub_in: "登录后查看你的付款、审批和审计记录。",
    a_sub_up: "一个账户管理你的付款、审批和设置。", a_or: "或",
    a_err_cred: "邮箱或密码不正确。", a_err_email: "请输入有效的电子邮箱。", a_err_match: "两次输入的密码不一致。",
    a_err_locked: "尝试次数过多，请稍后再试。", a_err_exists: "此邮箱无法用于创建账户，请尝试登录。",
    a_strength: "密码强度", a_s0: "太弱", a_s1: "弱", a_s2: "一般", a_s3: "良好", a_s4: "强",
    a_rules: "至少 10 个字符，且包含小写字母、大写字母、数字、符号中的三种（或 16 个字符以上）。",
    a_mode_server: "安全的服务器账户：保存在本站服务器上，并由 HttpOnly 会话 Cookie 保护。",
    a_mode_device: "原型账户仅保存在此浏览器中。密码经 PBKDF2 哈希处理，绝不保存明文。运行附带的服务器即可使用真正的服务器账户。",
    a_reset_title: "重置密码", a_reset_sub: "输入你的邮箱，我们会发送重置链接。", a_reset_send: "发送重置链接",
    a_reset_sent: "如果该邮箱已注册，重置链接已发送。（在开发服务器上，链接会打印在服务器控制台中。）",
    a_reset_device: "此模式下的账户只存在于此浏览器中，因此无法通过邮件重置。你可以从此浏览器删除该账户并重新创建。",
    a_reset_remove: "删除此浏览器中的账户", a_newpw: "新密码", a_set: "设置新密码", a_back: "返回登录",
    a_profile: "个人资料", a_security: "安全", a_current: "当前密码", a_change: "修改密码", a_changed: "密码已修改，其他会话已退出。",
    a_activity: "最近活动", a_data: "你的数据", a_export: "下载我的数据", a_delete: "删除账户", a_delete_confirm: "输入密码以永久删除账户。",
    a_deleted: "账户已删除。", a_member: "注册时间", a_guest_note: "你正在以访客身份浏览。创建账户即可保存你的设置。",
    a_signed_in: "已登录", a_signed_out: "已退出", a_need: "请登录或以访客身份继续以打开应用。",
  },
  ja: { a_saved: "ファイルを保存しました。",
    a_signin: "サインイン", a_signup: "アカウント作成", a_signout: "サインアウト", a_account: "アカウント", a_guest: "ゲストとして続ける",
    a_email: "メールアドレス", a_password: "パスワード", a_name: "お名前（任意）", a_confirm: "パスワード（確認）", a_remember: "この端末でサインインしたままにする",
    a_forgot: "パスワードをお忘れですか？", a_have: "アカウントをお持ちですか？", a_new: "初めてですか？", a_show: "表示", a_hide: "隠す",
    a_welcome: "おかえりなさい", a_join: "アカウントを作成", a_sub_in: "サインインして支払い、承認、監査記録を確認しましょう。",
    a_sub_up: "支払い、承認、設定を 1 つのアカウントで。", a_or: "または",
    a_err_cred: "メールアドレスまたはパスワードが正しくありません。", a_err_email: "有効なメールアドレスを入力してください。", a_err_match: "パスワードが一致しません。",
    a_err_locked: "試行回数が多すぎます。数分待ってからもう一度お試しください。", a_err_exists: "このメールアドレスではアカウントを作成できません。サインインをお試しください。",
    a_strength: "パスワードの強さ", a_s0: "弱すぎ", a_s1: "弱い", a_s2: "普通", a_s3: "良い", a_s4: "強い",
    a_rules: "10 文字以上で、小文字・大文字・数字・記号のうち 3 種類（または 16 文字以上）。",
    a_mode_server: "安全なサーバーアカウント：このサイトのサーバーに保存され、HttpOnly のセッション Cookie で保護されます。",
    a_mode_device: "このブラウザにのみ保存されるプロトタイプのアカウントです。パスワードは PBKDF2 でハッシュ化され、保存されません。付属のサーバーを動かすと本物のサーバーアカウントになります。",
    a_reset_title: "パスワードの再設定", a_reset_sub: "メールアドレスを入力すると、再設定リンクを送ります。", a_reset_send: "再設定リンクを送る",
    a_reset_sent: "そのメールアドレスにアカウントがあれば、再設定リンクを送りました。（開発用サーバーでは、リンクはサーバーのコンソールに表示されます。）",
    a_reset_device: "このモードのアカウントはこのブラウザにしかないため、メールで再設定できません。このブラウザからアカウントを削除して作り直せます。",
    a_reset_remove: "このブラウザのアカウントを削除", a_newpw: "新しいパスワード", a_set: "新しいパスワードを設定", a_back: "サインインに戻る",
    a_profile: "プロフィール", a_security: "セキュリティ", a_current: "現在のパスワード", a_change: "パスワードを変更", a_changed: "パスワードを変更しました。他のセッションはサインアウトされました。",
    a_activity: "最近のアクティビティ", a_data: "あなたのデータ", a_export: "データをダウンロード", a_delete: "アカウントを削除", a_delete_confirm: "アカウントを完全に削除するにはパスワードを入力してください。",
    a_deleted: "アカウントを削除しました。", a_member: "登録日", a_guest_note: "ゲストとして閲覧中です。アカウントを作成すると設定を保存できます。",
    a_signed_in: "サインインしました", a_signed_out: "サインアウトしました", a_need: "アプリを開くには、サインインするかゲストとして続けてください。",
  },
  bn: { a_saved: "ফাইল সংরক্ষিত হয়েছে।",
    a_signin: "সাইন ইন", a_signup: "অ্যাকাউন্ট খুলুন", a_signout: "সাইন আউট", a_account: "অ্যাকাউন্ট", a_guest: "অতিথি হিসেবে চালিয়ে যান",
    a_email: "ইমেইল", a_password: "পাসওয়ার্ড", a_name: "আপনার নাম (ঐচ্ছিক)", a_confirm: "পাসওয়ার্ড নিশ্চিত করুন", a_remember: "এই ডিভাইসে সাইন ইন থাকুক",
    a_forgot: "পাসওয়ার্ড ভুলে গেছেন?", a_have: "অ্যাকাউন্ট আছে?", a_new: "নতুন?", a_show: "দেখান", a_hide: "লুকান",
    a_welcome: "আবার স্বাগতম", a_join: "আপনার অ্যাকাউন্ট খুলুন", a_sub_in: "আপনার পেমেন্ট, অনুমোদন ও অডিট রেকর্ড দেখতে সাইন ইন করুন।",
    a_sub_up: "পেমেন্ট, অনুমোদন ও সেটিংসের জন্য একটি অ্যাকাউন্ট।", a_or: "অথবা",
    a_err_cred: "ইমেইল বা পাসওয়ার্ড ভুল।", a_err_email: "একটি সঠিক ইমেইল দিন।", a_err_match: "পাসওয়ার্ড দুটি মেলেনি।",
    a_err_locked: "অনেকবার চেষ্টা হয়েছে। কয়েক মিনিট পর আবার চেষ্টা করুন।", a_err_exists: "এই ইমেইল দিয়ে অ্যাকাউন্ট খোলা যাচ্ছে না। সাইন ইন করে দেখুন।",
    a_strength: "পাসওয়ার্ডের শক্তি", a_s0: "খুব দুর্বল", a_s1: "দুর্বল", a_s2: "মোটামুটি", a_s3: "ভালো", a_s4: "শক্তিশালী",
    a_rules: "কমপক্ষে ১০ অক্ষর, ছোট হাতের, বড় হাতের, সংখ্যা ও চিহ্নের মধ্যে তিন ধরনের (অথবা ১৬+ অক্ষর)।",
    a_mode_server: "নিরাপদ সার্ভার অ্যাকাউন্ট: এই সাইটের সার্ভারে সংরক্ষিত, HttpOnly সেশন কুকি দিয়ে সুরক্ষিত।",
    a_mode_device: "প্রোটোটাইপ অ্যাকাউন্ট, শুধু এই ব্রাউজারে থাকে। পাসওয়ার্ড PBKDF2 দিয়ে হ্যাশ করা হয়, কখনো সংরক্ষণ হয় না। আসল সার্ভার অ্যাকাউন্টের জন্য সাথে দেওয়া সার্ভার চালান।",
    a_reset_title: "পাসওয়ার্ড রিসেট", a_reset_sub: "আপনার ইমেইল দিন, আমরা রিসেট লিংক পাঠাব।", a_reset_send: "রিসেট লিংক পাঠান",
    a_reset_sent: "ওই ইমেইলে অ্যাকাউন্ট থাকলে রিসেট লিংক পাঠানো হয়েছে। (ডেভেলপমেন্ট সার্ভারে লিংকটি সার্ভার কনসোলে দেখানো হয়।)",
    a_reset_device: "এই মোডের অ্যাকাউন্ট শুধু এই ব্রাউজারে থাকে, তাই ইমেইলে রিসেট করা যায় না। এই ব্রাউজার থেকে অ্যাকাউন্টটি মুছে আবার খুলতে পারেন।",
    a_reset_remove: "এই ব্রাউজারের অ্যাকাউন্ট মুছুন", a_newpw: "নতুন পাসওয়ার্ড", a_set: "নতুন পাসওয়ার্ড দিন", a_back: "সাইন ইনে ফিরুন",
    a_profile: "প্রোফাইল", a_security: "নিরাপত্তা", a_current: "বর্তমান পাসওয়ার্ড", a_change: "পাসওয়ার্ড বদলান", a_changed: "পাসওয়ার্ড বদলানো হয়েছে। অন্য সেশনগুলো সাইন আউট হয়েছে।",
    a_activity: "সাম্প্রতিক কার্যকলাপ", a_data: "আপনার ডেটা", a_export: "আমার ডেটা ডাউনলোড", a_delete: "অ্যাকাউন্ট মুছুন", a_delete_confirm: "অ্যাকাউন্ট স্থায়ীভাবে মুছতে পাসওয়ার্ড দিন।",
    a_deleted: "অ্যাকাউন্ট মুছে ফেলা হয়েছে।", a_member: "সদস্য হয়েছেন", a_guest_note: "আপনি অতিথি হিসেবে দেখছেন। সেটিংস রাখতে অ্যাকাউন্ট খুলুন।",
    a_signed_in: "সাইন ইন হয়েছে", a_signed_out: "সাইন আউট হয়েছে", a_need: "অ্যাপ খুলতে সাইন ইন করুন বা অতিথি হিসেবে চালিয়ে যান।",
  },
};
for (const l of Object.keys(AUTH_I18N)) Object.assign(I18N[l], AUTH_I18N[l]);

/* ---------------------------------------------------------------- helpers */
const AUTH_EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/;
const COMMON_PW = new Set(["password", "password1", "password123", "123456789", "1234567890", "qwertyuiop", "iloveyou", "letmein123", "welcome123", "admin12345", "abc1234567", "passw0rd!", "football123", "monkey12345"]);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const randomB64 = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
function passwordProblems(pw, email = "") {
  const p = pw || "", out = [];
  if (p.length < 10) out.push("min");
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  if (p.length < 16 && classes < 3) out.push("classes");
  if (COMMON_PW.has(p.toLowerCase())) out.push("common");
  const local = (email || "").trim().toLowerCase().split("@")[0];
  if (local.length >= 4 && p.toLowerCase().includes(local)) out.push("email");
  return out;
}
function passwordScore(pw, email) {
  if (!pw) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const bits = pw.length * Math.log2([0, 26, 52, 62, 94][classes] || 26);
  if (passwordProblems(pw, email).length) return Math.min(1, bits > 40 ? 1 : 0);
  return bits >= 90 ? 4 : bits >= 70 ? 3 : 2;
}
async function pbkdf2(password, saltB64, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations }, key, 256));
}
function safeEqual(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const memoryStore = new Map();
const kv = {
  get(area, k) { try { return JSON.parse(window[area].getItem(k)); } catch { return memoryStore.has(area + k) ? memoryStore.get(area + k) : null; } },
  set(area, k, v) { try { window[area].setItem(k, JSON.stringify(v)); } catch { memoryStore.set(area + k, v); } },
  del(area, k) { try { window[area].removeItem(k); } catch { /* ignore */ } memoryStore.delete(area + k); },
};

/* ---------------------------------------------------------------- the Auth object */
const Auth = {
  mode: "device", user: null, guest: false, csrf: "", activity: [], ready: false, iterations: 310000, persistent: true,
  key(k) { return `${APP_AUTH.id}:${k}`; },
  async init() {
    try { localStorage.setItem("__t", "1"); localStorage.removeItem("__t"); } catch { this.persistent = false; }
    if (/^https?:$/.test(location.protocol) && !/claudeusercontent|claude\.ai/.test(location.host)) {
      try {
        const c = new AbortController(); setTimeout(() => c.abort(), 1500);
        const r = await fetch("/api/health", { signal: c.signal, credentials: "same-origin" });
        const j = r.ok && (r.headers.get("content-type") || "").includes("json") ? await r.json() : null;
        if (j && j.accounts === "server") this.mode = "server";
      } catch { /* static hosting: device mode */ }
    }
    if (this.mode === "server") {
      const r = await this.api("GET", "/api/auth/session");
      if (r.ok && r.signedIn) this.setUser(r.user, r.csrf, r.activity);
    } else {
      const s = kv.get("sessionStorage", this.key("session")) || kv.get("localStorage", this.key("session"));
      const acct = s && this.accounts()[s.email];
      if (s && acct && s.expires > Date.now() && (acct.sessions || []).includes(sha256(s.token))) this.setUser({ email: acct.email, name: acct.name, since: acct.created }, "", acct.activity);
    }
    if (!this.user && APP_AUTH.restore) { const u = APP_AUTH.restore(); if (u) this.setUser(u, "", u.activity || []); }
    this.guest = !this.user && !!kv.get("sessionStorage", this.key("guest"));
    this.ready = true;
  },
  setUser(user, csrf = "", activity = []) { this.user = user; this.csrf = csrf; this.activity = activity || []; this.guest = false; },
  async api(method, path, body) {
    try {
      const r = await fetch(path, { method, credentials: "same-origin", headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(this.csrf ? { "X-CSRF-Token": this.csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      return { status: r.status, ...j, ok: r.ok && j.ok !== false };
    } catch { return { ok: false, status: 0, error: "Network error. Check your connection." }; }
  },
  /* device-mode storage */
  accounts() { return kv.get("localStorage", this.key("accounts")) || {}; },
  saveAccounts(a) { kv.set("localStorage", this.key("accounts"), a); },
  logActivity(a, kind) { a.activity = [{ kind, at: Math.floor(Date.now() / 1000) }, ...(a.activity || [])].slice(0, 12); },
  async signUp(email, password, name) {
    email = (email || "").trim().toLowerCase();
    if (!AUTH_EMAIL_RE.test(email)) throw new Error(t("a_err_email"));
    if (passwordProblems(password, email).length) throw new Error(t("a_rules"));
    if (this.mode === "server") {
      const r = await this.api("POST", "/api/auth/signup", { email, password, name });
      if (!r.ok) throw new Error(r.status === 409 ? t("a_err_exists") : r.status === 429 ? t("a_err_locked") : r.error || t("a_err_cred"));
      this.setUser(r.user, r.csrf); return;
    }
    if (!crypto.subtle) throw new Error("This browser cannot hash passwords securely (Web Crypto unavailable).");
    const all = this.accounts();
    if (all[email]) throw new Error(t("a_err_exists"));
    const salt = randomB64(16);
    const acct = { email, name: (name || "").trim().slice(0, 80), salt, iterations: this.iterations, hash: await pbkdf2(password, salt, this.iterations), created: Math.floor(Date.now() / 1000), fails: [], sessions: [] };
    this.logActivity(acct, "signup"); all[email] = acct; this.saveAccounts(all);
    await this.signIn(email, password, false);
  },
  async signIn(email, password, remember) {
    email = (email || "").trim().toLowerCase();
    if (this.mode === "server") {
      const r = await this.api("POST", "/api/auth/login", { email, password, remember });
      if (!r.ok) throw new Error(r.status === 429 ? t("a_err_locked") : t("a_err_cred"));
      this.setUser(r.user, r.csrf); const me = await this.api("GET", "/api/auth/me"); if (me.ok) this.activity = me.activity; return;
    }
    const all = this.accounts(), acct = all[email], now = Date.now();
    const fails = acct ? (acct.fails || []).filter((x) => now - x < 15 * 60 * 1000) : [];
    if (fails.length >= 5) throw new Error(t("a_err_locked"));
    const hash = await pbkdf2(password || "", acct ? acct.salt : randomB64(16), acct ? acct.iterations : this.iterations);   // same work either way
    if (!acct || !safeEqual(hash, acct.hash)) { if (acct) { acct.fails = [...fails, now]; this.logActivity(acct, "login_failed"); this.saveAccounts(all); } throw new Error(t("a_err_cred")); }
    const token = randomB64(32);
    acct.fails = []; acct.sessions = [...(acct.sessions || []), sha256(token)].slice(-5); acct.lastLogin = Math.floor(now / 1000);
    this.logActivity(acct, "login"); this.saveAccounts(all);
    kv.set(remember ? "localStorage" : "sessionStorage", this.key("session"), { email, token, expires: now + (remember ? 30 * 86400e3 : 8 * 3600e3) });
    kv.del("sessionStorage", this.key("guest"));
    this.setUser({ email, name: acct.name, since: acct.created }, "", acct.activity);
  },
  async signOut() {
    if (this.user && this.user.address) { /* wallet session: nothing on the server */ }
    else if (this.mode === "server") await this.api("POST", "/api/auth/logout", {});
    else {
      const s = kv.get("sessionStorage", this.key("session")) || kv.get("localStorage", this.key("session"));
      const all = this.accounts();
      if (s && all[s.email]) { all[s.email].sessions = (all[s.email].sessions || []).filter((h) => h !== sha256(s.token)); this.logActivity(all[s.email], "logout"); this.saveAccounts(all); }
      kv.del("sessionStorage", this.key("session")); kv.del("localStorage", this.key("session"));
    }
    kv.del("sessionStorage", this.key("guest"));
    if (APP_AUTH.onSignOut) APP_AUTH.onSignOut();
    this.user = null; this.guest = false; this.csrf = "";
  },
  continueAsGuest() { this.guest = true; kv.set("sessionStorage", this.key("guest"), true); },
  async changePassword(current, next) {
    if (passwordProblems(next, this.user.email).length) throw new Error(t("a_rules"));
    if (this.mode === "server") { const r = await this.api("POST", "/api/auth/password", { current, new: next }); if (!r.ok) throw new Error(r.error || t("a_err_cred")); return; }
    const all = this.accounts(), acct = all[this.user.email];
    if (!safeEqual(await pbkdf2(current, acct.salt, acct.iterations), acct.hash)) throw new Error(t("a_err_cred"));
    acct.salt = randomB64(16); acct.iterations = this.iterations; acct.hash = await pbkdf2(next, acct.salt, acct.iterations);
    const s = kv.get("sessionStorage", this.key("session")) || kv.get("localStorage", this.key("session"));
    acct.sessions = s ? [sha256(s.token)] : []; this.logActivity(acct, "password_changed"); this.saveAccounts(all);
  },
  async deleteAccount(password) {
    if (this.mode === "server") { const r = await this.api("POST", "/api/auth/delete", { password }); if (!r.ok) throw new Error(r.error || t("a_err_cred")); }
    else {
      const all = this.accounts(), acct = all[this.user.email];
      if (!safeEqual(await pbkdf2(password, acct.salt, acct.iterations), acct.hash)) throw new Error(t("a_err_cred"));
      delete all[this.user.email]; this.saveAccounts(all); kv.del("localStorage", this.key("data:" + this.user.email));
      kv.del("sessionStorage", this.key("session")); kv.del("localStorage", this.key("session"));
    }
    this.user = null; this.guest = false;
  },
  async requestReset(email) {
    if (this.mode === "server") return this.api("POST", "/api/auth/reset-request", { email });
    return { ok: true, device: true };
  },
  async resetPassword(token, password) { const r = await this.api("POST", "/api/auth/reset", { token, password }); if (!r.ok) throw new Error(r.error || "Reset failed"); },
  removeDeviceAccount(email) { const all = this.accounts(); delete all[(email || "").trim().toLowerCase()]; this.saveAccounts(all); },
  /* per-user preferences (language, theme) */
  prefs() { return this.user && this.user.email ? kv.get("localStorage", this.key("data:" + this.user.email)) || {} : {}; },
  savePrefs(p) { if (this.user && this.user.email) kv.set("localStorage", this.key("data:" + this.user.email), { ...this.prefs(), ...p }); },
  exportData() {
    const a = this.mode === "device" ? { ...this.accounts()[this.user.email] } : { email: this.user.email, name: this.user.name };
    delete a.hash; delete a.salt; delete a.sessions;
    return JSON.stringify({ app: APP_AUTH.name, exported: new Date().toISOString(), mode: this.mode, account: a, activity: this.activity, preferences: this.prefs() }, null, 2);
  },
  initial() { return this.user && this.user.address ? "Ξ" : (this.displayName()[0] || "?").toUpperCase(); },
  displayName() { return this.user ? (this.user.name || this.user.email || this.user.address || "") : ""; },
};

/* ---------------------------------------------------------------- pages */
function authShell(inner, side) {
  return `<section class="auth-wrap"><div class="auth-card">
    <div class="auth-side">${LOGO}<h2>${esc(APP_AUTH.name)}</h2><p>${side}</p>
      <ul>${APP_AUTH.points.map((p) => `<li>${ic("check", 16)} ${esc(p)}</li>`).join("")}</ul></div>
    <div class="auth-main">${inner}
      <p class="auth-mode small">${ic("lock", 14)} ${esc(Auth.mode === "server" ? t("a_mode_server") : t("a_mode_device"))}${Auth.persistent ? "" : " (storage is blocked in this view, so the account lasts until you close the tab)"}</p></div>
  </div></section>`;
}
const pwField = (id, label, auto) => `<label class="f">${label}<span class="pw"><input id="${id}" type="password" autocomplete="${auto}" required minlength="${auto === "current-password" ? 1 : 10}" maxlength="256" spellcheck="false"><button type="button" class="pw-toggle" data-pw="${id}" aria-label="${esc(t("a_show"))}">${t("a_show")}</button></span></label>`;
const nextParam = () => (location.hash.match(/next=([\w-]+)/) || [])[1] || "app";
function pageLogin() {
  return authShell(`<h1>${t("a_welcome")}</h1><p class="muted">${t("a_sub_in")}</p>
    ${APP_AUTH.extraLogin ? APP_AUTH.extraLogin() : ""}
    <form id="loginForm" class="auth-form" novalidate>
      <label class="f">${t("a_email")}<input id="liEmail" type="email" autocomplete="email" required inputmode="email" maxlength="254"></label>
      ${pwField("liPw", t("a_password"), "current-password")}
      <div class="auth-row"><label class="check small"><input type="checkbox" id="liRemember"> ${t("a_remember")}</label><a href="#forgot" class="small">${t("a_forgot")}</a></div>
      <p class="form-err" id="liErr" role="alert" hidden></p>
      <button class="btn primary block" type="submit">${t("a_signin")}</button>
    </form>
    <div class="auth-sep"><span>${t("a_or")}</span></div>
    <button class="btn block" id="guestBtn">${t("a_guest")}</button>
    <p class="small center">${t("a_new")} <a href="#signup${location.hash.includes("next=") ? "?next=" + nextParam() : ""}">${t("a_signup")}</a></p>`, t("a_sub_in"));
}
function pageSignup() {
  return authShell(`<h1>${t("a_join")}</h1><p class="muted">${t("a_sub_up")}</p>
    <form id="signupForm" class="auth-form" novalidate>
      <label class="f">${t("a_name")}<input id="suName" autocomplete="name" maxlength="80"></label>
      <label class="f">${t("a_email")}<input id="suEmail" type="email" autocomplete="email" required inputmode="email" maxlength="254"></label>
      ${pwField("suPw", t("a_password"), "new-password")}
      <div class="strength" aria-live="polite"><div class="strength-bar"><i id="suBar"></i></div><span class="small" id="suStrength">${t("a_strength")}</span></div>
      <p class="small muted">${t("a_rules")}</p>
      ${pwField("suPw2", t("a_confirm"), "new-password")}
      <p class="form-err" id="suErr" role="alert" hidden></p>
      <button class="btn primary block" type="submit">${t("a_signup")}</button>
    </form>
    <p class="small center">${t("a_have")} <a href="#login">${t("a_signin")}</a></p>`, t("a_sub_up"));
}
function pageForgot() {
  return authShell(`<h1>${t("a_reset_title")}</h1>
    ${Auth.mode === "server" ? `<p class="muted">${t("a_reset_sub")}</p><form id="forgotForm" class="auth-form" novalidate>
      <label class="f">${t("a_email")}<input id="fgEmail" type="email" autocomplete="email" required></label>
      <p class="form-err" id="fgErr" role="alert" hidden></p><div class="note ok" id="fgOk" hidden>${t("a_reset_sent")}</div>
      <button class="btn primary block" type="submit">${t("a_reset_send")}</button></form>`
    : `<p class="muted">${t("a_reset_device")}</p><form id="forgotForm" class="auth-form" novalidate>
      <label class="f">${t("a_email")}<input id="fgEmail" type="email" autocomplete="email" required></label>
      <div class="note ok" id="fgOk" hidden>${t("a_deleted")}</div>
      <button class="btn danger block" type="submit">${t("a_reset_remove")}</button></form>`}
    <p class="small center"><a href="#login">${t("a_back")}</a></p>`, t("a_sub_in"));
}
function pageReset() {
  return authShell(`<h1>${t("a_reset_title")}</h1><form id="resetForm" class="auth-form" novalidate>
      ${pwField("rsPw", t("a_newpw"), "new-password")}<p class="small muted">${t("a_rules")}</p>
      <p class="form-err" id="rsErr" role="alert" hidden></p><button class="btn primary block" type="submit">${t("a_set")}</button></form>
    <p class="small center"><a href="#login">${t("a_back")}</a></p>`, t("a_sub_in"));
}
function pageAccount() {
  if (!Auth.user) return authShell(`<h1>${t("a_account")}</h1><p class="muted">${t("a_guest_note")}</p><div class="btn-row"><a class="btn primary" href="#signup">${t("a_signup")}</a><a class="btn" href="#login">${t("a_signin")}</a></div>`, t("a_sub_up"));
  const u = Auth.user;
  const when = (s) => new Date(s * 1000).toLocaleString();
  return `<section class="section"><div class="wrap" style="max-width:980px;display:grid;gap:16px">
    <div class="page-title"><div><h1>${t("a_account")}</h1><p>${esc(Auth.mode === "server" ? t("a_mode_server") : t("a_mode_device"))}</p></div><button class="btn" id="acOut">${t("a_signout")}</button></div>
    <div class="grid g2">
      <div class="card" style="display:grid;gap:10px;align-content:start"><h3>${t("a_profile")}</h3>
        <div class="acct-id"><span class="avatar lg">${esc(Auth.initial())}</span><div><b>${esc(u.name || "")}</b><div class="mono small">${esc(u.email || u.address || "")}</div>${u.since ? `<div class="small muted">${t("a_member")} ${esc(when(u.since))}</div>` : ""}</div></div>
        ${APP_AUTH.accountExtra ? APP_AUTH.accountExtra() : ""}</div>
      <div class="card" style="display:grid;gap:10px;align-content:start"><h3>${t("a_activity")}</h3>
        <ul class="list">${(Auth.activity || []).slice(0, 8).map((a) => `<li class="finding"><span class="sev ${/fail/.test(a.kind) ? "warn" : "ok"}"></span><div><b class="small">${esc(a.kind.replace(/_/g, " "))}</b><div class="small muted">${esc(when(a.at))}</div></div></li>`).join("") || '<li class="empty">–</li>'}</ul></div>
    </div>
    ${u.email ? `<div class="grid g2">
      <form class="card" id="pwForm" style="display:grid;gap:10px;align-content:start" novalidate><h3>${t("a_security")}</h3>
        ${pwField("cpOld", t("a_current"), "current-password")}${pwField("cpNew", t("a_newpw"), "new-password")}
        <p class="small muted">${t("a_rules")}</p><p class="form-err" id="cpErr" role="alert" hidden></p><div class="note ok" id="cpOk" hidden>${t("a_changed")}</div>
        <button class="btn primary" type="submit">${t("a_change")}</button></form>
      <form class="card" id="delForm" style="display:grid;gap:10px;align-content:start" novalidate><h3>${t("a_data")}</h3>
        <button type="button" class="btn" id="acExport">${t("a_export")}</button>
        <p class="small muted">${t("a_delete_confirm")}</p>${pwField("delPw", t("a_password"), "current-password")}
        <p class="form-err" id="delErr" role="alert" hidden></p><button class="btn danger" type="submit">${t("a_delete")}</button></form>
    </div>` : ""}
  </div></section>`;
}

/* ---------------------------------------------------------------- binding */
function formError(id, msg) { const el = $("#" + id); if (!el) return; el.hidden = !msg; el.textContent = msg || ""; }
async function busy(btn, fn) { const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; try { await fn(); } finally { btn.disabled = false; btn.innerHTML = label; } }
function bindAuthPage(route) {
  $$("[data-pw]").forEach((b) => b.onclick = () => { const i = $("#" + b.dataset.pw); const show = i.type === "password"; i.type = show ? "text" : "password"; b.textContent = show ? t("a_hide") : t("a_show"); b.setAttribute("aria-label", b.textContent); });
  const go = () => { location.hash = nextParam(); };
  if (route === "login") {
    $("#guestBtn").onclick = () => { Auth.continueAsGuest(); go(); };
    $("#loginForm").onsubmit = (e) => { e.preventDefault(); const btn = e.submitter || $("#loginForm button[type=submit]");
      busy(btn, async () => { try { formError("liErr", ""); await Auth.signIn($("#liEmail").value, $("#liPw").value, $("#liRemember").checked); applyUserPrefs(); toast(t("a_signed_in")); go(); } catch (err) { formError("liErr", err.message); } }); };
    if (APP_AUTH.bindExtraLogin) APP_AUTH.bindExtraLogin(go);
  }
  if (route === "signup") {
    const meter = () => { const s = passwordScore($("#suPw").value, $("#suEmail").value); $("#suBar").style.width = `${(s + 1) * 20}%`; $("#suBar").className = "s" + s; $("#suStrength").textContent = `${t("a_strength")}: ${t("a_s" + s)}`; };
    $("#suPw").oninput = meter; $("#suEmail").oninput = meter;
    $("#signupForm").onsubmit = (e) => { e.preventDefault(); const btn = $("#signupForm button[type=submit]");
      if ($("#suPw").value !== $("#suPw2").value) return formError("suErr", t("a_err_match"));
      busy(btn, async () => { try { formError("suErr", ""); await Auth.signUp($("#suEmail").value, $("#suPw").value, $("#suName").value); toast(t("a_signed_in")); go(); } catch (err) { formError("suErr", err.message); } }); };
  }
  if (route === "forgot") {
    $("#forgotForm").onsubmit = async (e) => { e.preventDefault(); const em = $("#fgEmail").value;
      if (!AUTH_EMAIL_RE.test(em.trim().toLowerCase())) return formError("fgErr", t("a_err_email"));
      if (Auth.mode === "server") { await Auth.requestReset(em); $("#fgOk").hidden = false; }
      else { Auth.removeDeviceAccount(em); $("#fgOk").hidden = false; } };
  }
  if (route === "reset") {
    const token = (location.hash.match(/token=([\w-]+)/) || [])[1] || "";
    $("#resetForm").onsubmit = (e) => { e.preventDefault(); busy($("#resetForm button[type=submit]"), async () => { try { await Auth.resetPassword(token, $("#rsPw").value); toast(t("a_changed")); location.hash = "login"; } catch (err) { formError("rsErr", err.message); } }); };
  }
  if (route === "account" && Auth.user) {
    $("#acOut").onclick = async () => { await Auth.signOut(); toast(t("a_signed_out")); location.hash = "home"; render(); };
    const pf = $("#pwForm"); if (pf) pf.onsubmit = (e) => { e.preventDefault(); busy($("#pwForm button[type=submit]"), async () => { try { formError("cpErr", ""); await Auth.changePassword($("#cpOld").value, $("#cpNew").value); $("#cpOk").hidden = false; pf.reset(); } catch (err) { formError("cpErr", err.message); } }); };
    const df = $("#delForm"); if (df) df.onsubmit = (e) => { e.preventDefault(); busy($("#delForm button[type=submit]"), async () => { try { await Auth.deleteAccount($("#delPw").value); toast(t("a_deleted")); location.hash = "home"; render(); } catch (err) { formError("delErr", err.message); } }); };
    const ex = $("#acExport"); if (ex) ex.onclick = () => saveFile(`${APP_AUTH.id}-my-data.json`, Auth.exportData());
    if (APP_AUTH.bindAccountExtra) APP_AUTH.bindAccountExtra();
  }
}
function applyUserPrefs() { const p = Auth.prefs(); if (p.lang && I18N[p.lang]) S.lang = p.lang; if (p.theme) setTheme(p.theme); }
/* Save a generated file. Inside a Claude artifact the viewer's download capability asks the person first;
   on a normal website a regular download link is used. */
async function saveFile(filename, text) {
  const dl = window.claude && window.claude.use ? await window.claude.use("downloads").catch(() => null) : null;
  if (dl) {
    try { await dl.save({ filename, data: text }); toast(t("a_saved")); }
    catch (e) { if (e && e.code !== "declined") toast(e.message || "Could not save the file here."); }
    return;
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function authChip() {
  if (Auth.user) return `<a class="acct-chip" href="#account" title="${esc(t("a_account"))}"><span class="avatar">${esc(Auth.initial())}</span><span class="acct-name">${esc(Auth.displayName().split("@")[0].slice(0, 16))}</span></a>`;
  return `<a class="btn ghost signin-link" href="#login">${t("a_signin")}</a>`;
}
