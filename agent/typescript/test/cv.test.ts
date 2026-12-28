import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { strToU8, zipSync } from "fflate";
import { Incomplete, Refused } from "../src/agent.ts";
import { CvError, detect, docxText, MAX_CV_CHARS, MAX_CV_TOKENS, read } from "../src/cv.ts";
import { LINKEDIN_EXPORT } from "./helpers.ts";

const PDF = strToU8("%PDF-1.7 fake");
const linkedinZip = () => zipSync(Object.fromEntries(readdirSync(LINKEDIN_EXPORT).map((n) => [n, new Uint8Array(readFileSync(join(LINKEDIN_EXPORT, n)))])));
const docx = (xml: string) => zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(xml) });

const OUT = {
  name: "Vera", location: "", email: "", phone: "", linkedin: "", education: [], certifications: [], languages: [], skills: "Node.js",
  jobs: [{ key: "dev", title: "Dev — Acme", dates: "2020", intro: "", bullets: ["Built APIs."] }],
};
function client(o: { tokens?: number; out?: unknown; stop?: string; error?: Error } = {}) {
  const sent: any[] = [];
  return { sent, messages: {
    countTokens: async () => { if (o.error) throw o.error; return { input_tokens: o.tokens ?? 2000 }; },
    parse: async (p: any) => { sent.push(p); return { stop_reason: o.stop ?? "end_turn", parsed_output: o.out === undefined ? OUT : o.out }; },
  } };
}

describe("detect", () => {
  test("by content, not by name", () => {
    assert.equal(detect(PDF).kind, "pdf");
    assert.equal(detect(linkedinZip()).kind, "linkedin");
    assert.deepEqual(detect(strToU8("  Vera, developer\n")), { kind: "text", text: "Vera, developer" });
    assert.deepEqual(detect(docx("<w:p><w:r><w:t>Vera</w:t></w:r></w:p>")), { kind: "text", text: "Vera" });
  });
  test("files it can't use", () => {
    const fails = (b: Uint8Array, rx: RegExp) => assert.throws(() => detect(b), (e) => e instanceof CvError && rx.test(e.message));
    fails(new Uint8Array(), /empty/);
    fails(strToU8("  \n"), /no text/);
    fails(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), /isn't supported/);
    fails(new Uint8Array([0x61, 0, 0x62]), /isn't supported/);
    fails(strToU8("PK\u0003\u0004 broken"), /damaged/);
    fails(zipSync({ "photo.png": strToU8("x") }), /not a Word document/);
    fails(strToU8("x".repeat(MAX_CV_CHARS + 1)), /too long/);
  });
  test("a small ZIP that unpacks to a huge file is refused before unpacking", () => {
    const bomb = docx(" ".repeat(21 * 1024 * 1024));
    assert.ok(bomb.length < 100_000);
    assert.throws(() => detect(bomb), /too large once unpacked/);
  });
});

test("Word text: runs joined, list items marked, tabs, breaks and entities", () => {
  assert.equal(docxText(
    '<w:body><w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">Dev </w:t></w:r><w:r><w:t>&amp; Lead</w:t></w:r><w:r><w:tab/><w:t>2020</w:t></w:r></w:p>' +
    '<w:p/><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>C&#43;&#x2B;</w:t><w:br/><w:t>APIs</w:t></w:r><w:del><w:delText>old</w:delText></w:del></w:p></w:body>'),
    "Dev & Lead 2020\n- C++ APIs");
});

describe("read", () => {
  test("a LinkedIn export needs no model", async () => {
    const r = await read({ kind: "linkedin", zip: linkedinZip() }, client({ error: new Error("must not be called") }));
    assert.equal(r.profile.name, "Alex Sample");
    await assert.rejects(read({ kind: "linkedin", zip: zipSync({ "Profile.csv": strToU8("") }) }), CvError);
  });
  test("text goes to Haiku as data, inside tags", async () => {
    const c = client();
    const r = await read({ kind: "text", text: "Vera, dev" }, c);
    assert.equal(r.profile.jobs[0].title, "Dev — Acme");
    assert.deepEqual(r.skills, { Skills: "Node.js" });
    assert.equal(c.sent[0].model, "claude-haiku-5-5");
    assert.match(c.sent[0].messages[0].content[0].text, /<cv>\nVera, dev\n<\/cv>/);
  });
  test("a PDF is counted first, and a book is never sent", async () => {
    const ok = client();
    await read({ kind: "pdf", pdf: PDF }, ok);
    assert.equal(ok.sent[0].messages[0].content[0].source.data, Buffer.from(PDF).toString("base64"));
    const book = client({ tokens: MAX_CV_TOKENS + 1 });
    await assert.rejects(read({ kind: "pdf", pdf: PDF }, book), (e) => e instanceof CvError && !e.spent);
    assert.equal(book.sent.length, 0);
  });
  test("failures", async () => {
    const bad = Anthropic.APIError.generate(400, { error: { message: "The PDF specified is password protected." } }, undefined, new Headers());
    await assert.rejects(read({ kind: "pdf", pdf: PDF }, client({ error: bad })), (e) => e instanceof CvError && /can't be read/.test(e.message));
    const text = { kind: "text", text: "x" } as const;
    await assert.rejects(read(text, client({ stop: "refusal", out: null })), Refused);
    await assert.rejects(read(text, client({ stop: "max_tokens", out: null })), Incomplete);
    await assert.rejects(read(text, client({ out: { ...OUT, name: "", jobs: [] } })), (e) => e instanceof CvError && e.spent);
  });
});
