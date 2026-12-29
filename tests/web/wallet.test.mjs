// Unit tests for the Peggy Wallet website logic: the in-browser contract mirror, the attack playground,
// risk tiers, and verification of the real security log. Run: node --test tests/web
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./load.mjs";

const run = load(["data.js", "base.js", "pyjson.js", "chain.js", "lab.js"]);

test("the mirror reproduces all 28 recorded transactions of the real contract", () => {
  const rows = run(`replayStory().map((r) => [r.i, r.recorded, r.mirror, r.match])`);
  assert.equal(rows.length, 28);
  const bad = [...rows].filter((r) => !r[3]);
  assert.deepEqual([...bad], [], `mismatches: ${JSON.stringify(bad)}`);
});

test("playground: every attack is blocked with the expected error, every legitimate transaction succeeds", () => {
  const r = run(`(() => { const p = runPlayground(); return { attacks: p.attacks, blocked: p.blocked, legitOk: p.legitOk, falseBlocks: p.falseBlocks.length, wrong: p.rows.filter((x) => !x.pass).map((x) => x.id + ":" + x.actual) }; })()`);
  assert.equal(r.attacks, 20);
  assert.equal(r.blocked, 20);
  assert.equal(r.legitOk, 6);
  assert.equal(r.falseBlocks, 0);
  assert.deepEqual([...r.wrong], []);
});

test("the agent cannot grant itself authority", () => {
  const out = run(`(() => { const v = freshVault(); return [
    v.call(AD.agent, "setAgent", { agent: AD.agent, days: 3650 }).error,
    v.call(AD.agent, "addGuardian", { guardian: AD.agent }).error,
    v.call(AD.agent, "guardianTransfer", { to: AD.agent, amount: 1 }).error,
    v.call(AD.agent, "submitAdmin", { op: { fn: "unpause", args: {} } }).error ]; })()`);
  assert.deepEqual([...out], ["NotSelf", "NotSelf", "NotSelf", "NotGuardian"]);
});

test("revocation: one guardian revokes; the revoked key cannot pay", () => {
  const out = run(`(() => { const v = freshVault(); const a = v.call(AD.student, "revokeAgent");
    const b = v.call(AD.agent, "agentPay", { payee: AD.hostel, amount: 100, invoice: H("t-1"), decision: "d" }); return [a.ok, b.error]; })()`);
  assert.equal(out[0], true);
  assert.equal(out[1], "AgentExpired");
});

test("risk tiers are deterministic", () => {
  const out = run(`(() => { const v = freshVault(); return [
    riskTier(v, { action: "pay", recipient: AD.hostel, amount: 600 }),
    riskTier(v, { action: "pay", recipient: AD.university, amount: 14500 }),
    riskTier(v, { action: "pay", recipient: "0x000000000000000000000000000000000000dead", amount: 10 }),
    riskTier(v, { action: "admin", fn: "setLimits" }),
    riskTier(v, { action: "pay", recipient: AD.hostel, amount: 600 }) ]; })()`);
  assert.deepEqual([...out], ["T0", "T2", "NO", "T3", "T0"]);
});

test("the real security log verifies: hash chain intact and Merkle root equals the on-chain anchor", () => {
  const r = run(`(() => { const recs = SECLOG_TEXT.trim().split("\\n").map(pyParse); const a = EVIDENCE.story.anchor;
    return { n: recs.length, chain: verifyPyChain(recs).ok, root: "0x" + pyMerkle(recs.slice(0, a.seq).map((x) => x.hash)), anchor: a.root }; })()`);
  assert.equal(r.n, 77);
  assert.equal(r.chain, true);
  assert.equal(r.root, r.anchor);
});

test("editing any record breaks the log chain", () => {
  const r = run(`(() => { const recs = SECLOG_TEXT.trim().split("\\n").map(pyParse); recs[10] = { ...recs[10], actor: "attacker" }; return verifyPyChain(recs); })()`);
  assert.equal(r.ok, false);
  assert.equal(r.at, 10);
});
