/**
 * Reads a job post from a link, so nobody has to copy and paste it. No model call: the page is
 * downloaded and turned into text in code.
 *
 * Anyone can type the link and this server downloads it, which is the setup for server-side
 * request forgery (a link that makes the server talk to its own network). So:
 *
 *   - only http and https, on their usual ports, without a user or password in the link
 *   - the host's addresses are checked by the same lookup the connection uses, so a name can't
 *     pass the check with one address and connect to another (DNS rebinding)
 *   - every redirect goes through the same checks
 *   - time, size (after decompression), redirects and content type are limited
 *   - no cookies or credentials are sent, and the caller gets text, never the raw response
 *
 * The text is still somebody else's: it reaches Claude as data, inside <job_post>.
 */
import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { jobPosting, parseHtml } from "./html.ts";

/** The link can't be read. The message is safe to show to whoever sent it. */
export class LinkError extends Error {}

export interface LinkedPost {
  text: string;
  /** "job": the page describes the job in a standard format (schema.org JobPosting). "page": all the text of the page. */
  source: "job" | "page";
  /** True when the text was longer than maxChars and the end was left out. */
  truncated: boolean;
}

export interface LinkOptions {
  /** Longest text returned. Default 20,000 characters. */
  maxChars?: number;
  /** Largest page in bytes, once decompressed. Default 3 MB. */
  maxBytes?: number;
  /** For the whole read, redirects included. Default 10 seconds. */
  timeoutMs?: number;
  /** Which addresses and ports may be reached. Replaced only in tests, which run on localhost. */
  allowAddress?: (address: string) => boolean;
  allowPort?: (port: string) => boolean;
  /** Name resolution. Replaced only in tests. */
  resolve?: typeof dnsLookup;
}

const MAX_REDIRECTS = 4;
/** Shorter than this isn't a job post: a login page, or a page that builds its text with JavaScript. */
const MIN_CHARS = 200;
const PASTE = "paste the text of the post instead";

/** Sites that forbid automated reading in their terms. */
const OFF_LIMITS = ["linkedin.com", "lnkd.in"];

// Ranges that are not the public internet (IANA special-purpose registries).
const special = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) special.addSubnet(net, bits, "ipv4");
// Inside 2000::/3: protocol assignments (Teredo among them), documentation, and 6to4, which can carry a private IPv4 address.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) special.addSubnet(net, bits, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

/** True only for addresses on the public internet. IPv6 is an allow list, so mapped IPv4, loopback, link-local and private ranges are all out. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !special.check(address, "ipv4");
  if (kind === 6) return globalV6.check(address, "ipv6") && !special.check(address, "ipv6");
  return false;
}

// One message for every address that isn't allowed, so the answer doesn't map the network.
const notPublic = () => new LinkError(`that link can't be reached: check it, or ${PASTE}`);

function checkUrl(url: URL, o: LinkOptions) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new LinkError("the link must start with http:// or https://");
  if (url.username || url.password) throw new LinkError("the link can't have a user or password in it");
  const portOk = o.allowPort ?? ((p: string) => p === ""); // URL leaves the default port empty
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // The connection doesn't look up a literal address, so it is checked here.
  if (!portOk(url.port) || (isIP(host) && !(o.allowAddress ?? isPublicAddress)(host))) throw notPublic();
  const name = host.toLowerCase().replace(/\.$/, "");
  if (OFF_LIMITS.some((d) => name === d || name.endsWith(`.${d}`)))
    throw new LinkError(`LinkedIn doesn't allow automated reading: ${PASTE}`);
}

/** The lookup the connection itself uses. It fails if any address of the name isn't public. */
function guardedLookup(o: LinkOptions): LookupFunction {
  const allow = o.allowAddress ?? isPublicAddress;
  const resolve = o.resolve ?? dnsLookup;
  return (host, options, done) => {
    resolve(host, { all: true, family: options.family, hints: options.hints }, (err, found) => {
      if (err || !found.length || !found.every((a) => allow(a.address))) return done(notPublic(), "", 0);
      if (options.all) return done(null, found);
      done(null, found[0].address, found[0].family);
    });
  };
}

