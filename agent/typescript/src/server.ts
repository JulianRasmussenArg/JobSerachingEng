/**
 * The web page and the HTTP API around analyze(), so anyone can use the agent from a browser
 * and another app can call it, without holding a Claude API key. The key stays on the server.
 *
 *   GET  /          the web page (web/)
 *   GET  /api       what this service is, its endpoints and limits, as JSON
 *   GET  /health    liveness probe for the hosting platform
 *   POST /profile   a CV file (PDF, .docx, text or LinkedIn export ZIP) as the raw body -> a candidate
 *   POST /analyze   {"post": "...", "effort": "low" | "medium" | "high", "candidate": {...}, "draft_anyway": false}  (or the post as text/plain)
 *   POST /post      {"url": "https://..."} -> the text of the job post at that link
 *   POST /compare   {"posts": ["...", "..."], "candidate": {...}, "effort": "medium"} -> the posts ranked by fit, without drafts
 *   POST /mcp       the MCP server (mcp.ts): the same agent as a connector inside the visitor's own Claude
 *   GET  /download/<secret>  a PDF made through /mcp, for a few minutes
 *   POST /pdf       {"kind": "cv" | "letter", "analysis": {...}, "candidate": {...}, "date": "YYYY-MM-DD"} -> a PDF
 *
 * "draft_anyway": true asks for the drafts even when a hard filter fails. /pdf needs it too, to
 * print them. The verdict and every other check stay the same.
 *
 * "ask": true on /analyze lets the agent return questions about what the CV doesn't say.
 *
 * Without "candidate", /analyze, /compare and /pdf use the server's own candidate.
 *
 * Every Claude call costs money, so the server protects the key: an optional bearer token, a
 * per-client hourly limit on every call that reaches Claude, daily limits for the whole server
 * (one for analyses, one for reading CVs), and size limits. Work that doesn't reach Claude has its own, looser limit.
 *
 * Visitors send personal data, so nothing is stored (PDFs made through /mcp wait a few minutes in
 * memory, see downloads.ts), and the one log line per request never
 * has post text, CV text or an error message that could quote them.
 *
 * createApi() takes everything it needs as options, so tests run it with fakes.
 * src/serve.ts reads the options from environment variables and starts it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Incomplete, MODEL, Refused, type AnalysisResult, type Effort } from "./agent.ts";
import { check } from "./checks.ts";
import type { Compared } from "./compare.ts";
import { CvError, detect, type CvFile } from "./cv.ts";
import { Downloads } from "./downloads.ts";
import { Limiter } from "./limiter.ts";
import { LinkError, type LinkedPost } from "./link.ts";
import type { Imported } from "./linkedin.ts";
import { createMcp } from "./mcp.ts";
import { toOffer } from "./offer.ts";
import { cvPdf, DAY_PATTERN, letterPdf, pdfName } from "./pdf.ts";
import { parseCandidate, ProfileError, type CandidateFile } from "./profile.ts";
import { FitAnalysis } from "./schema.ts";
import { loadSite, SITE_HEADERS } from "./site.ts";
import { TooLong, visitorCandidate } from "./visitor.ts";

export type AnalyzeFn = (post: string, opts: { candidate: CandidateFile; effort: Effort; draftAnyway: boolean; ask: boolean }) => Promise<AnalysisResult>;

export type CompareFn = (posts: string[], opts: { candidate: CandidateFile; effort: Effort }) => Promise<Compared[]>;

export type ReadLinkFn = (url: string, opts: { maxChars: number }) => Promise<LinkedPost>;

export type ReadCvFn = (file: CvFile) => Promise<Imported>;

export interface ApiOptions {
  analyze: AnalyzeFn;
  /** Ranks several posts (compare.compare). */
  compare: CompareFn;
  /** Downloads a job post (link.readLink). */
  readLink: ReadLinkFn;
  /** Turns an uploaded CV into a profile (cv.read). */
  readCv: ReadCvFn;
  /** The server's own candidate, used when a request doesn't bring one. */
  candidate: CandidateFile;
  /** When set, POST /analyze needs "Authorization: Bearer <token>", and so do /profile and /pdf. */
  token?: string;
  /** Origins allowed to call from a browser. ["*"] allows any; [] (the default) sends no CORS headers. */
  allowedOrigins?: string[];
  /** Requests per client per hour that reach Claude. 0 turns the limit off. Default 10. */
  perClientPerHour?: number;
  /** Analyses per day for the whole server, to cap spend. 0 turns it off. Default 10. */
  perDay?: number;
  /** CVs read by Claude per day for the whole server. Far cheaper than an analysis, so counted apart. 0 turns it off. Default 10. */
  importsPerDay?: number;
  /** Requests per client per hour that don't reach Claude (PDFs, uploads). 0 turns it off. Default 120. */
  freePerClientPerHour?: number;
  /** Links read per client per hour. Its own limit, so the server isn't useful as a proxy. 0 turns it off. Default 30. */
  linksPerClientPerHour?: number;
  /** Links read through /mcp per hour, all users together (see mcp.ts). 0 turns it off. Default 120. */
  mcpLinksPerHour?: number;
  /** Applications printed through /mcp per hour, all users together. 0 turns it off. Default 60. */
  mcpApplicationsPerHour?: number;
  /** The address people reach this server at, for the download links /mcp gives. Default: the request's Host. */
  publicUrl?: string;
  /** Largest JSON or text body in bytes. Default 512 KB. */
  maxBodyBytes?: number;
  /** Largest CV upload in bytes. Default 5 MB. */
  maxUploadBytes?: number;
  /** Longest job post in characters. Default 20,000. */
  maxPostChars?: number;
  /** Longest candidate, as the text that goes into the prompt. Default 40,000 characters. */
  maxProfileChars?: number;
  /** Effort levels callers may ask for. Default low, medium, high (xhigh costs more). */
  efforts?: Effort[];
  /** Use the first X-Forwarded-For address as the client (only behind a proxy you trust). */
  trustProxy?: boolean;
  /** Where log lines go. Default console.log; pass () => {} to silence. */
  log?: (line: string) => void;
  /** Clock, for tests. */
  now?: () => number;
}

