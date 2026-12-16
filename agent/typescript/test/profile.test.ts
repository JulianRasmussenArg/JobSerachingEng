import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import * as P from "../src/profile.ts";
import { SHARED } from "./helpers.ts";

let dir: string, path: string, c: P.CandidateFile;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jobagent-"));
  path = join(dir, "candidate.json");
  copyFileSync(join(SHARED, "candidate.json"), path);
  c = P.load(path);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("load and save", () => {
  test("the shared sample is valid and has no warnings", () => {
    assert.deepEqual(c.profile.jobs.map((j) => j.key), ["current", "em", "dev"]);
    assert.deepEqual(P.warnings(c), []);
  });
  test("a round trip writes exactly the same file as Python", () => {
    const before = readFileSync(path, "utf8");
    P.save(c, path);
    assert.equal(readFileSync(path, "utf8"), before);
  });
  test("duplicate keys are rejected", () => {
    const data = structuredClone(c);
    data.profile.jobs[1].key = "current";
    assert.throws(() => P.parseCandidate(data), /duplicate job keys: current/);
  });
  test("a bad key is rejected", () => assert.throws(() => P.checkKey("Has Spaces"), P.ProfileError));
});

describe("edits", () => {
  test("set profile and criteria fields", () => {
    P.setField(c, "location", "Tandil, Argentina");
    P.setField(c, "hire_from", "Uruguay");
    P.setField(c, "target_roles", "EM, Tech Lead , ");
    assert.equal(c.profile.location, "Tandil, Argentina");
    assert.equal(c.criteria.hire_from, "Uruguay");
    assert.deepEqual(c.criteria.target_roles, ["EM", "Tech Lead"]);
    assert.throws(() => P.setField(c, "salary", "1"), P.ProfileError);
  });
  test("add-job generates a unique key and goes on top", () => {
    const k1 = P.addJob(c, "Staff Engineer — Hooli", "2025 – Present");
    const k2 = P.addJob(c, "Staff Engineer — Hooli", "2019");
    assert.deepEqual([k1, k2], ["staff-engineer-hooli", "staff-engineer-hooli-2"]);
    assert.equal(c.profile.jobs[0].key, k2);
    P.addJob(c, "Intern — X", "2010", { key: "intern", last: true });
    assert.equal(c.profile.jobs.at(-1)!.key, "intern");
    assert.throws(() => P.addJob(c, "Again", "2010", { key: "intern" }), /already exists/);
  });
  test("edit and rename a job", () => {
    P.updateJob(c, "dev", { dates: "2014 – 2021", newKey: "initech" });
    assert.equal(c.profile.jobs[2].key, "initech");
    assert.equal(c.profile.jobs[2].dates, "2014 – 2021");
    assert.throws(() => P.updateJob(c, "initech", { newKey: "em" }), /already exists/);
    assert.throws(() => P.updateJob(c, "nope", { title: "x" }), /no job with key 'nope'/);
  });
  test("bullets", () => {
    P.addBullet(c, "dev", "Wrote the payments API.");
    assert.equal(c.profile.jobs[2].bullets.at(-1), "Wrote the payments API.");
    P.removeBullet(c, "dev", 1);
    assert.ok(!c.profile.jobs[2].bullets.includes("Built REST APIs and integrations in Node.js and Java."));
    assert.throws(() => P.removeBullet(c, "dev", 99), /has 2 bullets/);
  });
  test("remove a job", () => {
    P.removeJob(c, "dev");
    assert.deepEqual(c.profile.jobs.map((j) => j.key), ["current", "em"]);
  });
  test("skills, lacks and limits", () => {
    P.setSkill(c, "Mobile", "Flutter");
    P.lack(c, "Elixir");
    P.lack(c, "Elixir");
    P.limit(c, "Vue", "read-only");
    assert.equal(c.skills.Mobile, "Flutter");
    assert.equal(c.not_in_profile.filter((t) => t === "Elixir").length, 1);
    assert.equal(c.limited.Vue, "read-only");
    P.setSkill(c, "Mobile", "");
    P.unlack(c, "Elixir");
    P.limit(c, "Vue", "");
    assert.ok(!("Mobile" in c.skills) && !c.not_in_profile.includes("Elixir") && !("Vue" in c.limited));
  });
});

describe("warnings", () => {
  test("an empty profile warns about everything missing", () => {
    const w = P.warnings(P.newCandidate("Someone"));
    for (const s of ["no jobs", "not_in_profile is empty", "hire_from is empty"]) assert.ok(w.some((x) => x.includes(s)), s);
  });
  test("a contradiction between skills and lacks", () => {
    P.setSkill(c, "IaC", "Terraform");
    assert.ok(P.warnings(c).includes("'Terraform' is both in skills and in not_in_profile"));
  });
  test("a job with nothing to cite", () => {
    P.addJob(c, "Advisor — Y", "2025", { key: "advisor" });
    assert.ok(P.warnings(c).includes("job 'advisor' has no intro or bullets: the agent can't cite anything from it"));
  });
});

describe("merge an import", () => {
  test("replaces the history and keeps what LinkedIn can't know", () => {
    const imported = P.Profile.parse({ name: "Alex Sample", jobs: [{ key: "new", title: "T — C", dates: "2025" }] });
    const m = P.mergeImported(c, imported, { "From LinkedIn": "Node.js", Backend: "ignored" });
    assert.deepEqual(m.profile.jobs.map((j) => j.key), ["new"]);
    assert.equal(m.profile.email, c.profile.email);
    assert.deepEqual(m.not_in_profile, c.not_in_profile);
    assert.deepEqual(m.limited, c.limited);
    assert.deepEqual(m.criteria, c.criteria);
    assert.equal(m.skills.Backend, c.skills.Backend);
    assert.equal(m.skills["From LinkedIn"], "Node.js");
  });
  test("a first import without a file", () => {
    const m = P.mergeImported(null, P.Profile.parse({ name: "A" }), { "From LinkedIn": "X" });
    assert.deepEqual(m.skills, { "From LinkedIn": "X" });
  });
});
