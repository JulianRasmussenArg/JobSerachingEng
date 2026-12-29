import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeEntities, jobPosting, parseHtml } from "../src/html.ts";

const DESCRIPTION = `<p>Lead two squads that own our public APIs &amp; integrations.</p><ul><li>Hire and coach</li><li>Node.js, <b>AWS</b></li></ul>${"<p>More about the role.</p>".repeat(5)}`;
const job = (changes: object = {}) => ({ "@context": "https://schema.org", "@type": "JobPosting", title: "Engineering Manager", description: DESCRIPTION,
  hiringOrganization: { "@type": "Organization", name: "Northwind" }, ...changes });

describe("parseHtml", () => {
  test("keeps the text, one line per block, and drops what isn't part of the post", () => {
    const p = parseHtml(`<!DOCTYPE html><html><head><title>Dev &ndash; Acme</title><style>p{}</style><script>var a = "<p>no</p>";</script></head>
      <body><!-- <p>hidden</p> --><nav><a href="/">Home</a></nav><header><h1>Dev</h1></header>
      <DIV title="a > b">Build   things\nwith <em>care</em>.</DIV><ul><li>One<li><p>Two</p></ul><table><tr><td>Pay</td><td>USD 5</td></tr></table><footer>© Acme</footer></body></html>`);
    assert.equal(p.title, "Dev – Acme");
    assert.equal(p.text, "Dev\nBuild things with care.\n- One\nTwo\nPay USD 5");
  });
  test("a plain < is text", () => assert.equal(parseHtml("<p>Teams of <5 people & 1 < 2</p>").text, "Teams of <5 people & 1 < 2"));
  test("unfinished markup ends the page instead of failing", () => {
    assert.equal(parseHtml("<p>Text</p><script>never closed").text, "Text");
    assert.equal(parseHtml('<p>Text</p><a href="').text, "Text");
    assert.equal(parseHtml("<p>Text</p><!-- open").text, "Text");
  });
  test("hostile pages take time in proportion to their size", () => {
    const start = performance.now();
    for (const piece of ["<script", "<nav>", "<", "<!--", '<a "', "&", "</nav>", "<svg></svg>", "\n"]) parseHtml(piece.repeat(Math.floor(1_000_000 / piece.length)));
    assert.ok(performance.now() - start < 8000);
  });
});

test("decodeEntities", () => {
  assert.equal(decodeEntities("a&nbsp;&amp;&#8211;&#x2013;&eacute; &unknown; &#0;&#9999999;"), "a &––é &unknown; ");
});

describe("jobPosting", () => {
  test("the job with its facts, from a nested graph", () => {
    const text = jobPosting(["{broken", JSON.stringify({ "@graph": [{ "@type": "WebPage" }, job({
      jobLocationType: "TELECOMMUTE", employmentType: ["CONTRACTOR"],
      applicantLocationRequirements: [{ "@type": "Country", name: "Argentina" }, { "@type": "Country", name: "Brazil" }],
      jobLocation: { address: { addressLocality: "Austin", addressRegion: "TX", addressCountry: "US" } },
      baseSalary: { currency: "USD", value: { minValue: 90000, maxValue: 120000, unitText: "YEAR" } },
    })] })])!;
    assert.ok(text.startsWith(`Engineering Manager\nCompany: Northwind\nWork model: Remote\nLocation: Austin, TX, US\nOpen to candidates in: Argentina; Brazil\nContract: CONTRACTOR\nSalary: USD 90000 - 120000 per year\n\nLead two squads that own our public APIs & integrations.\n- Hire and coach\n- Node.js, AWS\n`), text);
  });
  test("a description that was escaped twice", () => {
    const text = jobPosting([JSON.stringify(job({ description: DESCRIPTION.replaceAll("<", "&lt;").replaceAll(">", "&gt;") }))])!;
    assert.ok(text.includes("- Hire and coach") && !text.includes("<li>"));
  });
  test("none, several, or one without a real description: null", () => {
    assert.equal(jobPosting([]), null);
    assert.equal(jobPosting(["null", "[1]", '"x"']), null);
    assert.equal(jobPosting([JSON.stringify([job(), job({ title: "Other" })])]), null);
    assert.equal(jobPosting([JSON.stringify(job({ description: "See website" }))]), null);
  });
});
