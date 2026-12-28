import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { toOffer } from "../src/offer.ts";
import { cvPdf, letterPdf, longDate } from "../src/pdf.ts";
import { good, GOOD, parse, pdfText, sample } from "./helpers.ts";

const profile = sample().profile;
const offer = toOffer(parse(GOOD));

const pages = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length;

describe("PDFs", () => {
  test("the CV has the tailored parts, the fixed parts and the contact line", async () => {
    const text = pdfText(await cvPdf(profile, offer)).replace(/\s+/g, " ");
    for (const s of ["Alex Sample", offer.headline, "alex.sample@example.com", "Core Competencies", "Lead a team of 10 from planning through release.",
      "Built REST APIs and integrations in Node.js and Java.", "Example University", "React: minor features", "Certifications"])
      assert.ok(text.includes(s), s);
  });
  test("contact details that are missing leave no trace", async () => {
    const text = pdfText(await cvPdf({ ...profile, email: "", phone: "" }, offer));
    assert.ok(!text.includes("alex.sample@") && !text.includes("555"));
  });
  test("empty sections are left out", async () => {
    const text = pdfText(await cvPdf({ ...profile, certifications: [], education: [] }, offer));
    assert.ok(!text.includes("Certifications") && !text.includes("Education"));
  });
  test("accents and Cyrillic survive, and a long CV gets more pages", async () => {
    const jobs = Array.from({ length: 12 }, (_, i) => ({ ...profile.jobs[0], key: `j${i}`, bullets: ["Łódź, Ñandú, Привет. ".repeat(20)] }));
    const pdf = await cvPdf({ ...profile, jobs }, { ...offer, bullets: {} });
    assert.ok(pages(pdf) >= 2);
    assert.ok(pdfText(pdf).includes("Łódź, Ñandú, Привет."));
  });
  test("one enormous word doesn't hang the server", async () => {
    const start = Date.now();
    assert.ok(pages(await cvPdf(profile, { ...offer, summary: ["x".repeat(200_000)] })) > 10);
    assert.ok(Date.now() - start < 10_000);
  });
  test("only a web address becomes a link", async () => {
    assert.ok((await cvPdf(profile, offer)).includes("https://www.linkedin.com/in/example"));
    assert.ok(!(await cvPdf({ ...profile, linkedin: "javascript:alert(1)" }, offer)).includes("/URI"));
  });
  test("the letter in English", async () => {
    const text = pdfText(await letterPdf(profile, offer, "2026-12-28"));
    for (const s of ["December 28, 2026", "Dear Northwind Freight Hiring Team,", "Re: Engineering Manager, Platform", "Two honest gaps", "Sincerely,"])
      assert.ok(text.includes(s), s);
    assert.equal(pages(await letterPdf(profile, offer, "2026-12-28")), 1);
  });
  test("the letter in Spanish", async () => {
    const es = good();
    es.draft.letter.language = "es";
    const text = pdfText(await letterPdf(profile, toOffer(parse(es)), "2026-01-05"));
    for (const s of ["5 de enero de 2026", "Equipo de selección", "Hola, Northwind Freight:", "Saludos,"]) assert.ok(text.includes(s), s);
  });
  test("dates don't depend on the time zone", () => assert.equal(longDate("2026-03-01", false), "March 1, 2026"));
});
