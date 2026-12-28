/**
 * The web page and the HTTP API around analyze(), so anyone can use the agent from a browser
 * and another app can call it, without holding a Claude API key. The key stays on the server.
 *
 *   GET  /          the web page (web/)
 *   GET  /api       what this service is, its endpoints and limits, as JSON
 *   GET  /health    liveness probe for the hosting platform
 *   POST /profile   a CV file (PDF, .docx, text or LinkedIn export ZIP) as the raw body -> a candidate
 *   POST /analyze   {"post": "...", "effort": "low" | "medium" | "high", "candidate": {...}, "draft_anyway": false}  (or the post as text/plain)
 *   POST /pdf       {"kind": "cv" | "letter", "analysis": {...}, "candidate": {...}, "date": "YYYY-MM-DD"} -> a PDF
 *
 * "draft_anyway": true asks for the drafts even when a hard filter fails. /pdf needs it too, to
 * print them. The verdict and every other check stay the same.
 *
 * Without "candidate", /analyze and /pdf use the server's own candidate.
 *
 * Every Claude call costs money, so the server protects the key: an optional bearer token, a
 * per-client hourly limit on every call that reaches Claude, daily limits for the whole server
 * (one for analyses, one for reading CVs), and size limits. Work that doesn't reach Claude has its own, looser limit.
 *
 * Visitors send personal data, so nothing is stored, and the one log line per request never
 * has post text, CV text or an error message that could quote them.
 *
 * createApi() takes everything it needs as options, so tests run it with fakes.
 * src/serve.ts reads the options from environment variables and starts it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Incomplete, MODEL, Refused, type AnalysisResult, type Effort } from "./agent.ts";
import { profileText } from "./candidate.ts";
import { check } from "./checks.ts";
import { CvError, detect, type CvFile } from "./cv.ts";
import type { Imported } from "./linkedin.ts";
import { toOffer } from "./offer.ts";
import { cvPdf, letterPdf } from "./pdf.ts";
import { parseCandidate, ProfileError, type CandidateFile } from "./profile.ts";
import { FitAnalysis } from "./schema.ts";
import { loadSite, SITE_HEADERS } from "./site.ts";

export type AnalyzeFn = (post: string, opts: { candidate: CandidateFile; effort: Effort; draftAnyway: boolean }) => Promise<AnalysisResult>;

export type ReadCvFn = (file: CvFile) => Promise<Imported>;

export interface ApiOptions {
  analyze: AnalyzeFn;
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
  /** Largest JSON or text body in bytes. Default 256 KB. */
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

/** Each technology becomes a check run over the whole draft, so a visitor's list needs a cap. */
const MAX_NOT_IN_PROFILE = 200;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Fixed-window counters: simple, in memory, enough for one small instance. */
class Limiter {
  private windows = new Map<string, { start: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  constructor(limit: number, windowMs: number, now: () => number) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Counts one request; returns seconds to wait when over the limit, else 0. */
  take(key: string): number {
    if (this.limit <= 0) return 0;
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
      if (this.windows.size > 10_000) this.prune(t);
    }
    if (w.count >= this.limit) return Math.ceil((w.start + this.windowMs - t) / 1000);
    w.count++;
    return 0;
  }

  /** Requests left in the current window, or null without a limit. */
  left(key: string): number | null {
    if (this.limit <= 0) return null;
    const w = this.windows.get(key);
    return !w || this.now() - w.start >= this.windowMs ? this.limit : this.limit - w.count;
  }

  /** Gives back a request that failed before reaching Claude. */
  refund(key: string) {
    const w = this.windows.get(key);
    if (w && w.count > 0) w.count--;
  }

