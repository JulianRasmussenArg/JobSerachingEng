/**
 * Turns the agent's draft into the offer format cv-generator prints to PDF.
 * The PDF builder is Python; write the offer as JSON and print it with
 * `python cv-generator/print_offer.py offer.json OUT_DIR` (the CLI's --pdf does this).
 */
import type { FitAnalysis } from "./schema.ts";

export interface Offer {
  folder: string;
  company: string;
  role: string;
  headline: string;
  summary: string[];
  comp: [string, string][];
  bullets: Record<string, string[]>;
  skills: [string, string][];
  letter: { es: boolean; to: string; re: string; salut: string; paras: string[] };
}

export function toOffer(a: FitAnalysis, number = 1): Offer {
  const d = a.draft;
  if (!d) throw new Error("no draft: the post failed a hard filter");
  const L = d.letter;
  const name = a.company.replace(/[^\w .-]/g, "").slice(0, 40).trim();
  return {
    folder: `${String(number).padStart(2, "0")} ${name}`,
    company: a.company,
    role: a.role,
    headline: d.headline,
    summary: d.summary,
    comp: d.competencies.map((i) => [i.name, i.detail]),
    bullets: Object.fromEntries(d.bullets.map((rb) => [rb.role, rb.bullets])),
    skills: d.skills.map((i) => [i.name, i.detail]),
    letter: { es: L.language === "es", to: L.company, re: L.role, salut: L.company, paras: L.paragraphs },
  };
}
