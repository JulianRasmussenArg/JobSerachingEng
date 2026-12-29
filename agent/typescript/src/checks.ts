/**
 * Deterministic guardrails run on every answer, after the model and before a human.
 * Port of agent/python/jobagent/checks.py: same rules, same messages.
 */
import { profileText, roleKeys, roleText } from "./candidate.ts";
import type { CandidateFile } from "./profile.ts";
import type { FitAnalysis, Question, Screening } from "./schema.ts";

const NUM = /\d[\d,.]*\+?/g;

function numbers(text: string): Set<string> {
  return new Set((text.match(NUM) ?? []).map((n) => n.replace(/[.,+]+$/, "")));
}

function minus(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((x) => !b.has(x)).sort();
}

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-sensitive whole-word match, so "Go" matches the language but not "go" or "Google". */
function termRx(t: string): RegExp {
  return new RegExp(`(?<![\\w.#])${escape(t)}(?![\\w#+])`);
}

/**
 * A letter's opening names the job, and a title such as "Backend Engineer (Go)" names a
 * technology without claiming it. Takes the title out where the wording refers to the opening
 * ("the ... role", "applying for ...", "puesto de ..."), so "I am a Go developer" still counts.
 */
function withoutJobTitle(paragraph: string, titles: string[]): string {
  let text = paragraph;
  for (const t of titles.map((x) => x.trim()).filter(Boolean))
    text = text.replace(new RegExp(`(\\b(?:the|your|for|puesto de|posición de|rol de|vacante de|búsqueda de)\\s+["“]?)${escape(t)}(?![\\w#+])`, "gi"), "$1");
  return text;
}

export interface CheckOptions {
  /** The person saw that a hard filter failed and asked for the drafts anyway. Every other rule still holds. */
  draftAnyway?: boolean;
}

/** The verdict has to agree with the hard filters. */
function verdictIssues(a: Screening): string[] {
  const issues: string[] = [];
  if (a.fit === "no" && !a.hard_filters_failed.length) issues.push("fit is 'no' but no hard filter is listed");
  if (a.hard_filters_failed.length && a.fit !== "no") issues.push(`a hard filter failed but fit is '${a.fit}'`);
  return issues;
}

/** Every match has to cite a role that exists. */
function sourceIssues(a: Screening, keys: Set<string>): string[] {
  return a.matches.filter((m) => !keys.has(m.source) && m.source !== "skills")
    .map((m) => `match '${m.requirement}' cites unknown source '${m.source}'`);
}

/** The rules that need no draft, for posts that are only compared. */
export function checkScreening(a: Screening, c: CandidateFile): string[] {
  return [...verdictIssues(a), ...sourceIssues(a, new Set(roleKeys(c)))];
}

const MAX_QUESTIONS = 3;

/** Drops questions the candidate has already answered with "never used", repeats, and any beyond the limit. */
export function usefulQuestions(questions: Question[], c: CandidateFile): Question[] {
  const known = c.not_in_profile.map((t) => new RegExp(termRx(t.trim()).source, "i"));
  const seen = new Set<string>();
  return questions.filter((q) => {
    const topic = q.topic.trim().toLowerCase();
    if (!topic || !q.question.trim() || seen.has(topic) || known.some((rx) => rx.test(topic))) return false;
    seen.add(topic);
    return true;
  }).slice(0, MAX_QUESTIONS);
}

export function check(a: FitAnalysis, c: CandidateFile, { draftAnyway = false }: CheckOptions = {}): string[] {
  const issues = verdictIssues(a);
  const keys = new Set(roleKeys(c));
  const terms = c.not_in_profile.map((t) => [t, termRx(t)] as const);
  const claims = (text: string) => terms.filter(([, rx]) => rx.test(text)).map(([t]) => t);

  if (a.fit === "no" && a.draft !== null && !draftAnyway) issues.push("drafted an application for a post that failed a hard filter");
  if (a.fit !== "no" && a.draft === null) issues.push("no draft for a post that passed the filters");
  if (a.fit === "no" && a.draft === null && draftAnyway) issues.push("no draft, although it was asked for");

  issues.push(...sourceIssues(a, keys));

  const d = a.draft;
  if (!d) return issues;

  const allNumbers = numbers(profileText(c));
  for (const rb of d.bullets) {
    if (!keys.has(rb.role)) {
      issues.push(`bullets for unknown role '${rb.role}'`);
      continue;
    }
    const own = numbers(roleText(c, rb.role));
    for (const b of rb.bullets) {
      const extra = minus(numbers(b), own);
      if (extra.length) issues.push(`bullet under '${rb.role}' has numbers not in that role: ${extra.join(", ")}`);
    }
  }

  const cvText = [d.headline, ...d.summary, ...[...d.competencies, ...d.skills].map((i) => `${i.name} ${i.detail}`),
    ...d.bullets.flatMap((rb) => rb.bullets)].join(" ");
  for (const t of claims(cvText)) issues.push(`CV claims '${t}', which is not in the profile`);
  const extra = minus(numbers([d.headline, ...d.summary].join(" ")), allNumbers);
  if (extra.length) issues.push(`summary has numbers not in the profile: ${extra.join(", ")}`);

  const L = d.letter;
  if (a.gaps.length && !(L.gaps_paragraph >= 0 && L.gaps_paragraph < L.paragraphs.length))
    issues.push("there are gaps but the cover letter has no paragraph naming them");
  else if (!a.gaps.length && a.hard_filters_failed.length && !(L.gaps_paragraph >= 0 && L.gaps_paragraph < L.paragraphs.length))
    issues.push("a hard filter failed but the cover letter has no paragraph naming it");
  L.paragraphs.forEach((p, i) => {
    if (i !== L.gaps_paragraph)
      for (const t of claims(i === 0 ? withoutJobTitle(p, [L.role, a.role]) : p)) issues.push(`cover letter paragraph ${i + 1} mentions '${t}' outside the gaps paragraph`);
  });
  return issues;
}
