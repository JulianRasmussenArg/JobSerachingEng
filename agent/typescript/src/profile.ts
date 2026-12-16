/**
 * Create, validate and edit the candidate file (agent/shared/candidate.json by default,
 * or the file in JOBAGENT_PROFILE). Same format and rules as agent/python/jobagent/profile.py;
 * the format is described by agent/shared/candidate.schema.json.
 *
 * Every function is pure data in, data out (except load/save), so a web API can reuse them.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { DEFAULT_PROFILE } from "./paths.ts";

export const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,30}$/;

export const Job = z.object({
  key: z.string().regex(KEY_PATTERN, "job key must be lowercase letters, digits or '-', up to 31 chars"),
  title: z.string(),
  dates: z.string(),
  intro: z.string().nullish(),
  bullets: z.array(z.string()).default([]),
});
export type Job = z.infer<typeof Job>;

export const Profile = z
  .object({
    name: z.string(),
    location: z.string().default(""),
    email: z.string().default(""),
    phone: z.string().default(""),
    linkedin: z.string().default(""),
    jobs: z.array(Job).default([]),
    education: z.array(z.string()).default([]),
    certifications: z.array(z.string()).default([]),
    languages: z.array(z.tuple([z.string(), z.string()])).default([]),
  })
  .superRefine((p, ctx) => {
    const keys = p.jobs.map((j) => j.key);
    const dup = [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))].sort();
    if (dup.length) ctx.addIssue({ code: "custom", message: `duplicate job keys: ${dup.join(", ")}` });
  });
export type Profile = z.infer<typeof Profile>;

export const Criteria = z.object({
  work_model: z.string().default("100% remote"),
  hire_from: z.string().default(""),
  target_roles: z.array(z.string()).default([]),
  salary_rule: z.string().default("Record the salary when published; never discard a post for salary alone."),
});
export type Criteria = z.infer<typeof Criteria>;

export const CandidateFile = z.object({
  _comment: z.string().optional(),
  profile: Profile,
  skills: z.record(z.string(), z.string()).default({}),
  not_in_profile: z.array(z.string()).default([]),
  limited: z.record(z.string(), z.string()).default({}),
  criteria: Criteria.default(Criteria.parse({})),
});
export type CandidateFile = z.infer<typeof CandidateFile>;

/** Raised for edits that refer to something that isn't there or would break a rule. */
export class ProfileError extends Error {}

// ---------- load / save ----------

export function parseCandidate(data: unknown): CandidateFile {
  const r = CandidateFile.safeParse(data);
  if (!r.success) throw new ProfileError(r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; "));
  return r.data;
}

export function load(path = DEFAULT_PROFILE): CandidateFile {
  return parseCandidate(JSON.parse(readFileSync(path, "utf8")));
}

/** Same layout as the Python version: 2-space JSON, no null fields, trailing newline, atomic write. */
export function save(c: CandidateFile, path = DEFAULT_PROFILE): void {
  const data = parseCandidate(c); // never write an invalid file
  const clean = JSON.parse(JSON.stringify(data, (_k, v) => (v === null ? undefined : v)));
  if (!clean._comment) delete clean._comment;
  const ordered = { ...(clean._comment ? { _comment: clean._comment } : {}), profile: orderProfile(clean.profile),
    skills: clean.skills, not_in_profile: clean.not_in_profile, limited: clean.limited, criteria: clean.criteria };
  writeFileSync(path + ".tmp", JSON.stringify(ordered, null, 2) + "\n", "utf8");
  renameSync(path + ".tmp", path);
}

function orderProfile(p: Profile) {
  return {
    name: p.name, location: p.location, email: p.email, phone: p.phone, linkedin: p.linkedin,
    jobs: p.jobs.map((j) => ({ key: j.key, title: j.title, dates: j.dates, ...(j.intro ? { intro: j.intro } : {}), bullets: j.bullets })),
    education: p.education, certifications: p.certifications, languages: p.languages,
  };
}

export function newCandidate(name: string): CandidateFile {
  return parseCandidate({ profile: { name } });
}

const wordRx = (t: string) => new RegExp(`(?<![\\w.#])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w#+])`);

/** Things that are valid but will make the agent worse. Shown after every change. */
export function warnings(c: CandidateFile): string[] {
  const w: string[] = [];
  if (!c.profile.jobs.length) w.push("no jobs yet: the agent has no experience to cite");
  for (const j of c.profile.jobs)
    if (!j.bullets.length && !j.intro) w.push(`job '${j.key}' has no intro or bullets: the agent can't cite anything from it`);
  if (!Object.keys(c.skills).length) w.push(`no skills: add them with 'profile skill CATEGORY "A, B, C"'`);
  if (!c.not_in_profile.length) w.push("not_in_profile is empty: list the technologies you lack so the agent never claims them");
  if (!c.criteria.hire_from) w.push("criteria.hire_from is empty: the remote filter needs your country");
  for (const t of c.not_in_profile)
    if (Object.values(c.skills).some((v) => wordRx(t).test(v))) w.push(`'${t}' is both in skills and in not_in_profile`);
  return w;
}

// ---------- edits ----------

export function slug(text: string, taken: Iterable<string> = []): string {
  const t = new Set(taken);
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "") || "job";
  let key = base;
  for (let n = 2; t.has(key); n++) key = `${base}-${n}`;
  return key;
}

