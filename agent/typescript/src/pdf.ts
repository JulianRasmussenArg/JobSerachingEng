/**
 * Prints the CV and the cover letter to PDF in memory, for the web page's download buttons.
 *
 * Same content, order and look as cv-generator/base.py (which the CLI's --pdf uses), drawn
 * with PDFKit instead of headless Chrome so the server's image needs neither Python nor a
 * browser. The text is real text, so applicant tracking systems can read it.
 */
import PDFDocument from "pdfkit";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Offer } from "./offer.ts";
import type { Profile } from "./profile.ts";

const FONTS = join(dirname(createRequire(import.meta.url).resolve("dejavu-fonts-ttf/package.json")), "ttf");
const INK = "#222222", DARK = "#111111", BLUE = "#1a4fb4", GREY = "#555555";
type Doc = PDFKit.PDFDocument;

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** YYYY-MM-DD, the only form the letter's date is accepted in. */
export const DAY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** The date as the letter prints it. `day` is YYYY-MM-DD, so no time zone can shift it. */
export function longDate(day: string, es: boolean): string {
  const [y, m, d] = day.split("-").map(Number);
  return es ? `${d} de ${MONTHS_ES[m - 1]} de ${y}` : `${MONTHS_EN[m - 1]} ${d}, ${y}`;
}

function start(title: string, author: string): { doc: Doc; done: Promise<Buffer> } {
  // Letter size with cv-generator's margins (0.55in and 0.6in).
  const doc = new PDFDocument({ size: "LETTER", margins: { top: 39.6, bottom: 39.6, left: 43.2, right: 43.2 }, info: { Title: title, Author: author } });
  doc.registerFont("sans", join(FONTS, "DejaVuSans.ttf"));
  doc.registerFont("bold", join(FONTS, "DejaVuSans-Bold.ttf"));
  doc.registerFont("serif", join(FONTS, "DejaVuSerif.ttf"));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  return { doc, done };
}

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);

/** "location · email · phone · LinkedIn", without the parts the profile doesn't have. */
function contact(doc: Doc, p: Profile) {
  const parts: { text: string; link?: string }[] = [p.location, p.email, p.phone].filter(Boolean).map((text) => ({ text }));
  if (isUrl(p.linkedin)) parts.push({ text: "LinkedIn", link: p.linkedin });
  else if (p.linkedin) parts.push({ text: breakable(p.linkedin) });
  doc.font("sans").fontSize(8.4);
  parts.forEach((x, i) => {
    const last = i === parts.length - 1;
    doc.fillColor(x.link ? BLUE : GREY).text(x.text, { continued: !last, link: x.link ?? null, underline: !!x.link });
    if (!last) doc.fillColor(GREY).text(" · ", { continued: true, link: null, underline: false });
  });
}

function bullets(doc: Doc, items: { name?: string; text: string }[]) {
  const left = doc.page.margins.left;
  for (const { name, text } of items) {
    doc.font("sans").fontSize(9.6).fillColor(INK);
    const first = doc.heightOfString("X");
    if (doc.y + first > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const y = doc.y;
    doc.text("•", left + 6, y, { lineBreak: false });
    if (name) doc.font("bold").text(`${name}: `, left + 18, y, { continued: true, lineGap: 1.5 }).font("sans").text(text, { lineGap: 1.5 });
    else doc.text(text, left + 18, y, { lineGap: 1.5 });
    doc.x = left;
    doc.moveDown(0.12);
  }
}

const plain = (items: string[]) => items.map((text) => ({ text }));
const pairs = (items: [string, string][]) => items.map(([name, text]) => ({ name, text }));

function section(doc: Doc, title: string) {
  if (doc.y + 60 > doc.page.height - doc.page.margins.bottom) doc.addPage(); // no heading alone at the bottom
  doc.moveDown(0.7).font("serif").fontSize(13).fillColor(DARK).text(title);
  const y = doc.y + 1.5;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(0.7).strokeColor("#999999").stroke();
  doc.y = y + 5;
}

/**
 * Splits words no line could hold. PDFKit measures such a word again for every line it
 * fills, so one very long word would keep the server busy for minutes.
 */
function breakable<T>(value: T): T {
  if (typeof value === "string") return value.replace(/\S{80}(?=\S)/g, "$& ") as T;
  if (Array.isArray(value)) return value.map(breakable) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, breakable(v)])) as T;
  return value;
}

