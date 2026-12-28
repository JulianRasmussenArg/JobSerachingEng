import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { zipSync } from "fflate";
import * as L from "../src/linkedin.ts";
import type { Profile } from "../src/profile.ts";
import { LINKEDIN_EXPORT } from "./helpers.ts";

function check({ profile: p, skills }: L.Imported) {
  assert.equal(p.name, "Alex Sample");
  assert.equal(p.location, "Springfield, Example Country");
  assert.equal(p.email, "alex.sample@example.com");
  assert.equal(p.linkedin, "https://example.com/alex");
  assert.deepEqual(p.jobs.map((j) => j.key), ["acme-consulting-solution", "globex-software-engineer", "initech-senior-software"]);
  const acme = p.jobs[0];
  assert.equal(acme.title, "Solution Lead — Acme Consulting");
  assert.equal(acme.dates, "Jan 2024 – Present");
  assert.equal(acme.intro, "Own the technical strategy and delivery of client solutions.");
  assert.deepEqual(acme.bullets, ["Lead a team of 10 from planning through release.", "Set standards for code review, CI/CD and automated testing."]);
  assert.equal(p.jobs[1].intro, null);
  assert.equal(p.jobs[1].bullets[0], "Hiring, 1:1s, feedback and career growth.");
  assert.deepEqual(p.jobs[2].bullets, []);
  assert.deepEqual(p.education, ["B.Sc. in Computer Science, Example University — 2014"]);
  assert.deepEqual(p.certifications, ["Example Cloud Practitioner — Example Vendor, Mar 2022"]);
  assert.deepEqual(p.languages[0], ["English", "Native or bilingual proficiency"]);
  assert.deepEqual(skills, { "From LinkedIn": "Node.js, TypeScript, Engineering Management" });
}

describe("data export", () => {
  test("from the unzipped folder", () => check(L.fromExport(LINKEDIN_EXPORT)));
  test("from a ZIP with a subfolder", () => {
    const dir = mkdtempSync(join(tmpdir(), "jobagent-"));
    try {
      const files: Record<string, Uint8Array> = {};
      for (const n of readdirSync(LINKEDIN_EXPORT)) files[`export/${n}`] = readFileSync(join(LINKEDIN_EXPORT, n));
      const z = join(dir, "Basic_LinkedInDataExport.zip");
      writeFileSync(z, zipSync(files));
      check(L.fromExport(z));
      check(L.fromExportZip(readFileSync(z)));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("missing files give an empty profile", () => {
    const dir = mkdtempSync(join(tmpdir(), "jobagent-"));
    try {
      const r = L.fromExport(dir);
      assert.deepEqual([r.profile.name, r.profile.jobs, r.skills], ["Unnamed", [], {}]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("not a ZIP or a folder", () => assert.throws(() => L.fromExport(join(LINKEDIN_EXPORT, "Skills.csv")), /expected the LinkedIn export/));
});

describe("parsing", () => {
  test("a description with mixed lines", () => {
    assert.deepEqual(L.splitDescription("Led the platform team.\n1) Cut deploy time.\n* Hired 4 engineers.\nPlain line."),
      { intro: "Led the platform team.", bullets: ["Cut deploy time.", "Hired 4 engineers.", "Plain line."] });
  });
  test("CSV with quotes, doubled quotes and line breaks", () => {
    assert.deepEqual(L.parseCsv('a,"b, c","say ""hi""\nthere"\r\n1,2,3'), [["a", "b, c", 'say "hi"\nthere'], ["1", "2", "3"]]);
  });
});

describe("profile PDF", () => {
  const out = {
    name: "Alex Sample", location: "Springfield", email: "", phone: "+1 555 0100", linkedin: "https://www.linkedin.com/in/example",
    jobs: [{ key: "Bad Key!", title: "Solution Lead — Acme", dates: "2024 – Present", intro: "", bullets: ["A."] },
      { key: "bad-key", title: "EM — Globex", dates: "2021 – 2023", intro: "Managed teams.", bullets: [] }],
    education: ["B.Sc."], certifications: [], languages: [{ name: "English", level: "Native" }], skills: "Node.js, TypeScript",
  };
  function withPdf<T>(fn: (path: string) => Promise<T>) {
    const dir = mkdtempSync(join(tmpdir(), "jobagent-"));
    const path = join(dir, "Profile.pdf");
    writeFileSync(path, "%PDF-1.4 fake");
    return fn(path).finally(() => rmSync(dir, { recursive: true, force: true }));
  }
  test("sends the PDF and re-keys the jobs", () => withPdf(async (path) => {
    const calls: any[] = [];
    const client = { messages: { parse: async (p: any) => { calls.push(p); return { stop_reason: "end_turn", parsed_output: out }; } } };
    const { profile, skills }: { profile: Profile; skills: Record<string, string> } = await L.fromPdf(path, client);
    assert.equal(calls[0].messages[0].content[0].source.media_type, "application/pdf");
    assert.equal(calls[0].model, "claude-haiku-5-5");
    assert.deepEqual(profile.jobs.map((j) => j.key), ["bad-key", "bad-key-2"]);
    assert.equal(profile.jobs[0].intro, null);
    assert.equal(profile.phone, "+1 555 0100");
    assert.deepEqual(profile.languages, [["English", "Native"]]);
    assert.deepEqual(skills, { "From LinkedIn": "Node.js, TypeScript" });
  }));
  test("only a real address is kept as the LinkedIn link", () => withPdf(async (path) => {
    const linkedin = async (shown: string) => (await L.fromPdf(path, { messages: { parse: async () =>
      ({ stop_reason: "end_turn", parsed_output: { ...out, linkedin: shown } }) } })).profile.linkedin;
    assert.equal(await linkedin("LinkedIn"), "");
    assert.equal(await linkedin("linkedin.com/in/example"), "https://linkedin.com/in/example");
    assert.equal(await linkedin("https://www.linkedin.com/in/example"), "https://www.linkedin.com/in/example");
  }));
  test("a failure throws", () => withPdf(async (path) => {
    const client = { messages: { parse: async () => ({ stop_reason: "refusal", parsed_output: null }) } };
    await assert.rejects(L.fromPdf(path, client), /could not read the profile/);
  }));
});
