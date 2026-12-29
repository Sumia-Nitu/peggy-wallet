import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./load.mjs";

const run = load(["base.js", "auth.js"]);

test("password policy matches the server's", () => {
  assert.ok(run(`passwordProblems("short")`).length);
  assert.ok(run(`passwordProblems("password123")`).length);
  assert.ok(run(`passwordProblems("rahimsecret!!A1", "rahim@example.com")`).includes("email"));
  assert.equal(run(`passwordProblems("Correct-Horse-7")`).length, 0);
  assert.equal(run(`passwordProblems("a very long passphrase indeed")`).length, 0);
});

test("PBKDF2 is deterministic for a salt and differs across salts", async () => {
  const [a, b, c] = await run(`(async () => [await pbkdf2("pw-Example-1", "AAAAAAAAAAAAAAAAAAAAAA==", 1000), await pbkdf2("pw-Example-1", "AAAAAAAAAAAAAAAAAAAAAA==", 1000), await pbkdf2("pw-Example-1", "AQAAAAAAAAAAAAAAAAAAAA==", 1000)])()`);
  assert.equal(a, b); assert.notEqual(a, c);
});

test("constant-time comparison", () => {
  assert.equal(run(`safeEqual("abc", "abc")`), true);
  assert.equal(run(`safeEqual("abc", "abd")`), false);
  assert.equal(run(`safeEqual("abc", "ab")`), false);
});
