import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check } from "../src/checks.ts";
import { parseCandidate } from "../src/profile.ts";
import { FitAnalysis } from "../src/schema.ts";
import { EXAMPLES, loadSite } from "../src/site.ts";

const site = loadSite();
const body = (path: string) => site.get(path)!.body.toString();

describe("site", () => {
  test("every file the page asks for is served", () => {
    const html = body("/");
    for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]*)"/g)) assert.ok(site.has(path), path);
    for (const [, name] of html.matchAll(/data-example="([^"]+)"/g)) assert.ok(site.has(`/examples/${name}.json`), name);
    for (const [, name] of body("/web/main.ts").matchAll(/from "\.\/([^"]+)"/g)) assert.ok(site.has(`/web/${name}`), name);
  });
  test("the scripts reach the browser as plain JavaScript, without server imports", () => {
    for (const path of ["/web/main.ts", "/web/form.ts"]) {
      assert.doesNotMatch(body(path), /\binterface\b|\bimport type\b/);
      assert.doesNotMatch(body(path), /from "\.\.\/src/);
    }
  });
  test("the page has nothing inline, which its security policy would block", () => {
    assert.doesNotMatch(body("/"), /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/);
  });
  for (const name of EXAMPLES)
    test(`saved example ${name} follows the schema and passes every check`, () => {
      const { post, candidate, analysis } = JSON.parse(body(`/examples/${name}.json`));
      const a = FitAnalysis.parse(analysis);
      assert.deepEqual(check(a, parseCandidate(candidate)), []);
      assert.ok(post.includes(a.company));
      assert.equal(candidate.profile.name, "Alex Sample");
    });
});

test("the saved comparison ranks the saved examples, without drafts", () => {
  const { ranking } = JSON.parse(body("/examples/compare.json"));
  assert.deepEqual(ranking.map((r: any) => r.name).sort(), EXAMPLES);
  assert.equal(ranking.at(-1).analysis.fit, "no");
  assert.ok(ranking.every((r: any) => !("draft" in r.analysis) && site.has(`/examples/${r.name}.json`)));
});