function get(url: URL, o: LinkOptions, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    request(url, {
      agent: false, // a fresh connection each time, so none skips the lookup
      lookup: guardedLookup(o),
      signal,
      headers: {
        Accept: "text/html, text/plain;q=0.8",
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en, es;q=0.8, *;q=0.5",
        "User-Agent": "Mozilla/5.0 (compatible; jobagent/1.0)",
      },
    }, resolve).on("error", reject).end();
  });
}

async function readAll(res: IncomingMessage, max: number): Promise<Buffer> {
  const encoding = (res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  let body: Readable = res;
  if (encoding !== "identity") {
    const unzip = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress }[encoding];
    if (!unzip) throw new LinkError(`the page can't be read: ${PASTE}`);
    body = pipeline(res, unzip(), () => {}); // an error destroys the output, so the loop below throws it
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > max) throw new LinkError(`the page is too large: ${PASTE}`); // leaving the loop closes the connection
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decode(body: Buffer, contentType: string): string {
  const declared = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1];
  try {
    return new TextDecoder(declared ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body); // a charset that doesn't exist
  }
}

function checkStatus(status: number) {
  if (status >= 200 && status < 300) return;
  if (status === 404 || status === 410) throw new LinkError("there is no page at that link: the post may be closed");
  if ([401, 403, 407, 429, 451, 999].includes(status)) throw new LinkError(`that site doesn't let the agent read the page: ${PASTE}`);
  throw new LinkError(`that site answered with an error (${status}): try again, or ${PASTE}`);
}

/** Downloads a job post and returns its text. Every failure the visitor can act on is a LinkError. */
export async function readLink(link: string, o: LinkOptions = {}): Promise<LinkedPost> {
  if (!URL.canParse(link)) throw new LinkError("that isn't a valid link");
  let url = new URL(link);
  const signal = AbortSignal.timeout(o.timeoutMs ?? 10_000);
  let body: Buffer, type: string;
  try {
    let res: IncomingMessage;
    for (let hops = 0; ; hops++) {
      checkUrl(url, o);
      res = await get(url, o, signal);
      const next = res.headers.location;
      if (![301, 302, 303, 307, 308].includes(res.statusCode!) || !next) break;
      res.destroy();
      if (hops === MAX_REDIRECTS) throw new LinkError(`the link redirects too many times: ${PASTE}`);
      if (!URL.canParse(next, url)) throw notPublic();
      url = new URL(next, url);
    }
    type = res.headers["content-type"] ?? "text/html";
    try {
      checkStatus(res.statusCode!);
      if (!/^\s*(text\/(html|plain)|application\/xhtml\+xml)\b/i.test(type)) throw new LinkError(`the link isn't a web page: ${PASTE}`);
      body = await readAll(res, o.maxBytes ?? 3 * 1024 * 1024);
    } finally {
      res.destroy();
    }
  } catch (e) {
    if (e instanceof LinkError) throw e;
    if (signal.aborted) throw new LinkError(`the page took too long to answer: try again, or ${PASTE}`);
    throw notPublic(); // connection, TLS or decompression errors
  }

  const raw = decode(body, type);
  let text = raw.trim(), source: LinkedPost["source"] = "page";
  if (!/^\s*text\/plain/i.test(type)) {
    const page = parseHtml(raw);
    const job = jobPosting(page.jsonLd);
    source = job ? "job" : "page";
    text = job ?? (page.text.includes(page.title) ? page.text : `${page.title}\n\n${page.text}`);
  }
  if (text.length < MIN_CHARS) throw new LinkError(`the page has almost no text, so it may need a login or JavaScript: ${PASTE}`);
  const max = o.maxChars ?? 20_000;
  return { text: text.slice(0, max).toWellFormed(), source, truncated: text.length > max };
}
