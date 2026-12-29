import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { Incomplete, Refused, type AnalysisResult } from "../src/agent.ts";
import type { CvFile } from "../src/cv.ts";
import { CvError } from "../src/cv.ts";
import { LinkError } from "../src/link.ts";
import { newCandidate, type CandidateFile } from "../src/profile.ts";
import { createApi, type ApiOptions } from "../src/server.ts";
import { GOOD, parse, pdfText, sample } from "./helpers.ts";

const candidate = sample();
const POST = "Engineering Manager, remote from anywhere. Node.js, AWS.";

function result(issues: string[] = []): AnalysisResult {
  return { analysis: parse(GOOD), issues, ok: !issues.length, questions: [], model: "claude-haiku-5-5", inputTokens: 4100, outputTokens: 2300 };
}

const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

/** Starts an API on a free port with a fake analyze(); returns its URL and what it saw. */
async function start(opts: Partial<ApiOptions> = {}) {
  const calls: { post: string; effort: string }[] = [];
  const candidates: CandidateFile[] = [];
  const cvs: CvFile[] = [];
  const anyway: boolean[] = [];
  const logs: string[] = [];
  const server = createApi({
    candidate,
    analyze: async (post, o) => {
      calls.push({ post, effort: o.effort });
      candidates.push(o.candidate);
      anyway.push(o.draftAnyway);
      return result();
    },
    compare: async () => { throw new Error("not expected"); },
    readLink: async () => { throw new Error("not expected"); },
    readCv: async (file) => {
      cvs.push(file);
      return { profile: structuredClone(candidate.profile), skills: { Backend: "Node.js" } };
    },
    perDay: 100,
    log: (l) => logs.push(l),
    ...opts,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, calls, candidates, cvs, anyway, logs };
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});

describe("info", () => {
  test("health and description", async () => {
    const { url } = await start();
    assert.deepEqual(await (await fetch(`${url}/health`)).json(), { status: "ok" });
    const info = await (await fetch(`${url}/api`)).json();
    assert.equal(info.candidate, "Alex Sample");
    assert.ok(info.endpoints["POST /analyze"]);
    assert.equal(info.token_required, false);
    assert.equal(info.roles.em, "Engineering Manager — Globex Software");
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

const upload = (body: string | Uint8Array, headers: Record<string, string> = {}) => ({
  method: "POST", headers: { "Content-Type": "application/octet-stream", ...headers }, body: body as BodyInit,
});
/** A visitor's candidate: valid, and different from the server's own. */
function visitor(change: (c: CandidateFile) => void = () => {}): CandidateFile {
  const c = structuredClone(candidate);
  c.profile.name = "Vera Visitor";
  change(c);
  return c;
}

describe("the page", () => {
  test("is served at / with its script, locked to this origin", async () => {
    const { url } = await start();
    const r = await fetch(url);
    assert.match(r.headers.get("content-type")!, /text\/html/);
    assert.match(r.headers.get("content-security-policy")!, /default-src 'none'; script-src 'self'/);
    assert.match(await r.text(), /<h1>/);
    const js = await fetch(`${url}/web/main.ts`);
    assert.match(js.headers.get("content-type")!, /text\/javascript/);
    assert.equal((await fetch(url, { method: "HEAD" })).status, 200);
  });
  test("no other file is reachable", async () => {
    const { url } = await start();
    for (const p of ["/web/../package.json", "/web/%2e%2e/package.json", "/package.json", "/src/server.ts", "/web/"])
      assert.equal((await fetch(url + p)).status, 404, p);
  });
});

describe("POST /analyze with a visitor's candidate", () => {
  test("uses it instead of the server's", async () => {
    const { url, candidates } = await start();
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST, candidate: visitor() }))).status, 200);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
    assert.deepEqual(candidates.map((c) => c.profile.name), ["Vera Visitor", "Alex Sample"]);
  });
  test("rejects one that is invalid, incomplete or too long, without using the limit", async () => {
    const { url, calls } = await start({ perDay: 1 });
    const send = async (c: unknown) => { const r = await fetch(`${url}/analyze`, json({ post: POST, candidate: c })); return [r.status, (await r.json()).error]; };
    assert.match((await send({ profile: {} }))[1], /'candidate' is not valid: profile.name/);
    assert.equal((await send("me"))[0], 400);
    assert.match((await send(newCandidate("X")))[1], /at least one job/);
    assert.match((await send(visitor((c) => { c.criteria.hire_from = " "; })))[1], /hire_from/);
    assert.match((await send(visitor((c) => { c.not_in_profile = Array.from({ length: 201 }, (_, i) => `t${i}`); })))[1], /max 200/);
    assert.equal((await send(visitor((c) => { c.profile.jobs[0].bullets = ["x".repeat(41_000)]; })))[0], 413);
    assert.equal((await send(visitor((c) => { c.criteria.work_model = "x".repeat(41_000); })))[0], 413);
    assert.equal(calls.length, 0);
    assert.equal((await send(visitor()))[0], 200);
  });
});