export function cvPdf(profile: Profile, offer: Offer): Promise<Buffer> {
  const p = { ...breakable(profile), linkedin: profile.linkedin }, o = breakable(offer);
  const { doc, done } = start(`${p.name} – CV (${o.role}, ${o.company})`, p.name);
  doc.font("serif").fontSize(22).fillColor(DARK).text(p.name);
  doc.moveDown(0.1).font("bold").fontSize(10).fillColor(INK).text(o.headline).moveDown(0.3);
  contact(doc, p);

  section(doc, "Professional Summary");
  for (const s of o.summary) doc.font("sans").fontSize(9.6).fillColor(INK).text(s, { lineGap: 1.5 }).moveDown(0.3);
  if (o.comp.length) {
    section(doc, "Core Competencies");
    bullets(doc, pairs(o.comp));
  }
  if (p.jobs.length) section(doc, "Work Experience");
  p.jobs.forEach((j, i) => {
    if (i) doc.moveDown(0.5);
    // A role the draft doesn't mention keeps its own bullets, like cv-generator.
    const own = o.bullets[j.key] ?? j.bullets;
    if (doc.y + 55 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.font("bold").fontSize(9.6).fillColor(BLUE).text(j.title);
    doc.font("sans").fontSize(8.4).fillColor("#666666").text(j.dates).moveDown(0.25);
    if (j.intro) doc.fontSize(9.6).fillColor(INK).text(j.intro, { lineGap: 1.5 }).moveDown(0.2);
    bullets(doc, plain(own));
  });
  for (const [title, items] of [
    ["Education", plain(p.education)], ["Technical Skills", pairs(o.skills)],
    ["Certifications", plain(p.certifications)], ["Languages", pairs(p.languages)],
  ] as const) {
    if (!items.length) continue;
    section(doc, title);
    bullets(doc, items);
  }
  doc.end();
  return done;
}

export function letterPdf(profile: Profile, offer: Offer, day: string): Promise<Buffer> {
  const p = { ...breakable(profile), linkedin: profile.linkedin }, o = breakable(offer);
  const { es, to, re, salut, paras } = o.letter;
  const { doc, done } = start(`Cover Letter – ${o.role} (${o.company})`, p.name);
  const para = (text: string, font = "sans") => doc.font(font).fontSize(9.8).fillColor(INK).text(text, { lineGap: 2 }).moveDown(0.7);
  doc.font("bold").fontSize(9.8).fillColor(INK).text(p.name).moveDown(0.15);
  contact(doc, p);
  doc.moveDown(0.9);
  para(longDate(day, es));
  para(`${es ? "Equipo de selección" : "Hiring Team"}\n${to}`);
  para(`${es ? "Ref." : "Re"}: ${re}`, "bold");
  para(es ? `Hola, ${salut}:` : `Dear ${salut} Hiring Team,`);
  for (const x of paras) para(x);
  para(es ? "Gracias por su tiempo." : "Thank you for your time and consideration.");
  para(`${es ? "Saludos," : "Sincerely,"}\n${p.name}`);
  doc.end();
  return done;
}

/** "Alex Sample - CV (Engineering Manager, Northwind Freight).pdf", without characters a file name can't have. */
export function pdfName(kind: "cv" | "letter", profile: Profile, offer: Offer): string {
  return `${profile.name} - ${kind === "cv" ? "CV" : "Cover letter"} (${offer.role}, ${offer.company})`
    .toWellFormed().replace(/[\u0000-\u001f\u007f"*/:<>?\\|]/g, " ").replace(/\s+/g, " ").slice(0, 150).trim() + ".pdf";
}
