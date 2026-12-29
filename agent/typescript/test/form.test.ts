import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseCandidate } from "../src/profile.ts";
import { applyAnswers, emptyForm, isLink, missing, newJobKey, parseJobText, toCandidate, toForm } from "../web/form.ts";
import { sample } from "./helpers.ts";

describe("profile form", () => {
  test("the sample candidate survives the round trip", () => {
    const c = sample();
    const back = parseCandidate(toCandidate(toForm(c)));
    assert.deepEqual(back.profile, { ...c.profile, jobs: c.profile.jobs.map((j) => ({ ...j, intro: j.intro ?? null })) });
    assert.deepEqual([back.skills, back.not_in_profile, back.limited], [c.skills, c.not_in_profile, c.limited]);
    assert.deepEqual([back.criteria.hire_from, back.criteria.work_model], ["Argentina", "100% remote"]);
  });
  test("job text: a plain first line is the intro, the rest are bullets", () => {
    assert.deepEqual(parseJobText("Ran the team.\n- One\n• Two\n\nThree"), { intro: "Ran the team.", bullets: ["One", "Two", "Three"] });
    assert.deepEqual(parseJobText("- One\nTwo"), { intro: null, bullets: ["One", "Two"] });
    assert.deepEqual(parseJobText(" "), { intro: null, bullets: [] });
  });
  test("loose typing in the list fields", () => {
    const c = toCandidate({ ...emptyForm(), skills: "Node.js, Java\nCloud: AWS\nCloud: Azure\nEmpty:", lacks: "Go, C#\n.NET,, Go",
      limited: "React\nVue: fixes only", languages: "English\nSpanish: native" });
    assert.deepEqual(c.skills, { Skills: "Node.js, Java", Cloud: "AWS, Azure" });
    assert.deepEqual(c.not_in_profile, ["Go", "C#", ".NET"]);
    assert.deepEqual(c.limited, { React: "limited experience", Vue: "fixes only" });
    assert.deepEqual(c.profile.languages, [["English", "—"], ["Spanish", "native"]]);
  });
  test("reads a partial profile file", () => assert.equal(toForm({ profile: { name: "X" } as never }).name, "X"));
  test("new jobs get a free key, and untitled ones are left out", () => {
    const jobs = [{ key: "job-2", title: "Dev", dates: "", text: "" }];
    assert.equal(newJobKey(jobs), "job-3");
    assert.deepEqual(toCandidate({ ...emptyForm(), jobs: [...jobs, { key: "job-3", title: " ", dates: "", text: "x" }] }).profile.jobs.map((j) => j.key), ["job-2"]);
  });
  test("says what is missing, the country first", () => {
    assert.deepEqual(missing(emptyForm()).map((m) => m.field), ["country", "name", "jobs"]);
    assert.deepEqual(missing(toForm(sample())), []);
  });
});

describe("answers to the agent's questions", () => {
  const answer = (topic: string, text: string, where = "", never = false) => ({ topic, text, where, never });
  test("become facts of the profile, where the checks can see them", () => {
    const f = toForm(sample());
    const before = structuredClone(f);
    assert.equal(applyAnswers(f, [answer("Kubernetes", " Ran 12 services\non it ", "dev"), answer("Redis: cache, queues", "a course"), answer("Snowflake", "ignored", "dev", true), answer("Vue", " ")]), 3);
    const c = parseCandidate(toCandidate(f));
    assert.equal(c.profile.jobs.find((j) => j.key === "dev")!.bullets.at(-1), "Kubernetes: Ran 12 services on it");
    assert.equal(c.limited["Redis cache queues"], "a course");
    assert.equal(c.not_in_profile.at(-1), "Snowflake");
    assert.equal(f.jobs[0].text, before.jobs[0].text);
  });
  test("sending them twice doesn't repeat them, and an unknown job doesn't lose one", () => {
    const f = { ...emptyForm(), jobs: [{ key: "a", title: "Dev", dates: "", text: "" }], lacks: "snowflake" };
    const all = [answer("K8s", "Two years", "a"), answer("Snowflake", "", "a", true), answer("Redis", "At home", "gone")];
    applyAnswers(f, all);
    applyAnswers(f, all);
    assert.deepEqual([f.jobs[0].text, f.lacks, f.limited], ["- K8s: Two years", "snowflake", "Redis: At home"]);
  });
  test("nothing answered changes nothing", () => assert.equal(applyAnswers(emptyForm(), [answer("K8s", "")]), 0));
});

test("isLink: a link and nothing else", () => {
  for (const t of ["https://jobs.example/1?a=b", " http://x.example \n"]) assert.equal(isLink(t), true);
  for (const t of ["", "https://", "See https://x.example", "https://x.example and more", "ftp://x.example"]) assert.equal(isLink(t), false);
});
