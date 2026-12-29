import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Downloads } from "../src/downloads.ts";

const file = (size: number) => ({ name: "cv.pdf", pdf: Buffer.alloc(size) });

test("a link is long, random and works more than once", () => {
  const d = new Downloads();
  const a = d.add(file(10)), b = d.add(file(10));
  assert.match(a, /^[\w-]{32}$/);
  assert.notEqual(a, b);
  assert.equal(d.get(a)!.pdf.length, 10);
  assert.ok(d.get(a));
  assert.equal(d.get("nope"), null);
});

test("files are erased when their time is up, even if nobody asks", async () => {
  const d = new Downloads({ ttlMs: 20, now: () => 0 }); // a stopped clock, so only the timer can erase it
  const token = d.add(file(10));
  assert.ok(d.get(token));
  await sleep(60);
  assert.equal(d.get(token), null);
});

test("when memory is short the oldest goes first, and the newest always stays", () => {
  const d = new Downloads({ maxBytes: 100 });
  const [a, b, c] = [d.add(file(40)), d.add(file(40)), d.add(file(40))];
  assert.deepEqual([a, b, c].map((t) => Boolean(d.get(t))), [false, true, true]);
  const big = d.add(file(500));
  assert.deepEqual([b, c, big].map((t) => Boolean(d.get(t))), [false, false, true]);
});
