import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, fallbackParams, Incomplete, Refused } from "../src/agent.ts";
import { GOOD, example, fakeClient, sample } from "./helpers.ts";

const candidate = sample();

test("returns the analysis, the issues and token usage", async () => {
  const r = await analyze(example("01-engineering-manager.txt"), { client: fakeClient(GOOD), candidate });
  assert.equal(r.ok, true);
  assert.equal(r.analysis.company, "Northwind Freight");
  assert.deepEqual([r.inputTokens, r.outputTokens], [1200, 900]);
});

test("request shape", async () => {
  const client = fakeClient(GOOD);
  await analyze("A post long enough to analyze.", { client, candidate, effort: "medium" });
  const call = client.calls[0];
  assert.equal(call.model, "claude-haiku-5-5");
  assert.equal(call.output_config.effort, "medium");
  assert.equal(call.output_config.format.type, "json_schema");
  assert.ok(!("fallbacks" in call) && !("betas" in call)); // Haiku has no server-side fallback
  assert.ok(call.system.includes("Never invent"));
  assert.ok(call.messages[0].content.includes("A post long enough"));
});

test("another model can be used, with a fallback where the API offers one", async () => {
  for (const model of ["claude-sonnet-5-6", "claude-opus-5-5", "claude-opus-5-6"]) {
    const client = fakeClient(GOOD);
    await analyze("post", { client, candidate, model });
    assert.equal(client.calls[0].model, model);
    assert.equal(client.calls[0].fallbacks, "default");
    assert.deepEqual(client.calls[0].betas, ["server-side-fallback-2026-07-01"]);
  }
  assert.deepEqual(fallbackParams("claude-haiku-5-5"), {});
});

test("issues are reported, not thrown", async () => {
  const r = await analyze("post", { client: fakeClient({ ...GOOD, hard_filters_failed: ["Hybrid"] }), candidate });
  assert.equal(r.ok, false);
  assert.ok(r.issues.length > 0);
});

test("a refusal throws Refused", async () => {
  await assert.rejects(analyze("post", { client: fakeClient(null, "refusal"), candidate }), Refused);
});

test("a truncated answer throws", async () => {
  await assert.rejects(analyze("post", { client: fakeClient(null, "max_tokens"), candidate }), /cut off/);
});

test("an answer that never matched the schema throws Incomplete", async () => {
  await assert.rejects(analyze("post", { client: fakeClient(GOOD, "schema_enforcement_failed"), candidate }), Incomplete);
});

test("an empty post throws", async () => {
  await assert.rejects(analyze("   ", { client: fakeClient(GOOD), candidate }), /empty job post/);
});

test("draftAnyway asks for the drafts without touching the usual prompt", async () => {
  const ruledOut = { ...GOOD, fit: "no", hard_filters_failed: ["Hybrid"] };
  const client = fakeClient(ruledOut);
  assert.equal((await analyze("post", { client, candidate, draftAnyway: true })).ok, true);
  assert.equal((await analyze("post", { client, candidate })).ok, false);
  const [anyway, usual] = client.calls.map((c) => c.system);
  assert.ok(anyway.startsWith(usual) && anyway.includes("wants the CV and cover letter anyway"));
});
