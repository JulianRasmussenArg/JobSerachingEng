/** The candidate as the agent sees it: the profile text for the prompt and lookups for the checks. */
import type { CandidateFile } from "./profile.ts";

export function roleKeys(c: CandidateFile): string[] {
  return c.profile.jobs.map((j) => j.key);
}

/** The candidate profile as plain text for the prompt. Contact details are left out.
 *  Must produce the same text as profile_text() in agent/python/jobagent/candidate.py. */
export function profileText(c: CandidateFile): string {
  const p = c.profile;
  const lines = [`Name: ${p.name}`, "Work history (role key in brackets):"];
  for (const j of p.jobs) {
    lines.push(`[${j.key}] ${j.title} (${j.dates})`);
    if (j.intro) lines.push(`  - ${j.intro}`);
    for (const b of j.bullets) lines.push(`  - ${b}`);
  }
  lines.push("Education: " + p.education.join("; "));
  lines.push("Certifications: " + p.certifications.join("; "));
  lines.push("Languages: " + p.languages.map(([l, lvl]) => `${l} (${lvl})`).join("; "));
  lines.push("Skills: " + Object.entries(c.skills).map(([k, v]) => `${k}: ${v}`).join("; "));
  lines.push("Not in profile (always a gap, never claim): " + c.not_in_profile.join(", "));
  lines.push("Limited: " + Object.entries(c.limited).map(([k, v]) => `${k} (${v})`).join("; "));
  return lines.join("\n");
}

export function roleText(c: CandidateFile, key: string): string {
  const j = c.profile.jobs.find((x) => x.key === key);
  if (!j) throw new Error(`no role '${key}'`);
  return [j.title, j.intro ?? "", ...j.bullets].join(" ");
}
