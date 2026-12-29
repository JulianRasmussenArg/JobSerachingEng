import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { isPublicAddress, LinkError, readLink, type LinkOptions } from "../src/link.ts";

const LONG = "We build shipment tracking APIs for carriers. ".repeat(10);
const servers: { close: () => void; closeAllConnections: () => void }[] = [];
after(() => servers.forEach((s) => { s.closeAllConnections(); s.close(); }));

async function serve(handler: RequestListener): Promise<string> {
  const s = createServer(handler);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
/** Lets the test server through and nothing else is relaxed. */
const local: LinkOptions = { allowAddress: (a) => a === "127.0.0.1", allowPort: () => true };
const page = (body: string, headers: Record<string, string> = {}): RequestListener => (_, res) => { res.writeHead(200, { "Content-Type": "text/html", ...headers }); res.end(body); };
const fails = (link: string, message: RegExp, o: LinkOptions = local) => assert.rejects(readLink(link, o), (e: Error) => e instanceof LinkError && message.test(e.message));

describe("isPublicAddress", () => {
  test("public addresses", () => {
    for (const a of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700::1111", "2a00:1450::1"]) assert.equal(isPublicAddress(a), true, a);
  });
  test("private, loopback, link-local, metadata, mapped, tunneled and reserved addresses", () => {
    for (const a of ["127.0.0.1", "127.9.9.9", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
      "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8",
      "64:ff9b::7f00:1", "2002:7f00:1::", "2001::1", "2001:db8::1", "localhost", ""]) assert.equal(isPublicAddress(a), false, a);
  });
});

describe("links that are refused", () => {
  const never: LinkOptions = { resolve: (() => { throw new Error("must not look it up"); }) as never };
  test("before any connection", async () => {
    for (const link of ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "https://example.com:8443/", "http://example.com:22/"])
      await fails(link, /can't be reached/, never);
    await fails("ftp://example.com/", /must start with/, never);
    await fails("file:///etc/passwd", /must start with/, never);
    await fails("https://me:pw@example.com/", /password/, never);
    await fails("not a link", /valid link/, never);
    for (const link of ["https://www.linkedin.com/jobs/view/1", "https://LinkedIn.com./x", "https://lnkd.in/x"]) await fails(link, /LinkedIn doesn't allow/, never);
  });
  test("names that lead to a private address, even if another of their addresses is public", async () => {
    await fails("http://localhost/", /can't be reached/, {});
    const both = ((_h: string, _o: unknown, cb: Function) => cb(null, [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }])) as never;
    await fails("http://jobs.example/", /can't be reached/, { resolve: both });
  });
  test("a redirect goes through the same checks", async () => {
    let inside = 0;
    const secret = await serve((_, res) => { inside++; res.end(LONG); });
    const port = new URL(secret).port;
    const to = async (location: string, o = local) => fails(await serve((_, res) => res.writeHead(302, { Location: location }).end()), /can't be reached|must start with|LinkedIn/, o);
    await to("http://169.254.169.254/");
    await to(`http://[::1]:${port}/`);
    await to("file:///etc/passwd");
    await to("https://www.linkedin.com/jobs/view/1");
    await to("http://");
    assert.equal(inside, 0);
  });
});

describe("reading", () => {
  test("connects to the address that was checked, with no cookies, following redirects", async () => {
    let seen: any;
    const url = await serve((req, res) => {
      if (req.url === "/old") return void res.writeHead(301, { Location: "/job", "Set-Cookie": "a=1" }).end();
      seen = req;
      page(`<title>Dev</title><p>${LONG}</p>`)(req, res);
    });
    const resolve = ((_h: string, _o: unknown, cb: Function) => cb(null, [{ address: "127.0.0.1", family: 4 }])) as never;
    const r = await readLink(`http://jobs.example:${new URL(url).port}/old`, { ...local, resolve });
    assert.deepEqual(r, { text: `Dev\n\n${LONG.trim()}`, source: "page", truncated: false });
    assert.match(seen.headers.host, /^jobs\.example/);
    assert.equal(seen.headers.cookie, undefined);
  });
  test("prefers the page's own job data", async () => {
    const data = JSON.stringify({ "@type": "JobPosting", title: "Dev", description: `<p>${LONG}</p>` });
    const r = await readLink(await serve(page(`<p>Menu, other jobs</p><script type="application/ld+json">${data}</script>`)), local);
    assert.equal(r.source, "job");
    assert.equal(r.text, `Dev\n\n${LONG.trim()}`);
  });
  test("compressed pages, other charsets and plain text", async () => {
    const gz = await serve((_, res) => { res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" }); res.end(gzipSync(`<p>${LONG}</p>`)); });
    assert.ok((await readLink(gz, local)).text.includes("shipment"));
    const latin = await serve((_, res) => { res.writeHead(200, { "Content-Type": "text/html; charset=ISO-8859-1" }); res.end(Buffer.from(`<p>Búsqueda ${LONG}</p>`, "latin1")); });
    assert.ok((await readLink(latin, local)).text.includes("Búsqueda"));
    const text = await serve(page(`a <b> c ${LONG}`, { "Content-Type": "text/plain" }));
    assert.ok((await readLink(text, local)).text.startsWith("a <b> c"));
  });
  test("a long page is cut, and says so", async () => {
    const r = await readLink(await serve(page(`<p>${LONG}</p>`)), { ...local, maxChars: 250 });
    assert.deepEqual([r.text.length, r.truncated], [250, true]);
  });
  test("limits: size, decompressed size, time and redirects", async () => {
    await fails(await serve(page("x".repeat(5000))), /too large/, { ...local, maxBytes: 1000 });
    const bomb = await serve((_, res) => { res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" }); res.end(gzipSync("x".repeat(1_000_000))); });
    await fails(bomb, /too large/, { ...local, maxBytes: 10_000 });
    await fails(await serve(() => {}), /too long to answer/, { ...local, timeoutMs: 100 });
    await fails(await serve((_, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.write("<p>slow"); }), /too long to answer/, { ...local, timeoutMs: 100 });
    await fails(await serve((_, res) => res.writeHead(302, { Location: "/" }).end()), /redirects too many/);
  });
  test("says what to do when the page can't be used", async () => {
    const status = (n: number) => serve((_, res) => res.writeHead(n).end());
    await fails(await status(403), /doesn't let the agent.*paste/);
    await fails(await status(999), /doesn't let the agent/);
    await fails(await status(404), /may be closed/);
    await fails(await status(500), /error \(500\)/);
    await fails(await serve(page("<div id=root></div><script src=app.js></script>")), /almost no text/);
    await fails(await serve(page(LONG, { "Content-Type": "application/pdf" })), /isn't a web page/);
    await fails(await serve(page("not gzip", { "Content-Encoding": "gzip" })), /can't be reached/);
    await fails(await serve(page(LONG, { "Content-Encoding": "zstd" })), /can't be read/);
    await fails(await serve((req) => req.socket.destroy()), /can't be reached/);
  });
});