function findJob(c: CandidateFile, key: string): Job {
  const j = c.profile.jobs.find((x) => x.key === key);
  if (!j) throw new ProfileError(`no job with key '${key}' (have: ${c.profile.jobs.map((x) => x.key).join(", ") || "none"})`);
  return j;
}

const PROFILE_FIELDS = ["name", "location", "email", "phone", "linkedin"] as const;
const CRITERIA_FIELDS = ["work_model", "hire_from", "salary_rule"] as const;

export function setField(c: CandidateFile, field: string, value: string): CandidateFile {
  if ((PROFILE_FIELDS as readonly string[]).includes(field)) (c.profile as Record<string, unknown>)[field] = value;
  else if ((CRITERIA_FIELDS as readonly string[]).includes(field)) (c.criteria as Record<string, unknown>)[field] = value;
  else if (field === "target_roles") c.criteria.target_roles = value.split(",").map((r) => r.trim()).filter(Boolean);
  else throw new ProfileError(`unknown field '${field}' (use one of: ${[...PROFILE_FIELDS, ...CRITERIA_FIELDS].join(", ")}, target_roles)`);
  return c;
}

export function checkKey(key: string): void {
  if (!KEY_PATTERN.test(key)) throw new ProfileError("job key must be lowercase letters, digits or '-', up to 31 chars");
}

export function addJob(c: CandidateFile, title: string, dates: string,
  opts: { key?: string; intro?: string; last?: boolean } = {}): string {
  const taken = c.profile.jobs.map((j) => j.key);
  const key = opts.key ?? slug(title, taken);
  checkKey(key);
  if (taken.includes(key)) throw new ProfileError(`job key '${key}' already exists`);
  const job: Job = { key, title, dates, intro: opts.intro ?? null, bullets: [] };
  if (opts.last) c.profile.jobs.push(job);
  else c.profile.jobs.unshift(job);
  return key;
}

export function updateJob(c: CandidateFile, jobKey: string,
  changes: { title?: string; dates?: string; intro?: string; newKey?: string }): CandidateFile {
  const j = findJob(c, jobKey);
  if (changes.newKey !== undefined && changes.newKey !== jobKey) {
    checkKey(changes.newKey);
    if (c.profile.jobs.some((x) => x.key === changes.newKey)) throw new ProfileError(`job key '${changes.newKey}' already exists`);
    j.key = changes.newKey;
  }
  if (changes.title !== undefined) j.title = changes.title;
  if (changes.dates !== undefined) j.dates = changes.dates;
  if (changes.intro !== undefined) j.intro = changes.intro || null;
  return c;
}

export function removeJob(c: CandidateFile, key: string): CandidateFile {
  const j = findJob(c, key);
  c.profile.jobs = c.profile.jobs.filter((x) => x !== j);
  return c;
}

export function addBullet(c: CandidateFile, key: string, text: string): CandidateFile {
  findJob(c, key).bullets.push(text);
  return c;
}

/** number is 1-based, as printed by 'profile show'. */
export function removeBullet(c: CandidateFile, key: string, number: number): CandidateFile {
  const j = findJob(c, key);
  if (!(number >= 1 && number <= j.bullets.length)) throw new ProfileError(`job '${key}' has ${j.bullets.length} bullets`);
  j.bullets.splice(number - 1, 1);
  return c;
}

export function setSkill(c: CandidateFile, category: string, value: string): CandidateFile {
  if (value) c.skills[category] = value;
  else delete c.skills[category];
  return c;
}

export function lack(c: CandidateFile, tech: string): CandidateFile {
  if (!c.not_in_profile.includes(tech)) c.not_in_profile.push(tech);
  return c;
}

export function unlack(c: CandidateFile, tech: string): CandidateFile {
  c.not_in_profile = c.not_in_profile.filter((t) => t !== tech);
  return c;
}

export function limit(c: CandidateFile, tech: string, note: string): CandidateFile {
  if (note) c.limited[tech] = note;
  else delete c.limited[tech];
  return c;
}

/**
 * Replaces the CV part with an import and keeps what LinkedIn can't know: not_in_profile,
 * limited and criteria stay; contact details fall back to the current file; imported skill
 * categories never overwrite one you wrote.
 */
export function mergeImported(current: CandidateFile | null, imported: Profile, importedSkills: Record<string, string>): CandidateFile {
  if (!current) return parseCandidate({ profile: imported, skills: importedSkills });
  const p = structuredClone(imported);
  for (const f of ["email", "phone", "linkedin", "location"] as const) if (!p[f]) p[f] = current.profile[f];
  const skills = { ...current.skills };
  for (const [k, v] of Object.entries(importedSkills)) if (!(k in skills)) skills[k] = v;
  return { ...structuredClone(current), profile: p, skills };
}
