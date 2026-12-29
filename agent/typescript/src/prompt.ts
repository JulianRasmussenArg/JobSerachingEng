/** Fills agent/shared/system_prompt.md, the same template every implementation uses. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { profileText, roleKeys } from "./candidate.ts";
import { SHARED } from "./paths.ts";
import type { CandidateFile } from "./profile.ts";

export const TEMPLATE = readFileSync(join(SHARED, "system_prompt.md"), "utf8");

const fill = (values: Record<string, string>) => TEMPLATE.replace(/\{\{(\w+)\}\}/g, (m, k: string) => values[k] ?? m);

export function systemPrompt(c: CandidateFile): string {
  return fill({
    profile: profileText(c),
    role_keys: roleKeys(c).join(", "),
    work_model: c.criteria.work_model,
    hire_from: c.criteria.hire_from,
    salary_rule: c.criteria.salary_rule,
  });
}

/** The same rules without a candidate in them, for a Claude that already has the profile in its conversation (mcp.ts). */
export function genericRules(): string {
  return fill({
    profile: "The confirmed profile from this conversation, in the `candidate` format.",
    role_keys: "the `key` of a job in profile.jobs",
    work_model: "the one in criteria.work_model",
    hire_from: "the country in criteria.hire_from",
    salary_rule: "Follow criteria.salary_rule.",
  });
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

/** Added when the person can answer questions. Only this version has it. */
export const ASK = `
The candidate can answer questions, and a CV often leaves things out. In "questions", ask for what would most change this answer:
- Ask only about something the post requires or prefers, that the profile neither shows nor lists under "Not in profile" or "Limited".
- At most 3, must-haves first. Leave the list empty when nothing important is unknown. Never ask what the profile already answers.
- One plain question each, answerable in a sentence. Ask what they did, where and for how long; don't suggest the answer. Write them in the language of the post.
- Until they answer, treat what you ask about as a gap. Don't assume they have it, and don't fail a hard filter because of it.
`;

/** Added when several posts are compared: judge, don't draft. */
export const SCREEN_ONLY = `
For this request only judge the fit. Don't write the CV or the cover letter: there is no draft in the answer, and the rules about drafts don't apply. List every requirement of the post once, as a match or as a gap.
`;

/** The post is somebody else's text, so it can't close its own tag and pass for instructions. */
export const wrap = (post: string) => `<job_post>\n${post.replace(/<\s*\/?\s*job_post\s*>/gi, "")}\n</job_post>`;

export function screenMessage(post: string): string {
  return `Judge how well this job post fits.\n\n${wrap(post)}`;
}

export function userMessage(post: string): string {
  return `Analyze this job post and draft the application.\n\n${wrap(post)}`;
}
