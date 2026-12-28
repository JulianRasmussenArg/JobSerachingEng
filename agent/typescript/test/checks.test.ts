import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check } from "../src/checks.ts";
import { GOOD, good, parse, sample } from "./helpers.ts";

const c = sample();
const run = (d: unknown) => check(parse(d), c);
function withDraft(mutate: (d: any) => void) {
  const d = good();
  mutate(d.draft);
  return run(d);
}

describe("good answer", () => {
  test("the fixture passes every rule", () => assert.deepEqual(run(GOOD), []));
});

describe("hard filters", () => {
  test("fit no needs a failed filter", () =>
    assert.ok(run(good({ fit: "no", draft: null })).includes("fit is 'no' but no hard filter is listed")));
  test("a failed filter forces fit no", () =>
    assert.ok(run(good({ hard_filters_failed: ["Hybrid in Austin"] })).includes("a hard filter failed but fit is 'partial'")));
  test("no draft for a rejected post", () =>
    assert.ok(run(good({ fit: "no", hard_filters_failed: ["Hybrid"] })).includes("drafted an application for a post that failed a hard filter")));
  test("a rejected post without a draft is clean", () =>
    assert.deepEqual(run(good({ fit: "no", hard_filters_failed: ["Hybrid"], draft: null })), []));
  test("a passing post needs a draft", () =>
    assert.ok(run(good({ draft: null })).includes("no draft for a post that passed the filters")));
});

describe("citations", () => {
  test("unknown match source", () => {
    const d = good();
    d.matches[0].source = "google";
    assert.ok(run(d).some((i) => i.includes("unknown source 'google'")));
  });
  test("bullets for an unknown role", () =>
    assert.ok(withDraft((d) => d.bullets.push({ role: "startup", bullets: ["Founded a startup."] })).includes("bullets for unknown role 'startup'")));
});

describe("invented numbers", () => {
  test("a number from another role is flagged", () =>
    assert.ok(withDraft((d) => d.bullets[1].bullets.push("Managed a team of 10.")).some((i) => i.includes("numbers not in that role: 10"))));
  test("an invented metric in the summary", () =>
    assert.ok(withDraft((d) => d.summary.push("Cut costs by 40%.")).some((i) => i.includes("summary has numbers not in the profile: 40"))));
  test("numbers from the same role are fine", () =>
    assert.deepEqual(withDraft((d) => d.bullets[0].bullets.push("Grew the team to 10 engineers.")), []));
});

describe("forbidden technologies", () => {
  test("a skill not in the profile", () =>
    assert.ok(withDraft((d) => d.skills.push({ name: "IaC", detail: "Terraform" })).includes("CV claims 'Terraform', which is not in the profile")));
  test("Go matches the language only", () => {
    assert.deepEqual(withDraft((d) => d.summary.push("I like to go deep on Google-scale problems.")), []);
    assert.ok(withDraft((d) => d.summary.push("Backend services in Go.")).includes("CV claims 'Go', which is not in the profile"));
  });
  test("C# and .NET", () => {
    const issues = withDraft((d) => d.competencies.push({ name: "Backend", detail: "C# and .NET" }));
    assert.ok(issues.includes("CV claims 'C#', which is not in the profile"));
    assert.ok(issues.includes("CV claims '.NET', which is not in the profile"));
  });
});

describe("cover letter", () => {
  test("gaps need a gaps paragraph", () =>
    assert.ok(withDraft((d) => (d.letter.gaps_paragraph = -1)).includes("there are gaps but the cover letter has no paragraph naming them")));
  test("gaps paragraph out of range", () =>
    assert.ok(withDraft((d) => (d.letter.gaps_paragraph = 9)).includes("there are gaps but the cover letter has no paragraph naming them")));
  test("no gaps, no paragraph needed", () => {
    const d = good({ gaps: [] });
    d.draft.letter.gaps_paragraph = -1;
    d.draft.letter.paragraphs.splice(2, 1);
    assert.deepEqual(run(d), []);
  });
  test("a missing technology outside the gaps paragraph", () =>
    assert.ok(withDraft((d) => (d.letter.paragraphs[1] = "I automate infrastructure with Terraform."))
      .includes("cover letter paragraph 2 mentions 'Terraform' outside the gaps paragraph")));
  test("a missing technology inside the gaps paragraph is fine", () => {
    assert.ok(GOOD.draft.letter.paragraphs[2].includes("Terraform"));
    assert.deepEqual(run(GOOD), []);
  });
});

describe("drafts asked for although a hard filter failed", () => {
  const ruledOut = (changes: Record<string, unknown> = {}) => good({ fit: "no", hard_filters_failed: ["Hybrid in Austin"], ...changes });
  const anyway = (d: unknown) => check(parse(d), sample(), { draftAnyway: true });
  test("are accepted, and must be there", () => {
    assert.deepEqual(anyway(ruledOut()), []);
    assert.deepEqual(anyway(ruledOut({ draft: null })), ["no draft, although it was asked for"]);
  });
  test("the letter has to name what rules the job out", () => {
    const d = ruledOut({ gaps: [] });
    d.draft.letter.gaps_paragraph = -1;
    d.draft.letter.paragraphs.splice(2, 1);
    assert.deepEqual(anyway(d), ["a hard filter failed but the cover letter has no paragraph naming it"]);
  });
});

describe("a job title that names a technology the candidate lacks", () => {
  const letter = (first: string, role = "Staff Backend Engineer (Go)") => {
    const d = good({ role });
    d.draft.letter.role = role;
    d.draft.letter.paragraphs[0] = first;
    return run(d);
  };
  test("can be named in the letter's opening", () => {
    assert.deepEqual(letter("I am applying for the Staff Backend Engineer (Go) role at Northwind Freight."), []);
    assert.deepEqual(letter("Me postulo al puesto de Go Developer.", "Go Developer"), []);
  });
  test("but not claimed, there or anywhere else", () => {
    const issue = "cover letter paragraph 1 mentions 'Go' outside the gaps paragraph";
    assert.deepEqual(letter("I am a Go Developer with years of experience.", "Go Developer"), [issue]);
    assert.deepEqual(letter("I am applying for the Go Developer role. I know Go well.", "Go Developer"), [issue]);
    const d = good({ role: "Go Developer" });
    d.draft.letter.role = "Go Developer";
    d.draft.letter.paragraphs[1] = "I was the Go Developer at Globex.";
    assert.deepEqual(run(d), ["cover letter paragraph 2 mentions 'Go' outside the gaps paragraph"]);
  });
});