describe("POST /profile", () => {
  test("returns a candidate ready to edit", async () => {
    const { url, cvs } = await start();
    const r = await fetch(`${url}/profile`, upload("My CV as text"));
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.source, "text");
    assert.equal(body.candidate.profile.name, "Alex Sample");
    assert.deepEqual(body.candidate.skills, { Backend: "Node.js" });
    assert.deepEqual(cvs, [{ kind: "text", text: "My CV as text" }]);
  });
  test("bad uploads", async () => {
    const { url, cvs } = await start({ maxUploadBytes: 100 });
    assert.equal((await fetch(`${url}/profile`, upload(""))).status, 422);
    assert.equal((await fetch(`${url}/profile`, upload(new Uint8Array([0xff, 0xd8, 0xff])))).status, 422);
    assert.equal((await fetch(`${url}/profile`, upload("x".repeat(101)))).status, 413);
    assert.equal((await fetch(`${url}/profile`, { method: "POST", body: "cv", headers: { "Content-Type": "text/plain" } })).status, 415);
    assert.equal(cvs.length, 0);
  });
  test("has its own daily limit, so reading a CV never uses up an analysis", async () => {
    const { url } = await start({ perDay: 1, importsPerDay: 1 });
    assert.equal((await fetch(`${url}/profile`, upload("cv"))).status, 200);
    const r = await fetch(`${url}/profile`, upload("cv"));
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /by hand/);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
  });
  test("a file rejected before the paid call is given back; one rejected after it is not", async () => {
    let spent = false;
    const { url } = await start({ importsPerDay: 1, readCv: async () => { throw new CvError("too long", spent); } });
    assert.equal((await fetch(`${url}/profile`, upload("cv"))).status, 422);
    spent = true;
    assert.equal((await fetch(`${url}/profile`, upload("cv"))).status, 422);
    assert.equal((await fetch(`${url}/profile`, upload("cv"))).status, 429);
  });
  test("needs the token, and never logs the CV", async () => {
    const { url, logs } = await start({ token: "s3cret", readCv: async () => { throw new Error("bad JSON near SECRET-CV"); } });
    assert.equal((await fetch(`${url}/profile`, upload("SECRET-CV"))).status, 401);
    assert.equal((await fetch(`${url}/profile?q=SECRET-CV`, upload("SECRET-CV", { Authorization: "Bearer s3cret" }))).status, 500);
    assert.ok(logs.length >= 3);
    assert.ok(!logs.join("\n").includes("SECRET-CV"));
  });
});

describe("POST /pdf", () => {
  test("prints the CV and the letter", async () => {
    const { url } = await start();
    for (const [kind, name] of [["cv", "CV"], ["letter", "Cover letter"]]) {
      const r = await fetch(`${url}/pdf`, json({ kind, analysis: GOOD, candidate: visitor(), date: "2026-12-28" }));
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("content-type"), "application/pdf");
      assert.ok(decodeURIComponent(r.headers.get("content-disposition")!).includes(`Vera Visitor - ${name} (Engineering Manager, Platform, Northwind Freight).pdf`));
      assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
    }
  });
  test("the server's own candidate is printed without email or phone", async () => {
    const { url } = await start();
    const text = async (body: object) => pdfText(Buffer.from(await (await fetch(`${url}/pdf`, json({ kind: "cv", analysis: GOOD, ...body }))).arrayBuffer()));
    const own = await text({});
    assert.ok(own.includes("Alex Sample") && !own.includes("example.com") && !own.includes("555"));
    assert.ok((await text({ candidate: visitor() })).includes("alex.sample@example.com"));
  });
  test("runs the checks again: an edited draft is refused", async () => {
    const { url } = await start();
    const bad = structuredClone(GOOD);
    bad.draft.bullets[0].bullets.push("Cut costs by 87%.");
    assert.equal((await fetch(`${url}/pdf`, json({ kind: "cv", analysis: bad }))).status, 422);
    assert.equal((await fetch(`${url}/pdf`, json({ kind: "cv", analysis: { ...GOOD, draft: null } }))).status, 422);
  });
  test("bad input", async () => {
    const { url } = await start();
    const status = async (b: unknown) => (await fetch(`${url}/pdf`, json(b))).status;
    assert.equal(await status({ kind: "zip", analysis: GOOD }), 400);
    assert.equal(await status({ kind: "cv", analysis: {} }), 400);
    assert.equal(await status({ kind: "cv", analysis: GOOD, date: "28/12/2026" }), 400);
    assert.equal(await status({ kind: "cv", analysis: GOOD, date: 5 }), 400);
  });
  test("odd names can't break the header", async () => {
    const { url } = await start();
    const odd = { ...GOOD, company: "A\r\nX: 1\"/\ud800 Ñandú" };
    const r = await fetch(`${url}/pdf`, json({ kind: "cv", analysis: odd }));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x"), null);
  });
  test("has its own limit and doesn't use up analyses", async () => {
    const { url } = await start({ perDay: 1, freePerClientPerHour: 1 });
    assert.equal((await fetch(`${url}/pdf`, json({ kind: "cv", analysis: GOOD }))).status, 200);
    assert.equal((await fetch(`${url}/pdf`, json({ kind: "cv", analysis: GOOD }))).status, 429);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
  });
});

