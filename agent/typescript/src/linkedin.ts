/**
 * Builds a candidate profile from LinkedIn, using the two exports LinkedIn itself offers.
 * Port of agent/python/jobagent/linkedin.py (same rules, same results on the same files).
 *
 * 1. The data export (Settings > Data privacy > Get a copy of your data): a ZIP of CSV
 *    files. fromExport() reads the ZIP or the unzipped folder, with no network and no model.
 * 2. The profile PDF (More > Save to PDF). fromPdf() asks Claude to extract the same structure.
 *
 * Neither logs in to LinkedIn or scrapes it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { unzipSync, strFromU8 } from "fflate";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import { Incomplete, Refused } from "./agent.ts";
import { Profile, slug, type Job } from "./profile.ts";

/** Reads CVs. Copying facts into fields is Haiku's kind of work, so JOBAGENT_MODEL doesn't change it. */
export const MODEL = "claude-haiku-5-5";
type Row = Record<string, string>;

const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/[^a-z]/g, "");

/** Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function stripBom(s: string) { return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

/** {normalized file name: text} for every CSV in a ZIP or a folder (searched recursively). */
function readFiles(path: string): Map<string, string> {
  const out = new Map<string, string>();
  const st = statSync(path);
  if (st.isDirectory()) {
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (n.toLowerCase().endsWith(".csv")) out.set(norm(n.slice(0, -4)), stripBom(readFileSync(p, "utf8")));
      }
    };
    walk(path);
    return out;
  }
  const buf = readFileSync(path);
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error(`expected the LinkedIn export ZIP or its unzipped folder: ${path}`);
  return zipFiles(buf);
}

function zipFiles(zip: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, data] of Object.entries(unzipSync(zip, { filter: (f) => f.name.toLowerCase().endsWith(".csv") })))
    out.set(norm(basename(name).slice(0, -4)), stripBom(strFromU8(data)));
  return out;
}

function rows(files: Map<string, string>, name: string): Row[] {
  const text = files.get(norm(name));
  if (!text) return [];
  let lines = text.split(/\r?\n/);
  // Some LinkedIn CSVs start with a "Notes:" block (quoted text, then a blank line).
  if (lines[0]?.trim().toLowerCase().startsWith("notes")) {
    lines.shift();
    while (lines.length && (!lines[0].trim() || lines[0].trimStart().startsWith('"'))) lines.shift();
  }
  const table = parseCsv(lines.join("\n")).filter((r) => r.some((c) => c.trim()));
  if (!table.length) return [];
  const header = table[0].map(norm);
  return table.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

const get = (row: Row, ...names: string[]) => names.map((n) => row[norm(n)]).find((v) => v) ?? "";

/** Splits a LinkedIn position description into an intro line and bullets. */
export function splitDescription(description: string): { intro: string | null; bullets: string[] } {
  const lines = (description ?? "").split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  let intro: string | null = null;
  const bullets: string[] = [];
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-•*·▪●–]|\d+[.)])\s*(.+)/);
    if (m) bullets.push(m[1].trim());
    else if (intro === null && !bullets.length) intro = l;
    else bullets.push(l);
  }
  return { intro, bullets };
}

function firstUrl(text: string) {
  const m = (text ?? "").match(/https?:\/\/\S+/);
  return m ? m[0].replace(/[\],]+$/, "") : "";
}

export interface Imported { profile: Profile; skills: Record<string, string> }

/** Returns the profile and skills from a LinkedIn data export ZIP or folder. */
export function fromExport(path: string): Imported {
  return build(readFiles(path));
}

/** The same, from the ZIP's bytes: an upload never has to touch the disk. */
export function fromExportZip(zip: Uint8Array): Imported {
  return build(zipFiles(zip));
}

