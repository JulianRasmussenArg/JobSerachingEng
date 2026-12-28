/** One call to Claude with structured output, then the code checks. Port of agent.py. */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { check } from "./checks.ts";
import { load, type CandidateFile } from "./profile.ts";
import { DRAFT_ANYWAY, systemPrompt, userMessage } from "./prompt.ts";
import { FitAnalysis } from "./schema.ts";

/** The model that analyzes posts. Haiku by default, to keep a public demo cheap; set JOBAGENT_MODEL to use another. */
export const DEFAULT_MODEL = "claude-haiku-5-5";
export const MODEL = process.env.JOBAGENT_MODEL?.trim() || DEFAULT_MODEL;

/**
 * If a safety classifier declines a request, the API can retry it on another model in the
 * same call. Only these models accept that parameter; on the others (Haiku among them) a
 * decline comes straight back as Refused.
 */
export function fallbackParams(model: string): { betas?: string[]; fallbacks?: "default" } {
  return /^claude-(opus-5|fable-5|sonnet-5-[56])/.test(model)
    ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }
    : {};
}

export type Effort = "low" | "medium" | "high" | "xhigh";

/** Claude declined the request (stop_reason "refusal"). */
export class Refused extends Error {}

/** Claude answered, but the answer is cut off or unusable. Trying again can work. */
export class Incomplete extends Error {}

export interface AnalysisResult {
  analysis: FitAnalysis;
  issues: string[];
  ok: boolean;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** The part of the SDK client the agent uses, so tests can pass a fake. */
export interface ParseClient {
  beta: { messages: { parse: (params: any) => Promise<any> } };
}

export interface AnalyzeOptions {
  client?: ParseClient;
  candidate?: CandidateFile;
  effort?: Effort;
  model?: string;
  /** Write the drafts even if a hard filter fails. The verdict and the other checks stay the same. */
  draftAnyway?: boolean;
}

/** Analyze one job post. Throws Refused if Claude declines; API errors propagate. */
export async function analyze(postText: string, opts: AnalyzeOptions = {}): Promise<AnalysisResult> {
  if (!postText.trim()) throw new Error("empty job post");
  const candidate = opts.candidate ?? load();
  const client: ParseClient = opts.client ?? new Anthropic();
  const model = opts.model ?? MODEL;
  const response = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    system: systemPrompt(candidate) + (opts.draftAnyway ? DRAFT_ANYWAY : ""),
    messages: [{ role: "user", content: userMessage(postText) }],
    output_config: { effort: opts.effort ?? "high", format: betaZodOutputFormat(FitAnalysis) },
    ...fallbackParams(model),
  });
  if (response.stop_reason === "refusal") throw new Refused(response.stop_details?.explanation ?? "request declined");
  if (response.stop_reason !== "end_turn" || response.parsed_output == null)
    throw new Incomplete(`the answer was cut off or could not be parsed (stop_reason=${response.stop_reason})`);
  const analysis = FitAnalysis.parse(response.parsed_output);
  const issues = check(analysis, candidate, { draftAnyway: opts.draftAnyway });
  return {
    analysis, issues, ok: issues.length === 0, model: response.model,
    inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens,
  };
}
