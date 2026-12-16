/** One call to Claude with structured output, then the code checks. Port of agent.py. */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { check } from "./checks.ts";
import { load, type CandidateFile } from "./profile.ts";
import { systemPrompt, userMessage } from "./prompt.ts";
import { FitAnalysis } from "./schema.ts";

export const MODEL = "claude-opus-5-5";
export type Effort = "low" | "medium" | "high" | "xhigh";

/** Claude declined the request (stop_reason "refusal"). */
export class Refused extends Error {}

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
}

/** Analyze one job post. Throws Refused if Claude declines; API errors propagate. */
export async function analyze(postText: string, opts: AnalyzeOptions = {}): Promise<AnalysisResult> {
  if (!postText.trim()) throw new Error("empty job post");
  const candidate = opts.candidate ?? load();
  const client: ParseClient = opts.client ?? new Anthropic();
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: systemPrompt(candidate),
    messages: [{ role: "user", content: userMessage(postText) }],
    output_config: { effort: opts.effort ?? "high", format: betaZodOutputFormat(FitAnalysis) },
    // If a safety classifier declines, the API retries on a fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  if (response.stop_reason === "refusal") throw new Refused(response.stop_details?.explanation ?? "request declined");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null)
    throw new Error(`the answer was cut off or could not be parsed (stop_reason=${response.stop_reason})`);
  const analysis = FitAnalysis.parse(response.parsed_output);
  const issues = check(analysis, candidate);
  return {
    analysis, issues, ok: issues.length === 0, model: response.model,
    inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens,
  };
}
