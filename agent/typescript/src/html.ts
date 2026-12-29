/**
 * Gets the text of a job post out of a web page. Small on purpose: it doesn't build a document,
 * it walks the tags once. Pages come from strangers, so the time it takes must grow with the
 * size of the page and nothing else (no backtracking regular expressions over the whole page).
 */

export interface Page {
  title: string;
  /** Visible text: one line per block, "- " before list items. */
  text: string;
  /** Contents of the <script type="application/ld+json"> blocks. */
  jsonLd: string[];
}

/** Elements whose content isn't part of the post. */
const SKIP = new Set(["script", "style", "noscript", "template", "svg", "iframe", "nav", "footer", "select", "textarea", "title"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "fieldset", "figure", "form", "h1", "h2",
  "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "ol", "p", "pre", "section", "table", "tr", "ul"]);

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", hellip: "…", bull: "•", middot: "·", euro: "€", pound: "£", copy: "©", reg: "®", trade: "™", deg: "°",
  iexcl: "¡", iquest: "¿", ntilde: "ñ", Ntilde: "Ñ", ccedil: "ç", Ccedil: "Ç",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  agrave: "à", egrave: "è", ograve: "ò", acirc: "â", ecirc: "ê", ocirc: "ô", atilde: "ã", otilde: "õ", auml: "ä", ouml: "ö", uuml: "ü", Uuml: "Ü",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (m, hex, dec, name) => {
    if (name) return NAMED[name] ?? m;
    const code = hex ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Where the tag that starts at `from` ends, minding ">" inside quoted attributes. -1 if it never does. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ""; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

const tidy = (text: string) => text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l && l !== "-").join("\n");

export function parseHtml(html: string): Page {
  // ASCII only: toLowerCase() can change the length of other letters, and the positions must match.
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const out: string[] = [];
  const jsonLd: string[] = [];
  let title = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) { out.push(html.slice(at)); break; }
    out.push(html.slice(at, open).replace(/\s+/g, " "));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z0-9-]*)/.exec(lower.slice(open, open + 40));
    if (!tag) {
      if (html[open + 1] !== "!" && html[open + 1] !== "?") { out.push("<"); at = open + 1; continue; } // a plain "<", as in "<5 years"
    }
    const end = tagEnd(html, open);
    if (end < 0) break;
    at = end + 1;
    if (!tag) continue;
    const [, closing, name] = tag;
    if (!closing && SKIP.has(name) && html[end - 1] !== "/") {
      const close = lower.indexOf(`</${name}`, at);
      if (name === "title" && !title && close >= 0) title = tidy(decodeEntities(html.slice(at, close))).replace(/\n/g, " ");
      if (name === "script" && close >= 0 && lower.slice(open, end).includes("application/ld+json")) jsonLd.push(html.slice(at, close));
      if (close < 0) break; // never closed: a browser hides the rest too
      at = close;
      continue;
    }
    if (BLOCK.has(name)) out.push(name === "li" && !closing ? "\n- " : "\n");
    else if (name === "td" || name === "th") out.push(" ");
  }
  return { title, text: tidy(decodeEntities(out.join(""))), jsonLd };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? tidy(decodeEntities(String(v))) : "");
/** The name of a thing given as text or as {"name": ...}. */
const nameOf = (v: unknown): string => (isObject(v) ? str(v.name) : str(v));

function place(v: unknown): string {
  if (!isObject(v)) return str(v);
  if (!isObject(v.address)) return str(v.address) || str(v.name);
  const a = v.address;
  return [str(a.addressLocality), str(a.addressRegion), nameOf(a.addressCountry)].filter(Boolean).join(", ");
}

function salary(v: unknown): string {
  if (!isObject(v)) return str(v);
  const q = isObject(v.value) ? v.value : v;
  const range = [str(q.minValue), str(q.maxValue)].filter(Boolean).join(" - ") || str(q.value);
  return range && [str(v.currency), range, str(q.unitText) && `per ${str(q.unitText).toLowerCase()}`].filter(Boolean).join(" ");
}

/**
 * The job as text, when the page describes it as a schema.org JobPosting. Most hiring sites do,
 * because search engines ask for it, and it comes without menus, cookies notices or other jobs.
 * Null when there is none, or when there are several and it isn't clear which one the link is for.
 */
export function jobPosting(blocks: string[]): string | null {
  const found: Json[] = [];
  for (const block of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(block);
    } catch {
      continue;
    }
    const top = array(data).filter(isObject);
    for (const x of [...top, ...top.flatMap((t) => array(t["@graph"]).filter(isObject))])
      if (array(x["@type"]).includes("JobPosting")) found.push(x);
  }
  if (found.length !== 1) return null;
  const [j] = found;
  if (typeof j.description !== "string") return null;
  let description = parseHtml(j.description).text;
  // Some sites escape the description twice, so the first pass only uncovers the tags.
  if (/<\/?(p|div|li|ul|br|h\d|strong)\b/i.test(description)) description = parseHtml(description).text;
  if (description.length < 100) return null;
  const line = (label: string, values: string[]) => { const v = [...new Set(values.filter(Boolean))].join("; "); return v && `${label}: ${v}`; };
  return [
    str(j.title),
    line("Company", [nameOf(j.hiringOrganization)]),
    line("Work model", array(j.jobLocationType).map((t) => (t === "TELECOMMUTE" ? "Remote" : str(t)))),
    line("Location", array(j.jobLocation).map(place)),
    line("Open to candidates in", array(j.applicantLocationRequirements).map((r) => nameOf(r) || place(r))),
    line("Contract", array(j.employmentType).map(str)),
    line("Salary", [salary(j.baseSalary)]),
    "",
    description,
  ].filter((l, i) => l || i === 7).join("\n");
}
