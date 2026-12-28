/**
 * The profile form's data, and its conversion to and from the candidate file. No DOM here, so
 * test/form.test.ts runs it in Node. Lists are edited as plain text, one item per line.
 */
import type { CandidateFile } from "../src/profile.ts";

export interface JobForm { key: string; title: string; dates: string; text: string }

export interface ProfileForm {
  name: string; email: string; phone: string; location: string; linkedin: string;
  country: string; workModel: string;
  jobs: JobForm[];
  skills: string; lacks: string; limited: string;
  education: string; certifications: string; languages: string;
}

export const WORK_MODELS = ["100% remote", "remote or hybrid", "remote, hybrid or on-site"];

export function emptyForm(): ProfileForm {
  return { name: "", email: "", phone: "", location: "", linkedin: "", country: "", workModel: WORK_MODELS[0],
    jobs: [], skills: "", lacks: "", limited: "", education: "", certifications: "", languages: "" };
}

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** "Name: detail" lines. A line without a colon gets `fallback` as the part it lacks. */
function pairLines(text: string, fallback: string): [string, string][] {
  return lines(text).map((l) => {
    const i = l.indexOf(":");
    return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim() || fallback] : [l, fallback];
  });
}

/** The intro is a plain first line; bullets start with "- ". */
export function jobText(intro: string | null | undefined, bullets: string[]): string {
  return [...(intro ? [intro] : []), ...bullets.map((b) => `- ${b}`)].join("\n");
}

export function parseJobText(text: string): { intro: string | null; bullets: string[] } {
  const all = lines(text);
  const isBullet = (l: string) => /^[-•*]\s+/.test(l);
  const intro = all.length && !isBullet(all[0]) ? all.shift()! : null;
  return { intro, bullets: all.map((l) => l.replace(/^[-•*]\s+/, "")) };
}

/** Accepts partial data, because it also reads profile files that visitors open. */
export function toForm(c: Partial<CandidateFile>): ProfileForm {
  const p: Partial<CandidateFile["profile"]> = c.profile ?? {};
  const pairs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n");
  return {
    name: p.name ?? "", email: p.email ?? "", phone: p.phone ?? "", location: p.location ?? "", linkedin: p.linkedin ?? "",
    country: c.criteria?.hire_from ?? "", workModel: c.criteria?.work_model || WORK_MODELS[0],
    jobs: (p.jobs ?? []).map((j) => ({ key: j.key, title: j.title, dates: j.dates, text: jobText(j.intro, j.bullets ?? []) })),
    skills: pairs(c.skills), lacks: (c.not_in_profile ?? []).join(", "), limited: pairs(c.limited),
    education: (p.education ?? []).join("\n"), certifications: (p.certifications ?? []).join("\n"),
    languages: (p.languages ?? []).map(([l, level]) => `${l}: ${level}`).join("\n"),
  };
}

export function newJobKey(jobs: JobForm[]): string {
  let n = jobs.length + 1;
  while (jobs.some((j) => j.key === `job-${n}`)) n++;
  return `job-${n}`;
}

export function toCandidate(f: ProfileForm): CandidateFile {
  const skills: Record<string, string> = {};
  for (const l of lines(f.skills)) {
    const i = l.indexOf(":");
    const [k, v] = i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : ["Skills", l];
    if (v) skills[k] = skills[k] ? `${skills[k]}, ${v}` : v;
  }
  return {
    profile: {
      name: f.name.trim(), location: f.location.trim(), email: f.email.trim(), phone: f.phone.trim(), linkedin: f.linkedin.trim(),
      jobs: f.jobs.filter((j) => j.title.trim()).map((j) => ({ key: j.key, title: j.title.trim(), dates: j.dates.trim(), ...parseJobText(j.text) })),
      education: lines(f.education), certifications: lines(f.certifications), languages: pairLines(f.languages, "—"),
    },
    skills,
    not_in_profile: [...new Set(f.lacks.split(/[,\n]/).map((t) => t.trim()).filter(Boolean))],
    limited: Object.fromEntries(pairLines(f.limited, "limited experience")),
    criteria: { work_model: f.workModel, hire_from: f.country.trim(), target_roles: [],
      salary_rule: "Record the salary when published; never discard a post for salary alone." },
  };
}

/** What is still missing before an analysis can run, as {field, message}. */
export function missing(f: ProfileForm): { field: "name" | "country" | "jobs"; message: string }[] {
  const out: { field: "name" | "country" | "jobs"; message: string }[] = [];
  if (!f.country.trim()) out.push({ field: "country", message: "Add the country you work from. It decides whether a company can hire you." });
  if (!f.name.trim()) out.push({ field: "name", message: "Add your name." });
  if (!f.jobs.some((j) => j.title.trim())) out.push({ field: "jobs", message: "Add at least one job, so there is experience to match." });
  return out;
}
