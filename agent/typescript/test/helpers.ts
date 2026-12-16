import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../src/profile.ts";
import { FitAnalysis } from "../src/schema.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Fixtures are shared with the Python tests, so both languages pass the same cases. */
export const PY_FIXTURES = resolve(HERE, "..", "..", "python", "tests", "fixtures");
export const SHARED = resolve(HERE, "..", "..", "shared");
export const EXAMPLES = join(SHARED, "examples");
export const LINKEDIN_EXPORT = join(PY_FIXTURES, "linkedin_export");

export const GOOD = JSON.parse(readFileSync(join(PY_FIXTURES, "good_analysis.json"), "utf8"));

/** The shared fictional candidate (never the one in JOBAGENT_PROFILE). */
export const sample = () => load(join(SHARED, "candidate.json"));

export function good(changes: Record<string, unknown> = {}): any {
  return { ...structuredClone(GOOD), ...changes };
}

export const parse = (d: unknown) => FitAnalysis.parse(d);

export function example(name: string) {
  return readFileSync(join(EXAMPLES, name), "utf8");
}

/** Stands in for the Anthropic client: records the request, returns a canned response. */
export function fakeClient(parsed: unknown, stop_reason = "end_turn") {
  const calls: any[] = [];
  return {
    calls,
    beta: { messages: { parse: async (params: any) => {
      calls.push(params);
      return { parsed_output: parsed, stop_reason, stop_details: null, model: "claude-opus-5-5",
        usage: { input_tokens: 1200, output_tokens: 900 } };
    } } },
  };
}