describe("drafts for a job that is ruled out", () => {
  const ruledOut = { ...GOOD, fit: "no", hard_filters_failed: ["Hybrid in Austin"] };
  test("only when asked for, and it uses up an analysis", async () => {
    const { url, anyway } = await start({ perDay: 2 });
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST, draft_anyway: "yes" }))).status, 400);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST, draft_anyway: true }))).status, 200);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST, draft_anyway: true }))).status, 429);
    assert.deepEqual(anyway, [false, true]);
  });
  test("their PDFs need the same request, and the other checks still hold", async () => {
    const { url } = await start();
    const status = async (b: object) => (await fetch(`${url}/pdf`, json({ kind: "letter", ...b }))).status;
    assert.equal(await status({ analysis: ruledOut }), 422);
    assert.equal(await status({ analysis: ruledOut, draft_anyway: true }), 200);
    const lie = structuredClone(ruledOut);
    lie.draft.headline = "Terraform expert";
    assert.equal(await status({ analysis: lie, draft_anyway: true }), 422);
  });
});

describe("what is left today", () => {
  const left = async (url: string) => (await (await fetch(`${url}/api`)).json()).analyses;
  test("ten a day by default, counting down and back up the next day", async () => {
    let t = 0;
    const { url } = await start({ perDay: undefined, perClientPerHour: 0, now: () => t });
    assert.deepEqual(await left(url), { per_day: 10, left_today: 10 });
    await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal((await left(url)).left_today, 9);
    for (let i = 0; i < 9; i++) await fetch(`${url}/analyze`, json({ post: POST }));
    assert.equal((await left(url)).left_today, 0);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 429);
    t = 24 * 3_600_000;
    assert.equal((await left(url)).left_today, 10);
  });
  test("an API error status gives the analysis back; an incomplete answer doesn't", async () => {
    let error: Error = Anthropic.APIError.generate(529, undefined, "overloaded", new Headers());
    const { url } = await start({ perDay: 2, analyze: async () => { throw error; } });
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 503);
    assert.equal((await left(url)).left_today, 2);
    error = new Incomplete("cut off");
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 502);
    assert.equal((await left(url)).left_today, 1);
  });
});

describe("POST /post", () => {
  test("returns the text of the link, cut to the longest post accepted", async () => {
    const seen: unknown[] = [];
    const { url, logs } = await start({ maxPostChars: 500, readLink: async (u, o) => { seen.push([u, o]); return { text: "Dev at Acme", source: "job", truncated: false }; } });
    const r = await fetch(`${url}/post`, json({ url: " https://jobs.example/SECRET-LINK " }));
    assert.deepEqual(await r.json(), { text: "Dev at Acme", source: "job", truncated: false });
    assert.deepEqual(seen, [["https://jobs.example/SECRET-LINK", { maxChars: 500 }]]);
    assert.ok(!logs.join("\n").includes("SECRET-LINK"));
  });
  test("a link that can't be read is 422 with the reason, and uses no analysis", async () => {
    const { url } = await start({ perDay: 1, readLink: async () => { throw new LinkError("paste the text instead"); } });
    const r = await fetch(`${url}/post`, json({ url: "https://jobs.example" }));
    assert.deepEqual([r.status, await r.json()], [422, { error: "paste the text instead" }]);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200);
  });
  test("bad input, the token and its own limit", async () => {
    const readLink = async () => ({ text: "x", source: "page" as const, truncated: false });
    const { url } = await start({ readLink, linksPerClientPerHour: 1 });
    const status = async (b: unknown) => (await fetch(`${url}/post`, json(b))).status;
    assert.equal(await status({}), 400);
    assert.equal(await status({ url: 5 }), 400);
    assert.equal(await status({ url: "https://x/" + "a".repeat(2000) }), 400);
    assert.equal((await fetch(`${url}/post`, { method: "POST", body: "https://x" })).status, 415);
    assert.equal(await status({ url: "https://x" }), 200);
    assert.equal(await status({ url: "https://x" }), 429);
    assert.equal((await fetch(`${(await start({ readLink, token: "t" })).url}/post`, json({ url: "https://x" }))).status, 401);
  });
  test("the real reader refuses this server's own network", async () => {
    const { readLink } = await import("../src/link.ts");
    const { url } = await start({ readLink });
    const r = await fetch(`${url}/post`, json({ url: `${url}/health` }));
    assert.equal(r.status, 422);
    assert.match((await r.json()).error, /can't be reached/);
  });
});

