import assert from "node:assert/strict";
import { test } from "node:test";
import { toOffer } from "../src/offer.ts";
import { GOOD, good, parse } from "./helpers.ts";

test("maps the draft to the cv-generator format", () => {
  const o = toOffer(parse(GOOD), 3);
  assert.equal(o.folder, "03 Northwind Freight");
  assert.equal(o.bullets.em[0], "Hiring, 1:1s, feedback and career growth.");
  assert.deepEqual(o.comp[0], ["People leadership", "hiring, 1:1s, feedback and career growth"]);
  assert.equal(o.letter.es, false);
  assert.equal(o.letter.paras.length, 4);
});

test("a Spanish letter", () => {
  const d = good();
  d.draft.letter.language = "es";
  assert.equal(toOffer(parse(d)).letter.es, true);
});

test("no draft throws", () => {
  assert.throws(() => toOffer(parse(good({ fit: "no", hard_filters_failed: ["Hybrid"], draft: null }))), /no draft/);
});