  private prune(t: number) {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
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
  const maxBody = o.maxBodyBytes ?? 256 * 1024;
  const maxUpload = o.maxUploadBytes ?? 5 * 1024 * 1024;
  const maxPost = o.maxPostChars ?? 20_000;
  const maxProfile = o.maxProfileChars ?? 40_000;
  const efforts = o.efforts ?? ["low", "medium", "high"];
  const perClient = new Limiter(o.perClientPerHour ?? 10, HOUR, now);
  const perDay = new Limiter(o.perDay ?? 10, DAY, now);
  const importsPerDay = new Limiter(o.importsPerDay ?? 10, DAY, now);
  const free = new Limiter(o.freePerClientPerHour ?? 120, HOUR, now);
  const site = loadSite();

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

  /** Counts one Claude call against the client's limit and a daily one. Returns a function that gives it back. */
  function takePaid(req: IncomingMessage, day: Limiter, usedUp: string): () => void {
    const client = clientOf(req);
    const wait = perClient.take(client);
    if (wait) throw new HttpError(429, "too many requests from this client, try again later", { "Retry-After": String(wait) });
    const waitDay = day.take("all");
    if (waitDay) {
      perClient.refund(client);
      throw new HttpError(429, usedUp, { "Retry-After": String(waitDay) });
    }
    return () => { perClient.refund(client); day.refund("all"); };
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

  function draftAnywayOf(data: Record<string, unknown>): boolean {
    const v = data.draft_anyway ?? false;
    if (typeof v !== "boolean") throw new HttpError(400, "'draft_anyway' must be true or false");
    return v;
  }

  /** The visitor's candidate, or null when the request doesn't bring one. */
  function visitorCandidate(data: unknown): CandidateFile | null {
    if (data === undefined || data === null) return null;
    let c: CandidateFile;
    try {
      c = parseCandidate(data);
    } catch (e) {
      if (e instanceof ProfileError) throw new HttpError(400, `'candidate' is not valid: ${e.message.slice(0, 500)}`);
      throw e;
    }
    if (!c.profile.jobs.length) throw new HttpError(400, "'candidate' needs at least one job");
    if (!c.criteria.hire_from.trim()) throw new HttpError(400, "'candidate' needs criteria.hire_from, the country to be hired from");
    if (c.not_in_profile.length > MAX_NOT_IN_PROFILE) throw new HttpError(400, `not_in_profile has too many entries (max ${MAX_NOT_IN_PROFILE})`);
    if (profileText(c).length + JSON.stringify(c.criteria).length > maxProfile)
      throw new HttpError(413, `'candidate' is too long (max ${maxProfile} characters)`);
    return c;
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
    const data = type === "application/json" ? parseObject(raw) : { post: raw.toString("utf8") };
    const { post, effort = "high" } = data as { post?: unknown; effort?: unknown };
    if (typeof post !== "string" || !post.trim()) throw new HttpError(400, "'post' must be the job post text");
    if (post.length > maxPost) throw new HttpError(413, `post too long (max ${maxPost} characters)`);
    if (typeof effort !== "string" || !efforts.includes(effort as Effort))
      throw new HttpError(400, `'effort' must be one of: ${efforts.join(", ")}`);
    const candidate = visitorCandidate((data as { candidate?: unknown }).candidate) ?? o.candidate;

    const draftAnyway = draftAnywayOf(data);
    const refund = takePaid(req, perDay, "the daily limit of this demo is used up, try again tomorrow");
    let r: AnalysisResult;
    try {
      r = await o.analyze(post, { candidate, effort: effort as Effort, draftAnyway });
    } catch (e) {
      if (e instanceof Anthropic.APIError && e.status) refund(); // an error status is never billed
      throw e;
    }
    send(res, 200, {
      analysis: r.analysis,
      issues: r.issues,
      ok: r.ok,
      // The draft in cv-generator format, ready for print_offer.py; only when every check held.
      offer: r.ok && r.analysis.draft ? toOffer(r.analysis) : null,
      model: r.model,
      usage: { input_tokens: r.inputTokens, output_tokens: r.outputTokens },
    });
  }

  async function pdfRoute(req: IncomingMessage, res: ServerResponse) {
    authorize(req);
    takeFree(req);
    if (contentType(req) !== "application/json") throw new HttpError(415, "send application/json");
    const data = parseObject(await readBody(req, maxBody));
    if (data.kind !== "cv" && data.kind !== "letter") throw new HttpError(400, "'kind' must be cv or letter");
    const day = data.date ?? new Date(now()).toISOString().slice(0, 10);
    if (typeof day !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) throw new HttpError(400, "'date' must be YYYY-MM-DD");
    const parsed = FitAnalysis.safeParse(data.analysis);
    if (!parsed.success) throw new HttpError(400, "'analysis' must be the analysis that /analyze returned");
    const visitor = visitorCandidate(data.candidate);
    // The checks run again here, so no PDF leaves with a claim they would have stopped.
    if (!parsed.data.draft || check(parsed.data, visitor ?? o.candidate, { draftAnyway: draftAnywayOf(data) }).length)
      throw new HttpError(422, "there is no draft that passed every check, so there is nothing to print");

    // The server's own candidate is a real person: anyone can print this, so leave their contact details out.
    const profile = visitor?.profile ?? { ...o.candidate.profile, email: "", phone: "" };
    const offer = toOffer(parsed.data);
    const pdf = data.kind === "cv" ? await cvPdf(profile, offer) : await letterPdf(profile, offer, day);
    const name = `${profile.name} - ${data.kind === "cv" ? "CV" : "Cover letter"} (${offer.role}, ${offer.company})`
      .toWellFormed().replace(/[\u0000-\u001f\u007f"*/:<>?\\|]/g, " ").replace(/\s+/g, " ").slice(0, 150).trim() + ".pdf";
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdf.length,
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${data.kind}.pdf"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`,
    });
    res.end(pdf);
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
        analyses: { per_day: o.perDay ?? 10, left_today: perDay.left("all") },
        endpoints: {
          "GET /": "the web page",
          "POST /profile": { body: "a CV: PDF, .docx, text or LinkedIn export ZIP" },
          "POST /analyze": { body: { post: "job post text", effort: efforts.join(" | "), candidate: "optional, the candidate from /profile", draft_anyway: "optional, true to get drafts when a hard filter fails" } },
          "POST /pdf": { body: { kind: "cv | letter", analysis: "from /analyze", candidate: "optional", date: "optional, YYYY-MM-DD", draft_anyway: "as sent to /analyze" } },
          "GET /health": {},
        },
        source: "https://github.com/JulianRasmussenArg/JobSerachingEng/tree/main/agent",
      });
    const post = { "/profile": profileRoute, "/analyze": analyzeRoute, "/pdf": pdfRoute }[path];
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
      .finally(() => log(`${req.method} ${(req.url ?? "").split("?")[0]} ${res.statusCode} ${now() - start}ms`));
  });
}
