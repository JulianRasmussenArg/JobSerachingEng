/** Fills agent/shared/system_prompt.md, the same template every implementation uses. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { profileText, roleKeys } from "./candidate.ts";
import { SHARED } from "./paths.ts";
import type { CandidateFile } from "./profile.ts";

export const TEMPLATE = readFileSync(join(SHARED, "system_prompt.md"), "utf8");

export function systemPrompt(c: CandidateFile): string {
  const values: Record<string, string> = {
    profile: profileText(c),
    role_keys: roleKeys(c).join(", "),
    work_model: c.criteria.work_model,
    hire_from: c.criteria.hire_from,
    salary_rule: c.criteria.salary_rule,
  };
  return TEMPLATE.replace(/\{\{(\w+)\}\}/g, (m, k: string) => values[k] ?? m);
}

export function userMessage(post: string): string {
  return `Analyze this job post and draft the application.\n\n<job_post>\n${post}\n</job_post>`;
}