class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

/** Where a browser-based Claude would call /mcp from. */
const CLAUDE_ORIGINS = ["https://claude.ai", "https://claude.com"];
const DOWNLOAD = "/download/";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Posts in one comparison. */
export const MAX_COMPARED = 5;
/**
 * What a comparison takes from the limits, whatever the number of posts. Judging five posts
 * without drafts costs about as much as two full analyses, so the daily limit keeps its meaning.
 */
export const COMPARE_COST = 2;

/** The path for the log line. A download link is a secret, so its token stays out. */
function loggable(url = ""): string {
  const path = url.split("?")[0];
  return path.startsWith(DOWNLOAD) ? `${DOWNLOAD}...` : path;
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > max) throw new HttpError(413, `body too large (max ${max} bytes)`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, `body too large (max ${max} bytes)`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createApi(o: ApiOptions): Server {
  const now = o.now ?? Date.now;
  const log = o.log ?? ((line: string) => console.log(line));
  const origins = o.allowedOrigins ?? [];
  const maxBody = o.maxBodyBytes ?? 512 * 1024;
  const maxUpload = o.maxUploadBytes ?? 5 * 1024 * 1024;
  const maxPost = o.maxPostChars ?? 20_000;
  const maxProfile = o.maxProfileChars ?? 40_000;
  const efforts = o.efforts ?? ["low", "medium", "high"];
  const perClient = new Limiter(o.perClientPerHour ?? 10, HOUR, now);
  const perDay = new Limiter(o.perDay ?? 10, DAY, now);
  const importsPerDay = new Limiter(o.importsPerDay ?? 10, DAY, now);
  const free = new Limiter(o.freePerClientPerHour ?? 120, HOUR, now);
  const links = new Limiter(o.linksPerClientPerHour ?? 30, HOUR, now);
  const site = loadSite();
  const downloads = new Downloads({ now });
  const mcp = createMcp({
    readLink: o.readLink, downloads, maxPostChars: maxPost, maxProfileChars: maxProfile,
    linksPerHour: o.mcpLinksPerHour, applicationsPerHour: o.mcpApplicationsPerHour, log, now,
  });

  function clientOf(req: IncomingMessage): string {
    const fwd = req.headers["x-forwarded-for"];
    if (o.trustProxy && typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
    return req.socket.remoteAddress ?? "unknown";
  }

  function cors(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    if (!origin || origins.length === 0) return;
    if (origins.includes("*")) res.setHeader("Access-Control-Allow-Origin", "*");
    else if (origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    } else return;
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
    res.end(JSON.stringify(body, null, 2));
  }

  function authorize(req: IncomingMessage) {
    if (!o.token) return;
    const auth = req.headers.authorization ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!sameSecret(given, o.token)) throw new HttpError(401, "missing or wrong bearer token", { "WWW-Authenticate": "Bearer" });
  }

  const contentType = (req: IncomingMessage) => (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();

  function takeFree(req: IncomingMessage) {
    const wait = free.take(clientOf(req));
    if (wait) throw new HttpError(429, "too many requests from this client, try again later", { "Retry-After": String(wait) });
  }

  /** Counts work that reaches Claude (`n` analyses' worth) against the client's limit and a daily one. Returns a function that gives it back. */
  function takePaid(req: IncomingMessage, day: Limiter, usedUp: string, n = 1): () => void {
    const client = clientOf(req);
    const wait = perClient.take(client, n);
    if (wait) throw new HttpError(429, "too many requests from this client, try again later", { "Retry-After": String(wait) });
    const waitDay = day.take("all", n);
    if (waitDay) {
      perClient.refund(client, n);
      throw new HttpError(429, usedUp, { "Retry-After": String(waitDay) });
    }
    return () => { perClient.refund(client, n); day.refund("all", n); };
  }

  function parseObject(raw: Buffer): Record<string, unknown> {
    let data: unknown;
    try {
      data = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new HttpError(400, "body is not valid JSON");
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new HttpError(400, "body must be a JSON object");
    return data as Record<string, unknown>;
  }

  function flag(data: Record<string, unknown>, name: "draft_anyway" | "ask"): boolean {
    const v = data[name] ?? false;
    if (typeof v !== "boolean") throw new HttpError(400, `'${name}' must be true or false`);
    return v;
  }

  function effortOf(v: unknown): Effort {
    if (typeof v !== "string" || !efforts.includes(v as Effort)) throw new HttpError(400, `'effort' must be one of: ${efforts.join(", ")}`);
    return v as Effort;
  }

  function postOf(v: unknown, name: string): string {
    if (typeof v !== "string" || !v.trim()) throw new HttpError(400, `${name} must be the job post text`);
    if (v.length > maxPost) throw new HttpError(413, `post too long (max ${maxPost} characters)`);
    return v;
  }

  /** The visitor's candidate, or null when the request doesn't bring one. */
  function candidateOf(data: unknown): CandidateFile | null {
    if (data === undefined || data === null) return null;
    try {
      return visitorCandidate(data, maxProfile);
    } catch (e) {
      if (e instanceof ProfileError) throw new HttpError(e instanceof TooLong ? 413 : 400, e.message);
      throw e;
    }
  }

  async function profileRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    takeFree(req);
    // The type is only checked for being a plain upload. detect() looks at the content.
    if (contentType(req) !== "application/octet-stream")
      throw new HttpError(415, "send the file as the raw body, with Content-Type: application/octet-stream");
    const file = detect(await readBody(req, maxUpload));
    const refund = file.kind === "linkedin" ? () => {} : takePaid(req, importsPerDay,
      "the daily limit for reading CVs is used up: fill in the form by hand, use a LinkedIn export, or try again tomorrow"); // the ZIP is parsed in code, for free
    let imported: Imported;
    try {
      imported = await o.readCv(file);
    } catch (e) {
      if (e instanceof CvError && !e.spent) refund(); // rejected before the paid call
      if (e instanceof Anthropic.APIError && e.status) refund();
      throw e;
    }
    send(res, 200, { candidate: parseCandidate({ profile: imported.profile, skills: imported.skills }), source: file.kind });
  }

  async function analyzeRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    const type = contentType(req);
    if (type !== "application/json" && type !== "text/plain")
      throw new HttpError(415, "send application/json {\"post\": \"...\"} or the post as text/plain");
    const raw = await readBody(req, maxBody);
    const data: Record<string, unknown> = type === "application/json" ? parseObject(raw) : { post: raw.toString("utf8") };
    const post = postOf(data.post, "'post'");
    const effort = effortOf(data.effort ?? "high");
    const candidate = candidateOf(data.candidate) ?? o.candidate;
    const draftAnyway = flag(data, "draft_anyway");
    const ask = flag(data, "ask");
    const refund = takePaid(req, perDay, "the daily limit of this demo is used up, try again tomorrow");
    let r: AnalysisResult;
    try {
      r = await o.analyze(post, { candidate, effort, draftAnyway, ask });
    } catch (e) {
      if (e instanceof Anthropic.APIError && e.status) refund(); // an error status is never billed
      throw e;
    }
    send(res, 200, {
      analysis: r.analysis,
      issues: r.issues,
      ok: r.ok,
      questions: r.questions,
      // The draft in cv-generator format, ready for print_offer.py; only when every check held.
      offer: r.ok && r.analysis.draft ? toOffer(r.analysis) : null,
      model: r.model,
      usage: { input_tokens: r.inputTokens, output_tokens: r.outputTokens },
    });
  }

  async function postRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    if (contentType(req) !== "application/json") throw new HttpError(415, "send application/json {\"url\": \"https://...\"}");
    const { url } = parseObject(await readBody(req, maxBody));
    if (typeof url !== "string" || !url.trim() || url.length > 2000) throw new HttpError(400, "'url' must be the link to a job post");
    const wait = links.take(clientOf(req));
    if (wait) throw new HttpError(429, "too many links from this client: paste the text, or try again later", { "Retry-After": String(wait) });
    send(res, 200, await o.readLink(url.trim(), { maxChars: maxPost }));
  }

  async function compareRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    if (contentType(req) !== "application/json") throw new HttpError(415, "send application/json {\"posts\": [\"...\", \"...\"]}");
    const data = parseObject(await readBody(req, maxBody));
    if (!Array.isArray(data.posts) || data.posts.length < 2 || data.posts.length > MAX_COMPARED)
      throw new HttpError(400, `'posts' must be a list of 2 to ${MAX_COMPARED} job posts`);
    const posts = data.posts.map((p, i) => postOf(p, `'posts[${i}]'`));
    const effort = effortOf(data.effort ?? "medium");
    const candidate = candidateOf(data.candidate) ?? o.candidate;
    const refund = takePaid(req, perDay, `a comparison uses ${COMPARE_COST} of the day's analyses and there aren't enough left, try again tomorrow`, COMPARE_COST);
    const ranked = await o.compare(posts, { candidate, effort });
    if (ranked.every((r) => !r.result)) {
      if (ranked.every((r) => r.error instanceof Anthropic.APIError && r.error.status)) refund(); // nothing was billed
      throw ranked[0].error;
    }
    const done = ranked.flatMap((r) => r.result ?? []);
    for (const r of ranked) if (!r.result) log(`compare: one post failed: ${(r.error as Error)?.name ?? typeof r.error}`);
    send(res, 200, {
      // Best fit first. "index" is the post's position in the request.
      ranking: ranked.map(({ index, result, error }) => result
        ? { index, analysis: result.analysis, issues: result.issues }
        : { index, analysis: null, issues: [], error: error instanceof Refused ? "Claude declined to read this post" : "this post couldn't be checked, try it again on its own" }),
      model: done[0].model,
      usage: { input_tokens: done.reduce((n, r) => n + r.inputTokens, 0), output_tokens: done.reduce((n, r) => n + r.outputTokens, 0) },
    });
  }

  async function pdfRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    takeFree(req);
    if (contentType(req) !== "application/json") throw new HttpError(415, "send application/json");
    const data = parseObject(await readBody(req, maxBody));
    if (data.kind !== "cv" && data.kind !== "letter") throw new HttpError(400, "'kind' must be cv or letter");
    const day = data.date ?? new Date(now()).toISOString().slice(0, 10);
    if (typeof day !== "string" || !DAY_PATTERN.test(day)) throw new HttpError(400, "'date' must be YYYY-MM-DD");
    const parsed = FitAnalysis.safeParse(data.analysis);
    if (!parsed.success) throw new HttpError(400, "'analysis' must be the analysis that /analyze returned");
    const visitor = candidateOf(data.candidate);
    // The checks run again here, so no PDF leaves with a claim they would have stopped.
    if (!parsed.data.draft || check(parsed.data, visitor ?? o.candidate, { draftAnyway: flag(data, "draft_anyway") }).length)
      throw new HttpError(422, "there is no draft that passed every check, so there is nothing to print");

    // The server's own candidate is a real person: anyone can print this, so leave their contact details out.
    const profile = visitor?.profile ?? { ...o.candidate.profile, email: "", phone: "" };
    const offer = toOffer(parsed.data);
    const pdf = data.kind === "cv" ? await cvPdf(profile, offer) : await letterPdf(profile, offer, day);
    sendPdf(res, pdfName(data.kind, profile, offer), pdf);
  }

  function sendPdf(res: ServerResponse, name: string, pdf: Buffer, body = true) {
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdf.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="application.pdf"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`,
    });
    res.end(body ? pdf : undefined);
  }

  /** The MCP endpoint (mcp.ts). Its handler speaks the web's Request and Response, so this translates. */
  async function mcpRoute(req: IncomingMessage, res: ServerResponse) {
    // Asked for by the MCP specification. Claude calls from its servers, normally without an Origin.
    const origin = req.headers.origin;
    if (origin && !origins.includes("*") && !origins.includes(origin) && !CLAUDE_ORIGINS.includes(origin)) throw new HttpError(403, "origin not allowed");
    authorize(req);
    const base = o.publicUrl ?? `http://${req.headers.host}`;
    if (!URL.canParse("/mcp", base)) throw new HttpError(400, "bad Host header");
    const body = req.method === "POST" ? await readBody(req, maxBody) : undefined;
    const headers = new Headers();
    for (const name of ["accept", "content-type", ...Object.keys(req.headers).filter((h) => h.startsWith("mcp-"))]) {
      const v = req.headers[name];
      if (typeof v === "string") headers.set(name, v);
    }
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const answer = await mcp.fetch(new Request(new URL("/mcp", base), { method: req.method, headers, body: body && new Uint8Array(body), signal: gone.signal }));
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), "Cache-Control": "no-store" });
    if (!answer.body) return void res.end();
    for await (const chunk of answer.body) res.write(chunk);
    res.end();
  }

  function downloadRoute(req: IncomingMessage, res: ServerResponse, token: string) {
    const found = downloads.get(token);
    if (found) return sendPdf(res, found.name, found.pdf, req.method === "GET");
    // A person sees this one, in the browser.
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(req.method === "GET" ? `This link has expired. PDFs are erased ${downloads.minutes} minutes after they are made. Ask Claude to make them again.\n` : undefined);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    cors(req, res);
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (path === "/health" && req.method === "GET") return send(res, 200, { status: "ok" });
    const asset = site.get(path);
    if (asset && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { ...SITE_HEADERS, "Content-Type": asset.type, "Content-Length": asset.body.length });
      res.end(asset.body);
      return;
    }
    if (path === "/mcp") return mcpRoute(req, res);
    if (path.startsWith(DOWNLOAD) && (req.method === "GET" || req.method === "HEAD")) return downloadRoute(req, res, path.slice(DOWNLOAD.length));
    if (path === "/api" && req.method === "GET")
      return send(res, 200, {
        service: "jobagent",
        description: "Reads a job post, checks fit against one candidate profile with evidence, drafts a tailored CV and cover letter, and verifies the draft with deterministic checks.",
        candidate: o.candidate.profile.name,
        // So the page can say "Engineering Manager" where an answer cites the role key.
        roles: Object.fromEntries(o.candidate.profile.jobs.map((j) => [j.key, j.title])),
        model: MODEL,
        token_required: Boolean(o.token),
        limits: { post_chars: maxPost, upload_bytes: maxUpload },
        compare: { max_posts: MAX_COMPARED, cost: COMPARE_COST },
        analyses: { per_day: o.perDay ?? 10, left_today: perDay.left("all") },
        endpoints: {
          "GET /": "the web page",
          "POST /profile": { body: "a CV: PDF, .docx, text or LinkedIn export ZIP" },
          "POST /analyze": { body: { post: "job post text", effort: efforts.join(" | "), candidate: "optional, the candidate from /profile", draft_anyway: "optional, true to get drafts when a hard filter fails", ask: "optional, true to get questions about what the CV doesn't say" } },
          "POST /post": { body: { url: "link to a job post; returns its text" } },
          "POST /compare": { body: { posts: `2 to ${MAX_COMPARED} job posts`, effort: "as in /analyze, default medium", candidate: "optional" } },
          "POST /pdf": { body: { kind: "cv | letter", analysis: "from /analyze", candidate: "optional", date: "optional, YYYY-MM-DD", draft_anyway: "as sent to /analyze" } },
          "POST /mcp": "MCP server (Streamable HTTP): add this address to Claude as a custom connector",
          "GET /health": {},
        },
        source: "https://github.com/JulianRasmussenArg/JobSerachingEng/tree/main/agent",
      });
    const post = { "/profile": profileRoute, "/analyze": analyzeRoute, "/post": postRoute, "/compare": compareRoute, "/pdf": pdfRoute }[path];
    if (post) {
      if (req.method !== "POST") throw new HttpError(405, "use POST", { Allow: "POST, OPTIONS" });
      return post(req, res);
    }
    throw new HttpError(404, "not found");
  }

  return createServer((req, res) => {
    const start = now();
    handle(req, res)
      .catch((e: unknown) => {
        if (e instanceof HttpError) return send(res, e.status, { error: e.message }, e.headers);
        if (e instanceof LinkError) return send(res, 422, { error: e.message });
        if (e instanceof CvError) return send(res, 422, { error: e.message });
        if (e instanceof Refused) return send(res, 422, { error: "Claude declined to read this text", detail: e.message });
        if (e instanceof Incomplete) return send(res, 502, { error: "Claude's answer was incomplete, try again" });
        if (e instanceof Anthropic.APIError) {
          // An error from the Claude API: don't pass its details (or a key problem) to the caller.
          log(`claude api error ${e.status ?? "connection"}: ${e.message}`);
          const busy = e.status === 429 || e.status === 529;
          return send(res, busy ? 503 : 502, { error: "the Claude API call failed, try again later" });
        }
        // An SDK error that isn't an API error means the answer couldn't be parsed.
        if (e instanceof Anthropic.AnthropicError) {
          log("claude answer could not be parsed");
          return send(res, 502, { error: "Claude's answer was incomplete, try again" });
        }
        // The message can quote the input (a JSON or validation error does), so log only where it happened.
        const at = (e as Error)?.stack?.split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 5).join("\n") ?? "";
        log(`error: ${(e as Error)?.name ?? typeof e}\n${at}`);
        return send(res, 500, { error: "internal error" });
      })
      .finally(() => log(`${req.method} ${loggable(req.url)} ${res.statusCode} ${now() - start}ms`));
  });
}
