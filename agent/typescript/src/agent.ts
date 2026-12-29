/**
 * One call to Claude with structured output, then the code checks. Port of agent.py.
 * screen() is the short version for comparing posts: a judgment and no drafts.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { check, checkScreening, usefulQuestions } from "./checks.ts";
import { experienceNote } from "./experience.ts";
import { load, type CandidateFile } from "./profile.ts";
import { ASK, DRAFT_ANYWAY, SCREEN_ONLY, screenMessage, systemPrompt, userMessage } from "./prompt.ts";
import { FitAnalysis, FitWithQuestions, Screening, type Question } from "./schema.ts";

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

interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface AnalysisResult extends Usage {
  analysis: FitAnalysis;
  issues: string[];
  ok: boolean;
  /** What the agent would like to know, only with the `ask` option. */
  questions: Question[];
}

export interface ScreenResult extends Usage {
  analysis: Screening;
  issues: string[];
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
  /** Let the agent ask about what the profile doesn't say. The drafts are still written, without assuming the answers. */
  ask?: boolean;
}

/** The request both functions share. Returns the answer as parsed by the SDK; the caller validates it. */
async function request(opts: AnalyzeOptions, r: { system: string; content: string; schema: z.ZodType; maxTokens: number }): Promise<Usage & { output: unknown }> {
  const client: ParseClient = opts.client ?? new Anthropic();
  const model = opts.model ?? MODEL;
  const response = await client.beta.messages.parse({
    model,
    max_tokens: r.maxTokens,
    system: r.system,
    messages: [{ role: "user", content: r.content }],
    output_config: { effort: opts.effort ?? "high", format: betaZodOutputFormat(r.schema) },
    ...fallbackParams(model),
  });
  if (response.stop_reason === "refusal") throw new Refused(response.stop_details?.explanation ?? "request declined");
  if (response.stop_reason !== "end_turn" || response.parsed_output == null)
    throw new Incomplete(`the answer was cut off or could not be parsed (stop_reason=${response.stop_reason})`);
  return { output: response.parsed_output, model: response.model, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
}

/** Analyze one job post. Throws Refused if Claude declines; API errors propagate. */
export async function analyze(postText: string, opts: AnalyzeOptions = {}): Promise<AnalysisResult> {
  if (!postText.trim()) throw new Error("empty job post");
  const candidate = opts.candidate ?? load();
  const { output, ...usage } = await request(opts, {
    system: systemPrompt(candidate) + experienceNote(candidate) + (opts.draftAnyway ? DRAFT_ANYWAY : "") + (opts.ask ? ASK : ""),
    content: userMessage(postText),
    schema: opts.ask ? FitWithQuestions : FitAnalysis,
    maxTokens: 16000,
  });
  const analysis = FitAnalysis.parse(output); // drops "questions", which isn't part of the shared contract
  const questions = opts.ask ? usefulQuestions(FitWithQuestions.parse(output).questions, candidate) : [];
  const issues = check(analysis, candidate, { draftAnyway: opts.draftAnyway });
  return { analysis, issues, ok: issues.length === 0, questions, ...usage };
}

/** Judge one job post without drafting anything. Same errors as analyze(). */
export async function screen(postText: string, opts: AnalyzeOptions = {}): Promise<ScreenResult> {
  if (!postText.trim()) throw new Error("empty job post");
  const candidate = opts.candidate ?? load();
  const { output, ...usage } = await request(opts, {
    system: systemPrompt(candidate) + experienceNote(candidate) + SCREEN_ONLY, content: screenMessage(postText), schema: Screening, maxTokens: 8000,
  });
  const analysis = Screening.parse(output);
  return { analysis, issues: checkScreening(analysis, candidate), ...usage };
}
