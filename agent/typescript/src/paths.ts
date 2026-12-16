import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** agent/shared: the language-neutral files every implementation reads. */
export const SHARED = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "shared");
export const DEFAULT_PROFILE = process.env.JOBAGENT_PROFILE || join(SHARED, "candidate.json");
