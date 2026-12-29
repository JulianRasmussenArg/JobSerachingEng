import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { analyze, screen } from "../src/agent.ts";
import { experienceNote, monthsCovered, parseSpan } from "../src/experience.ts";
import { fakeClient, GOOD, sample } from "./helpers.ts";

const NOW = new Date("2026-12-29T12:00:00Z");
const months = (dates: string) => { const s = parseSpan(dates, NOW); return s && s.to - s.from; };

describe("parseSpan", () => {
  test("the ways people and LinkedIn write dates", () => {
    for (const [dates, expected] of [
      ["2021 – 2024", 36], ["2015-2021", 72], ["Jan 2021 – Mar 2021", 3], ["January 2021 to December 2021", 12],
      ["Sept. 2020 — Present", 76], ["marzo de 2021 – actualidad", 70], ["ene 2021 - dic 2021", 12], ["03/2021 - 05/2023", 27],
      ["2021-03 – 2023-05", 27], ["2024 – Present", 36], ["Jan 2026 - Jan 2030", 12],
    ] as const) assert.equal(months(dates), expected, dates);
  });
  test("unclear dates are never guessed", () => {
    for (const dates of ["", "2021", "Present", "2019, 2021 and 2023", "2024 – 2021", "13/2021 - 05/2023", "2015-21", "three years", "2030 – Present"])
      assert.equal(parseSpan(dates, NOW), null, dates);
  });
});

test("overlapping jobs count once and breaks don't count", () => {
  assert.equal(monthsCovered([{ from: 24, to: 36 }, { from: 0, to: 12 }, { from: 6, to: 18 }, { from: 7, to: 8 }]), 30);
  assert.equal(monthsCovered([]), 0);
});

describe("experienceNote", () => {
  test("the sample candidate has worked since 2015", () => {
    const note = experienceNote(sample(), NOW);
    assert.ok(note.includes("as of 2026-12"));
    assert.ok(note.includes("- In all jobs: about 12 years\n- [current]: about 3 years\n- [em]: about 3 years\n- [dev]: about 6 years\n"), note);
    assert.ok(!note.includes("Not counted"));
  });
  test("says which jobs it couldn't count, and is empty without any", () => {
    const c = sample();
    c.profile.jobs[0].dates = "recently";
    assert.match(experienceNote(c, NOW), /In all jobs: about 9 years[\s\S]*aren't clear: \[current\]/);
    c.profile.jobs.forEach((j) => (j.dates = ""));
    assert.equal(experienceNote(c, NOW), "");
  });
  test("a short time isn't rounded up", () => {
    const c = sample();
    c.profile.jobs = [{ ...c.profile.jobs[0], dates: "Feb 2026 – Present" }];
    assert.match(experienceNote(c, NOW), /In all jobs: less than 1 year/);
  });
});

test("both the analysis and the comparison get the figures", async () => {
  const { draft: _, ...judged } = GOOD;
  const a = fakeClient(GOOD), b = fakeClient(judged);
  await analyze("post", { client: a, candidate: sample() });
  await screen("post", { client: b, candidate: sample() });
  for (const { calls } of [a, b]) assert.match(calls[0].system, /In all jobs: about \d+ years/);
});
