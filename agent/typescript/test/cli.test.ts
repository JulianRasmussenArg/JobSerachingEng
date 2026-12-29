import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { AnalysisResult } from "../src/agent.ts";
import { main } from "../src/cli.ts";
import * as P from "../src/profile.ts";
import { EXAMPLES, GOOD, LINKEDIN_EXPORT, good, parse } from "./helpers.ts";

const POST = join(EXAMPLES, "01-engineering-manager.txt");

function result(a: unknown, issues: string[] = []): AnalysisResult {
  return { analysis: parse(a), issues, ok: !issues.length, questions: [], model: "claude-haiku-5-5", inputTokens: 4100, outputTokens: 2300 };
}

async function run(args: string[], r?: AnalysisResult) {
  const lines: string[] = [];
  const io = { out: (s: string) => lines.push(s), err: (s: string) => lines.push(s), analyze: async () => r! };
  const code = await main(args, io);
  return { code, out: lines.join("\n") };
}

describe("analyze", () => {
  test("text report, same format as Python", async () => {
    const { code, out } = await run([POST], result(GOOD));
    assert.equal(code, 0);
    assert.equal(out, [
      "Engineering Manager, Platform at Northwind Freight: fit PARTIAL",
      "  Management, delivery and backend stack match. Gaps: React only for maintenance and no Terraform, both nice to have.",
      "  MATCH  3+ years managing software engineers  [em]",
      "  MATCH  Node.js / TypeScript backend  [dev]",
      "  MATCH  AWS (Lambda, API Gateway, RDS)  [skills]",
      "  GAP    React: Only minor features and maintenance.",
      "  GAP    Terraform: Not in my experience.",
      "Checks: all rules held",
      "Tokens: 4100 in, 2300 out (claude-haiku-5-5)"].join("\n"));
  });
  test("JSON report", async () => {
    const { code, out } = await run(["analyze", POST, "--json"], result(GOOD, ["x"]));
    assert.equal(code, 1);
    const data = JSON.parse(out);
    assert.equal(data.analysis.fit, "partial");
    assert.deepEqual(data.issues, ["x"]);
  });
  test("writes the offer JSON for cv-generator", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jobagent-"));
    try {
      const file = join(dir, "offer.json");
      await run([POST, "--offer", file], result(GOOD));
      assert.equal(JSON.parse(readFileSync(file, "utf8")).bullets.em.length, 2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("no PDFs when checks fail", async () => {
    const { code, out } = await run([POST, "--pdf", "/tmp/never"], result(GOOD, ["bad"]));
    assert.equal(code, 1);
    assert.ok(out.includes("No PDFs: fix the issues above first"));
  });
  test("no PDFs for rejected posts", async () => {
    const { out } = await run([POST, "--pdf", "/tmp/never"], result(good({ fit: "no", hard_filters_failed: ["Hybrid"], draft: null })));
    assert.ok(out.includes("No PDFs: the post failed a hard filter."));
  });
  test("bad usage exits with 2", async () => {
    assert.equal((await run(["analyze"])).code, 2);
    assert.equal((await run([POST, "--effort", "max"])).code, 2);
  });
});

describe("profile", () => {
  let dir: string, path: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "jobagent-")); path = join(dir, "me.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const prof = (...args: string[]) => run(["profile", "--file", path, ...args]);

  test("build a profile from scratch", async () => {
    assert.equal((await prof("init", "Alex Sample")).code, 0);
    await prof("set", "hire_from", "Argentina");
    assert.ok((await prof("add-job", "Engineering Manager — Globex", "2021 – 2024", "--key", "em")).out.includes("added job 'em'"));
    await prof("add-bullet", "em", "Hiring and 1:1s.");
    await prof("skill", "Backend", "Node.js, Java");
    await prof("lack", "Go", "Kafka");
    await prof("limit", "React", "maintenance only");
    const c = P.load(path);
    assert.deepEqual(c.profile.jobs[0].bullets, ["Hiring and 1:1s."]);
    assert.deepEqual(c.not_in_profile, ["Go", "Kafka"]);
    assert.deepEqual(P.warnings(c), []);
    const { out } = await prof("show");
    assert.ok(out.includes("[em] Engineering Manager — Globex (2021 – 2024)"));
    assert.ok(out.includes("Not in profile: Go, Kafka"));
  });
  test("init does not overwrite", async () => {
    await prof("init", "A");
    const r = await prof("init", "B");
    assert.equal(r.code, 1);
    assert.ok(r.out.includes("already exists"));
    assert.equal((await prof("init", "B", "--force")).code, 0);
  });
  test("import the LinkedIn export", async () => {
    const r = await prof("import-linkedin", LINKEDIN_EXPORT);
    assert.equal(r.code, 0);
    assert.ok(r.out.includes("Imported 3 jobs"));
    assert.ok(r.out.includes("not_in_profile is empty"));
    assert.equal(P.load(path).profile.name, "Alex Sample");
  });
  test("dry run saves nothing", async () => {
    const r = await prof("import-linkedin", LINKEDIN_EXPORT, "--dry-run");
    assert.ok(r.out.includes("(dry run: nothing saved)"));
    assert.equal(existsSync(path), false);
  });
  test("errors exit with 2", async () => {
    await prof("init", "A");
    const r = await prof("remove-job", "nope");
    assert.equal(r.code, 2);
    assert.ok(r.out.includes("error: no job with key 'nope'"));
    assert.equal((await prof("add-job", "X", "2020", "--key", "Bad Key")).code, 2);
  });
});
