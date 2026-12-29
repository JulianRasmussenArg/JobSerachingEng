/**
 * What a candidate sent by a stranger must have before the server works with it. The HTTP API
 * and the MCP server share these rules.
 */
import { profileText } from "./candidate.ts";
import { parseCandidate, ProfileError, type CandidateFile } from "./profile.ts";

/** Each technology becomes a check run over the whole draft, so a visitor's list needs a cap. */
export const MAX_NOT_IN_PROFILE = 200;

/** The candidate is longer than the server accepts. */
export class TooLong extends ProfileError {}

/** Validates a visitor's candidate. Throws ProfileError with a message that is safe to show them. */
export function visitorCandidate(data: unknown, maxChars: number): CandidateFile {
  let c: CandidateFile;
  try {
    c = parseCandidate(data);
  } catch (e) {
    if (e instanceof ProfileError) throw new ProfileError(`'candidate' is not valid: ${e.message.slice(0, 500)}`);
    throw e;
  }
  if (!c.profile.jobs.length) throw new ProfileError("'candidate' needs at least one job");
  if (!c.criteria.hire_from.trim()) throw new ProfileError("'candidate' needs criteria.hire_from, the country to be hired from");
  if (c.not_in_profile.length > MAX_NOT_IN_PROFILE) throw new ProfileError(`not_in_profile has too many entries (max ${MAX_NOT_IN_PROFILE})`);
  if (profileText(c).length + JSON.stringify(c.criteria).length > maxChars) throw new TooLong(`'candidate' is too long (max ${maxChars} characters)`);
  return c;
}
