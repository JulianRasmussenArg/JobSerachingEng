import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseCandidate } from "../src/profile.ts";
import { emptyForm, missing, newJobKey, parseJobText, toCandidate, toForm } from "../web/form.ts";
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
