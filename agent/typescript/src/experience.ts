/**
 * Works out how long the candidate has worked, from the dates of their jobs. Models are
 * unreliable at adding up date ranges: one post's "10+ years" came back as missing for a
 * candidate who had worked since 2015. So the sum is done here and given to the model as a fact.
 */
import type { CandidateFile } from "./profile.ts";

/** A span in months since year 0; `to` is the first month after it. */
interface Span { from: number; to: number }

const MONTHS: Record<string, number> = {
  jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dec: 11, dic: 11,
};
const DATE = new RegExp(`(?:\\b(${Object.keys(MONTHS).join("|")})[a-z]*\\.?,?\\s+(?:de\\s+)?|\\b(\\d{1,2})[/.])?\\b((?:19|20)\\d{2})(?:-(\\d{2}))?(?!\\d)`, "gi");
const ONGOING = /\b(present|presente|current|currently|now|today|ongoing|actual|actualidad|actualmente|hoy)\b/i;

/**
 * "2021 – 2024", "Jan 2021 – Present", "03/2021 - 05/2023", "marzo de 2021 – actualidad".
 * Null when there aren't two clear ends, so a guess never counts as experience.
 * A year alone stands for its January at both ends, so consecutive jobs don't overlap or leave a gap.
 */
export function parseSpan(dates: string, now: Date): Span | null {
  const today = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  const found = [...dates.matchAll(DATE)].map(([, name, before, year, after]) => {
    const number = before ?? after;
    const month = name ? MONTHS[name.toLowerCase()] : number ? Number(number) - 1 : null;
    return { start: Number(year) * 12 + (month ?? 0), exact: month !== null, valid: month === null || (month >= 0 && month < 12) };
  });
  const ongoing = ONGOING.test(dates);
  if (found.length !== (ongoing ? 1 : 2) || found.some((d) => !d.valid)) return null;
  const from = found[0].start;
  const to = Math.min(today, ongoing ? today : found[1].start + (found[1].exact ? 1 : 0)); // a job that ended in May includes May
  return to > from ? { from, to } : null;
}

/** Months covered by any of the spans. Jobs held at the same time count once, and breaks don't count. */
export function monthsCovered(spans: Span[]): number {
  let total = 0, end = -Infinity;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    total += Math.max(0, s.to - Math.max(s.from, end));
    end = Math.max(end, s.to);
  }
  return total;
}

function duration(months: number): string {
  const years = Math.floor(months / 12);
  return years < 1 ? "less than 1 year" : `about ${years} year${years === 1 ? "" : "s"}`;
}

/** Added to the system prompt. Empty when no job has dates that can be read. */
export function experienceNote(c: CandidateFile, now = new Date()): string {
  const jobs = c.profile.jobs.map((j) => ({ key: j.key, span: parseSpan(j.dates, now) }));
  const known = jobs.filter((j): j is { key: string; span: Span } => j.span !== null);
  if (!known.length) return "";
  const unknown = jobs.filter((j) => !j.span).map((j) => `[${j.key}]`);
  return `
Time worked, computed from the dates of the jobs as of ${now.toISOString().slice(0, 7)}. Breaks are left out and overlapping jobs count once:
- In all jobs: ${duration(monthsCovered(known.map((j) => j.span)))}
${known.map((j) => `- [${j.key}]: ${duration(j.span.to - j.span.from)}`).join("\n")}
${unknown.length ? `- Not counted, because the dates aren't clear: ${unknown.join(", ")}. The real total may be higher.\n` : ""}Use these figures when a post asks for years of experience, instead of adding up dates. For years in one kind of work or technology, count only the jobs that show it. The figures are for judging the fit: don't write them in the CV or the letter.
`;
}