function build(files: Map<string, string>): Imported {
  const prof = rows(files, "Profile")[0] ?? {};
  const name = [get(prof, "First Name"), get(prof, "Last Name")].filter(Boolean).join(" ") || "Unnamed";

  const jobs: Job[] = [];
  const taken = new Set<string>();
  for (const r of rows(files, "Positions")) {
    const company = get(r, "Company Name", "Company"), title = get(r, "Title");
    if (!company && !title) continue;
    const { intro, bullets } = splitDescription(get(r, "Description"));
    const key = slug(`${company} ${title}`, taken);
    taken.add(key);
    jobs.push({ key, title: [title, company].filter(Boolean).join(" — "),
      dates: `${get(r, "Started On", "Start Date") || "?"} – ${get(r, "Finished On", "End Date") || "Present"}`, intro, bullets });
  }

  const education = rows(files, "Education").map((r) => {
    const end = get(r, "End Date", "Finished On");
    return [get(r, "Degree Name", "Degree"), get(r, "School Name", "School")].filter(Boolean).join(", ") + (end ? ` — ${end}` : "");
  });
  const certifications = rows(files, "Certifications").filter((r) => get(r, "Name")).map((r) => {
    const tail = [get(r, "Authority"), get(r, "Started On")].filter(Boolean).join(", ");
    return [get(r, "Name"), tail].filter(Boolean).join(" — ");
  });
  const languages = rows(files, "Languages").filter((r) => get(r, "Name"))
    .map((r) => [get(r, "Name"), get(r, "Proficiency") || "—"] as [string, string]);
  const emails = rows(files, "Email Addresses");
  const primary = emails.find((e) => get(e, "Primary").toLowerCase() === "yes") ?? emails[0] ?? {};
  const skillList = rows(files, "Skills").map((r) => get(r, "Name")).filter(Boolean);

  const profile = Profile.parse({
    name, location: get(prof, "Geo Location", "Location"), email: get(primary, "Email Address"),
    linkedin: firstUrl(get(prof, "Websites")), jobs, education, certifications, languages,
  });
  return { profile, skills: skillList.length ? { "From LinkedIn": skillList.join(", ") } : {} };
}

// ---------- the profile PDF, read by Claude ----------

export const PDF_PROMPT = `This is a LinkedIn profile saved as PDF. Extract the candidate's CV data.
Copy facts exactly as written: do not reword, summarize away, merge or invent anything.
- jobs: one per position, most recent first. title is "Role — Company". dates as written
  (e.g. "Jan 2021 – Present"). intro is the first sentence of the description if it is not a
  list item; every other line or list item is a bullet. key: a short lowercase slug of
  company and role, unique.
- education: "Degree, School — years". certifications and languages as written.
- skills: the "Top Skills" or skills section, comma-separated.
Leave a field empty when the PDF doesn't show it.`;

/** What Claude returns for a profile PDF. Plain fields, so it maps cleanly to a structured-output schema. */
export const Extracted = z.object({
  name: z.string(), location: z.string(), email: z.string(), phone: z.string(),
  linkedin: z.string().describe("The profile's web address, empty if only the word LinkedIn is shown"),
  jobs: z.array(z.object({ key: z.string(), title: z.string(), dates: z.string(), intro: z.string(), bullets: z.array(z.string()) })),
  education: z.array(z.string()), certifications: z.array(z.string()),
  languages: z.array(z.object({ name: z.string(), level: z.string() })),
  skills: z.string().describe("Comma-separated"),
});

export interface PdfClient { messages: { parse: (params: any) => Promise<any> } }

/** Returns the profile and skills from a LinkedIn profile PDF, read by Claude. */
export async function fromPdf(path: string, client: PdfClient = new Anthropic()): Promise<Imported> {
  return extract([pdfBlock(readFileSync(path)), { type: "text", text: PDF_PROMPT }], client);
}

export function pdfBlock(pdf: Uint8Array): Anthropic.DocumentBlockParam {
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") } };
}

/** One Claude call that turns a document into profile data. fromPdf() and the web API's CV upload share it. */
export async function extract(content: Anthropic.ContentBlockParam[], client: PdfClient, skillsLabel = "From LinkedIn"): Promise<Imported> {
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    messages: [{ role: "user", content }],
    output_config: { effort: "low", format: zodOutputFormat(Extracted) },
  });
  if (response.stop_reason === "refusal") throw new Refused("could not read the profile (stop_reason=refusal)");
  if (response.stop_reason !== "end_turn" || response.parsed_output == null)
    throw new Incomplete(`could not read the profile (stop_reason=${response.stop_reason})`);
  const out = Extracted.parse(response.parsed_output);
  // Re-key in code: keys must be valid and unique whatever the model returned.
  const taken = new Set<string>();
  const jobs = out.jobs.map((j) => {
    const key = slug(j.key || j.title, taken);
    taken.add(key);
    return { key, title: j.title, dates: j.dates, intro: j.intro || null, bullets: j.bullets };
  });
  const profile = Profile.parse({ name: out.name, location: out.location, email: out.email, phone: out.phone,
    // A CV often shows just the word "LinkedIn" over a link the model can't see. That isn't an address.
    linkedin: /linkedin\.com\/|^https?:/i.test(out.linkedin) ? out.linkedin.replace(/^(?!https?:)/i, "https://") : "", jobs,
    education: out.education, certifications: out.certifications, languages: out.languages.map((l) => [l.name, l.level]) });
  return { profile, skills: out.skills ? { [skillsLabel]: out.skills } : {} };
}
