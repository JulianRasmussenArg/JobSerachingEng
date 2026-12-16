import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { Refused, type AnalysisResult } from "../src/agent.ts";
import { createApi, type ApiOptions } from "../src/server.ts";
import { GOOD, parse, sample } from "./helpers.ts";

const candidate = sample();
const POST = "Engineering Manager, remote from anywhere. Node.js, AWS.";

function result(issues: string[] = []): AnalysisResult {
  return { analysis: parse(GOOD), issues, ok: !issues.length, model: "claude-opus-5-5", inputTokens: 4100, outputTokens: 2300 };
}

const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

/** Starts an API on a free port with a fake analyze(); returns its URL and what it saw. */
async function start(opts: Partial<ApiOptions> = {}) {
  const calls: { post: string; effort: string }[] = [];
  const logs: string[] = [];
  const server = createApi({
    candidate,
    analyze: async (post, o) => {
      calls.push({ post, effort: o.effort });
      return result();
    },
    log: (l) => logs.push(l),
    ...opts,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, calls, logs };
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});

describe("info", () => {
  test("health and description", async () => {
    const { url } = await start();
    assert.deepEqual(await (await fetch(`${url}/health`)).json(), { status: "ok" });
    const info = await (await fetch(url)).json();
    assert.equal(info.candidate, "Alex Sample");
    assert.ok(info.endpoints["POST /analyze"]);
  });
  test("unknown path and wrong method", async () => {
    const { url } = await start();
    assert.equal((await fetch(`${url}/nope`)).status, 404);
    const r = await fetch(`${url}/analyze`);
    assert.equal(r.status, 405);
    assert.equal(r.headers.get("allow"), "POST, OPTIONS");
  });
});

describe("POST /analyze", () => {
  test("returns the analysis, the issues, the offer and usage", async () => {
    const { url, calls } = await start();
    const r = await fetch(`${url}/analyze`, json({ post: POST, effort: "medium" }));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const body = await r.json();
    assert.equal(body.analysis.company, "Northwind Freight");
    assert.deepEqual(body.issues, []);
    assert.equal(body.ok, true);
    assert.equal(body.offer.folder, "01 Northwind Freight");
    assert.deepEqual(body.usage, { input_tokens: 4100, output_tokens: 2300 });
    assert.deepEqual(calls, [{ post: POST, effort: "medium" }]);
  });
  test("the post as plain text, default effort high", async () => {
    const { url, calls } = await start();
    const r = await fetch(`${url}/analyze`, { method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: POST });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, [{ post: POST, effort: "high" }]);
  });
  test("no offer when a check failed", async () => {
    const { url } = await start({ analyze: async () => result(["bad"]) });
    const body = await (await fetch(`${url}/analyze`, json({ post: POST }))).json();
    assert.equal(body.ok, false);
    assert.equal(body.offer, null);
  });
  test("bad input", async () => {
    const { url, calls } = await start();
    const status = async (init: RequestInit) => (await fetch(`${url}/analyze`, init)).status;
    assert.equal(await status({ method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" }), 400);
    assert.equal(await status(json([1, 2])), 400);
    assert.equal(await status(json({ post: "   " })), 400);
    assert.equal(await status(json({ text: POST })), 400);
    assert.equal(await status(json({ post: POST, effort: "xhigh" })), 400);
    assert.equal(await status({ method: "POST", headers: { "Content-Type": "application/xml" }, body: "<post/>" }), 415);
    assert.equal(calls.length, 0);
  });
  test("size limits", async () => {
    const { url } = await start({ maxBodyBytes: 1000, maxPostChars: 100 });
    assert.equal((await fetch(`${url}/analyze`, json({ post: "x".repeat(2000) }))).status, 413);
    const r = await fetch(`${url}/analyze`, json({ post: "x".repeat(200) }));
    assert.equal(r.status, 413);
    assert.match((await r.json()).error, /max 100 characters/);
  });
});

describe("protection", () => {
  test("bearer token", async () => {
    const { url, calls } = await start({ token: "s3cret" });
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 401);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }, { Authorization: "Bearer wrong" }))).status, 401);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }, { Authorization: "Bearer s3cret" }))).status, 200);
    assert.equal(calls.length, 1);
    assert.equal((await fetch(`${url}/health`)).status, 200); // probes need no token
  });
  test("per-client hourly limit, then a new window", async () => {
    let t = 0;
    const { url, calls } = await start({ perClientPerHour: 2, now: () => t });
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
    const r = await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), "3600");
    t = 3_600_000;
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
    assert.equal(calls.length, 3);
  });
  test("forwarded addresses count only behind a trusted proxy", async () => {
    const { url } = await start({ perClientPerHour: 1, trustProxy: true });
    const from = (ip: string) => fetch(`${url}/analyze`, json({ post: POST }, { "X-Forwarded-For": `${ip}, 10.0.0.1` }));
    assert.equal((await from("1.1.1.1")).status, 200);
    assert.equal((await from("2.2.2.2")).status, 200);
    assert.equal((await from("1.1.1.1")).status, 429);
  });
  test("daily limit for the whole server", async () => {
    const { url } = await start({ perDay: 1, trustProxy: true });
    const from = (ip: string) => fetch(`${url}/analyze`, json({ post: POST }, { "X-Forwarded-For": ip }));
    assert.equal((await from("1.1.1.1")).status, 200);
    const r = await from("2.2.2.2");
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /daily limit/);
  });
  test("invalid requests don't use up the limit", async () => {
    const { url } = await start({ perClientPerHour: 1 });
    assert.equal((await fetch(`${url}/analyze`, json({ post: "" }))).status, 400);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
  });
  test("CORS only for allowed origins", async () => {
    const { url } = await start({ allowedOrigins: ["https://example.com"] });
    const ok = await fetch(`${url}/analyze`, { method: "OPTIONS", headers: { Origin: "https://example.com" } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get("access-control-allow-origin"), "https://example.com");
    assert.match(ok.headers.get("access-control-allow-headers")!, /Authorization/);
    const other = await fetch(`${url}/health`, { headers: { Origin: "https://evil.example" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
  });
  test("logs never include the post", async () => {
    const { url, logs } = await start();
    await fetch(`${url}/analyze`, json({ post: "SECRET-POST-TEXT" }));
    assert.ok(logs.some((l) => l.startsWith("POST /analyze 200")));
    assert.ok(!logs.join("\n").includes("SECRET-POST-TEXT"));
  });
});

describe("errors", () => {
  test("a refusal is 422", async () => {
    const { url } = await start({ analyze: async () => { throw new Refused("policy"); } });
    const r = await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal(r.status, 422);
    assert.equal((await r.json()).detail, "policy");
  });
  test("a Claude API error is 502 without its details", async () => {
    const { url } = await start({ analyze: async () => { throw new Anthropic.APIConnectionError({ message: "key sk-ant-xyz rejected" }); } });
    const r = await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal(r.status, 502);
    assert.ok(!(await r.text()).includes("sk-ant"));
  });
  test("an unexpected error is 500 without its details", async () => {
    const { url } = await start({ analyze: async () => { throw new Error("internal detail"); } });
    const r = await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: "internal error" });
  });
});
