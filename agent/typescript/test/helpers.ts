import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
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
      return { parsed_output: parsed, stop_reason, stop_details: null, model: "claude-haiku-5-5",
        usage: { input_tokens: 1200, output_tokens: 900 } };
    } } },
  };
}

/** The text of a PDF with embedded subset fonts: glyph codes mapped back through each font's ToUnicode table. */
export function pdfText(pdf: Buffer): string {
  const raw = pdf.toString("latin1");
  const streams = new Map<string, string>();
  for (const m of raw.matchAll(/(\d+) 0 obj\n<<((?:(?!endobj)[\s\S])*?)>>\nstream\n/g)) {
    if (!m[2].includes("FlateDecode")) continue;
    const at = m.index + m[0].length;
    streams.set(m[1], inflateSync(pdf.subarray(at, pdf.indexOf("endstream", at))).toString("latin1"));
  }
  const fonts = new Map<string, string[]>();
  for (const [, name, ref] of raw.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const font = raw.match(new RegExp(`\\n${ref} 0 obj\\n<<([\\s\\S]*?)>>\\nendobj`))?.[1];
    const cmap = streams.get(font?.match(/\/ToUnicode (\d+) 0 R/)?.[1] ?? "") ?? "";
    fonts.set(name, [...cmap.matchAll(/\[([^\]]+)\]/g)].flatMap(([, codes]) =>
      [...codes.matchAll(/<([0-9a-f ]*)>/gi)].map(([, hex]) => Buffer.from(hex.replace(/ /g, ""), "hex").swap16().toString("utf16le"))));
  }
  let out = "";
  for (const s of streams.values()) {
    if (!s.includes(" Tf")) continue;
    let font: string[] = [];
    for (const m of s.matchAll(/\/(F\d+) [\d.]+ Tf|<([0-9a-f]+)>|\bET\b/gi)) {
      if (m[1]) font = fonts.get(m[1]) ?? [];
      else if (m[2]) for (const g of m[2].match(/.{4}/g)!) out += font[Number.parseInt(g, 16)] ?? "?";
      else out += "\n";
    }
  }
  return out;
}
