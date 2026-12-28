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

/**
 * Added to the system prompt when the person saw what rules a job out and asked for the drafts
 * anyway. Only this version has it, so it isn't in the shared template.
 */
export const DRAFT_ANYWAY = `
The candidate has seen that a hard filter may rule this job out and wants the CV and cover letter anyway. For this request only:
- Judge the fit and list hard_filters_failed exactly as above. Asking for drafts doesn't change the verdict.
- Always write the draft, even when fit is "no". Every rule for claims still applies.
- The gaps paragraph of the letter also names, plainly, whatever rules the job out: a missing must-have technology, the work model or the location. Always give its index in gaps_paragraph. Mention technologies the candidate lacks only there.
`;

export function userMessage(post: string): string {
  return `Analyze this job post and draft the application.\n\n<job_post>\n${post}\n</job_post>`;
}
