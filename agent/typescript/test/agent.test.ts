import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, Refused } from "../src/agent.ts";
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
  assert.equal(call.model, "claude-opus-5-5");
  assert.equal(call.output_config.effort, "medium");
  assert.equal(call.output_config.format.type, "json_schema");
  assert.deepEqual(call.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(call.fallbacks, "default");
  assert.ok(call.system.includes("Never invent"));
  assert.ok(call.messages[0].content.includes("A post long enough"));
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

test("an empty post throws", async () => {
  await assert.rejects(analyze("   ", { client: fakeClient(GOOD), candidate }), /empty job post/);
});
