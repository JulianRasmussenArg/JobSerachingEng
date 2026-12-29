/**
 * The web page's files (web/ and the saved examples), loaded once into memory.
 *
 * The page is written in TypeScript and there is no build step: Node strips the types when
 * the server starts and serves the result as JavaScript, the same way it runs src/.
 * Only the files listed here are ever served, so no request can reach another path.
 */
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SHARED } from "./paths.ts";
import { byFit } from "./compare.ts";
import { load } from "./profile.ts";
import { FitAnalysis } from "./schema.ts";

export const EXAMPLES = ["01-engineering-manager", "02-solutions-architect", "03-staff-engineer-go"];
const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..", "web");

export interface Asset { type: string; body: Buffer }

/** Everything comes from this server and nothing inline runs, so injected markup can't do anything. */
export const SITE_HEADERS = {
  "Cache-Control": "no-cache",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function loadSite(): Map<string, Asset> {
  const site = new Map<string, Asset>();
  const add = (path: string, type: string, text: string) => site.set(path, { type: `${type}; charset=utf-8`, body: Buffer.from(text) });
  const web = (name: string) => readFileSync(join(WEB, name), "utf8");
  add("/", "text/html", web("index.html"));
  add("/web/style.css", "text/css", web("style.css"));
  add("/web/icon.svg", "image/svg+xml", web("icon.svg"));
  for (const name of ["main.ts", "form.ts"]) add(`/web/${name}`, "text/javascript", stripTypeScriptTypes(web(name)));
  // Saved answers for the fictional posts and the fictional candidate. They cost nothing to
  // show, so the page has something to see when the day's live analyses are used up.
  for (const name of EXAMPLES)
    add(`/examples/${name}.json`, "application/json", JSON.stringify({
      post: readFileSync(join(SHARED, "examples", `${name}.txt`), "utf8"),
      candidate: load(join(SHARED, "candidate.json")),
      analysis: JSON.parse(web(`examples/${name}.json`)),
    }));
  // The same three answers, ranked by the same code as a live comparison.
  const saved = EXAMPLES.map((name, index) => {
    const { draft: _, ...analysis } = FitAnalysis.parse(JSON.parse(web(`examples/${name}.json`)));
    return { index, name, analysis, issues: [] };
  });
  add("/examples/compare.json", "application/json", JSON.stringify({ ranking: saved.sort((a, b) => byFit(a.analysis, b.analysis)) }));
  return site;
}
