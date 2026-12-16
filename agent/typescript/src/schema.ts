/**
 * The output contract, as Zod. It mirrors agent/shared/fit_analysis.schema.json (generated
 * from the Python model); test/schema.test.ts fails if the two drift apart.
 */
import { z } from "zod";

export const Match = z.object({
  requirement: z.string().describe("Requirement as written in the post"),
  evidence: z.string().describe("What in the profile proves it"),
  source: z.string().describe("Role key the evidence comes from, or 'skills'"),
});

export const Gap = z.object({
  requirement: z.string(),
  mandatory: z.boolean().describe("True if the post lists it as a must-have"),
  note: z.string().describe("Plain explanation of what is missing"),
});

export const Item = z.object({ name: z.string(), detail: z.string() });

export const RoleBullets = z.object({
  role: z.string().describe("Role key from the profile"),
  bullets: z.array(z.string()).describe("Reworded from that role only, most relevant first"),
});

export const Letter = z.object({
  language: z.enum(["en", "es"]),
  company: z.string(),
  role: z.string(),
  paragraphs: z.array(z.string()),
  gaps_paragraph: z.number().int().describe("Index of the paragraph that names the gaps, or -1 if there are none"),
});

export const Draft = z.object({
  headline: z.string(),
  summary: z.array(z.string()).describe("1-2 sentences"),
  competencies: z.array(Item).describe("3-5 items"),
  bullets: z.array(RoleBullets),
  skills: z.array(Item).describe("Skill categories, only skills from the profile"),
  letter: Letter,
});

export const FitAnalysis = z.object({
  company: z.string(),
  role: z.string(),
  location: z.string().describe("Work model and location as the post states them"),
  salary: z.string().describe("Salary if published, else empty"),
  fit: z.enum(["yes", "partial", "no"]),
  reason: z.string().describe("1-2 sentences, names what is missing"),
  hard_filters_failed: z.array(z.string()),
  matches: z.array(Match),
  gaps: z.array(Gap),
  draft: Draft.nullable().describe("Null when fit is 'no'"),
});

export type FitAnalysis = z.infer<typeof FitAnalysis>;
export type Draft = z.infer<typeof Draft>;