describe("POST /compare", () => {
  const { draft: _, ...analysis } = parse(GOOD);
  const done = (index: number) => ({ index, result: { analysis, issues: [], model: "m", inputTokens: 10, outputTokens: 5 } });
  test("returns the ranking, the usage and which posts failed", async () => {
    const seen: any[] = [];
    const { url } = await start({ compare: async (posts, o) => { seen.push([posts, o.effort, o.candidate.profile.name]); return [done(1), done(2), { index: 0, result: null, error: new Refused("policy") }]; } });
    const r = await fetch(`${url}/compare`, json({ posts: ["a", "b", "c"], candidate: visitor() }));
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual(body.ranking.map((x: any) => [x.index, x.analysis?.company ?? x.error]), [[1, "Northwind Freight"], [2, "Northwind Freight"], [0, "Claude declined to read this post"]]);
    assert.deepEqual(body.usage, { input_tokens: 20, output_tokens: 10 });
    assert.deepEqual(seen, [[["a", "b", "c"], "medium", "Vera Visitor"]]);
  });
  test("counts as two analyses, and needs both", async () => {
    const { url, calls } = await start({ perDay: 3, compare: async () => [done(0), done(1)] });
    const compare = () => fetch(`${url}/compare`, json({ posts: ["a", "b"] }));
    assert.equal((await compare()).status, 200);
    const r = await compare();
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /uses 2/);
    assert.equal((await fetch(`${url}/analyze`, json({ post: POST }))).status, 200); // the one left is still there
    assert.equal(calls.length, 1);
  });
  test("gives both back only when no post was billed", async () => {
    const overloaded = Anthropic.APIError.generate(529, undefined, "overloaded", new Headers());
    let errors: Error[] = [overloaded, overloaded];
    const { url } = await start({ perDay: 2, compare: async () => errors.map((error, index) => ({ index, result: null, error })) });
    const compare = async () => (await fetch(`${url}/compare`, json({ posts: ["a", "b"] }))).status;
    assert.equal(await compare(), 503);
    errors = [new Incomplete("cut off"), overloaded];
    assert.equal(await compare(), 502);
    assert.equal(await compare(), 429);
  });
  test("bad input doesn't use up the limit", async () => {
    const { url } = await start({ perDay: 2, maxPostChars: 10, compare: async () => [done(0), done(1)] });
    const status = async (b: unknown) => (await fetch(`${url}/compare`, json(b))).status;
    assert.equal(await status({ posts: "a" }), 400);
    assert.equal(await status({ posts: ["a"] }), 400);
    assert.equal(await status({ posts: ["a", "b", "c", "d", "e", "f"] }), 400);
    assert.equal(await status({ posts: ["a", " "] }), 400);
    assert.equal(await status({ posts: ["a", "x".repeat(11)] }), 413);
    assert.equal(await status({ posts: ["a", "b"], effort: "max" }), 400);
    assert.equal(await status({ posts: ["a", "b"] }), 200);
  });
});

test("questions reach the answer only when asked for", async () => {
  const asks: boolean[] = [];
  const questions = [{ topic: "Kubernetes", question: "Have you run it?", why: "Must-have" }];
  const { url } = await start({ analyze: async (_, o) => { asks.push(o.ask); return { ...result(), questions: o.ask ? questions : [] }; } });
  assert.deepEqual((await (await fetch(`${url}/analyze`, json({ post: POST, ask: true }))).json()).questions, questions);
  assert.deepEqual((await (await fetch(`${url}/analyze`, json({ post: POST }))).json()).questions, []);
  assert.equal((await fetch(`${url}/analyze`, json({ post: POST, ask: 1 }))).status, 400);
  assert.deepEqual(asks, [true, false]);
});
