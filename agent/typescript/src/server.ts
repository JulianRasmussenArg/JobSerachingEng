/**
 * HTTP API around analyze(), so a web page or another app can use the agent without holding
 * a Claude API key. The key stays on the server (ANTHROPIC_API_KEY); callers send a job post
 * and get the fit analysis, the check results and the draft in cv-generator format.
 *
 *   GET  /          what this service is and its endpoints
 *   GET  /health    liveness probe for the hosting platform
 *   POST /analyze   {"post": "...", "effort": "low" | "medium" | "high"}  (or the post as text/plain)
 *
 * Every Claude call costs money, so the server protects the key: an optional bearer token, a
 * per-client hourly limit, a global daily limit, a body size limit and a post length limit.
 * It logs one line per request and never logs post text.
 *
 * createApi() takes everything it needs as options, so tests run it with a fake analyze().
 * src/serve.ts reads the options from environment variables and starts it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { MODEL, Refused, type AnalysisResult, type Effort } from "./agent.ts";
import { toOffer } from "./offer.ts";
import type { CandidateFile } from "./profile.ts";

export type AnalyzeFn = (post: string, opts: { candidate: CandidateFile; effort: Effort }) => Promise<AnalysisResult>;

export interface ApiOptions {
  analyze: AnalyzeFn;
  candidate: CandidateFile;
  /** When set, POST /analyze needs "Authorization: Bearer <token>". */
  token?: string;
  /** Origins allowed to call from a browser. ["*"] allows any; [] (the default) sends no CORS headers. */
  allowedOrigins?: string[];
  /** Requests per client per hour on /analyze. 0 turns the limit off. Default 10. */
  perClientPerHour?: number;
  /** Requests per day on /analyze for the whole server, to cap spend. 0 turns it off. Default 100. */
  perDay?: number;
  /** Largest request body in bytes. Default 64 KB. */
  maxBodyBytes?: number;
  /** Longest job post in characters. Default 20,000. */
  maxPostChars?: number;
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

async function readBody(req: IncomingMessage, max: number): Promise<string> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > max) throw new HttpError(413, `body too large (max ${max} bytes)`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, `body too large (max ${max} bytes)`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createApi(o: ApiOptions): Server {
  const now = o.now ?? Date.now;
  const log = o.log ?? ((line: string) => console.log(line));
  const origins = o.allowedOrigins ?? [];
  const maxBody = o.maxBodyBytes ?? 64 * 1024;
  const maxPost = o.maxPostChars ?? 20_000;
  const efforts = o.efforts ?? ["low", "medium", "high"];
  const perClient = new Limiter(o.perClientPerHour ?? 10, HOUR, now);
  const perDay = new Limiter(o.perDay ?? 100, DAY, now);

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

  async function analyzeRoute(req: IncomingMessage, res: ServerResponse) {
    if (o.token) {
      const auth = req.headers.authorization ?? "";
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!sameSecret(given, o.token)) throw new HttpError(401, "missing or wrong bearer token", { "WWW-Authenticate": "Bearer" });
    }
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json" && type !== "text/plain")
      throw new HttpError(415, "send application/json {\"post\": \"...\"} or the post as text/plain");
    const raw = await readBody(req, maxBody);

    let post: unknown = raw;
    let effort: unknown = "high";
    if (type === "application/json") {
      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new HttpError(400, "body is not valid JSON");
      }
      if (typeof data !== "object" || data === null || Array.isArray(data)) throw new HttpError(400, "body must be a JSON object");
      post = data.post;
      effort = data.effort ?? "high";
    }
    if (typeof post !== "string" || !post.trim()) throw new HttpError(400, "'post' must be the job post text");
    if (post.length > maxPost) throw new HttpError(413, `post too long (max ${maxPost} characters)`);
    if (typeof effort !== "string" || !efforts.includes(effort as Effort))
      throw new HttpError(400, `'effort' must be one of: ${efforts.join(", ")}`);

    const client = clientOf(req);
    const wait = perClient.take(client);
    if (wait) throw new HttpError(429, "too many requests from this client, try again later", { "Retry-After": String(wait) });
    const waitDay = perDay.take("all");
    if (waitDay) {
      perClient.refund(client);
      throw new HttpError(429, "the daily limit of this demo is used up, try again tomorrow", { "Retry-After": String(waitDay) });
    }

    const r = await o.analyze(post, { candidate: o.candidate, effort: effort as Effort });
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

  async function handle(req: IncomingMessage, res: ServerResponse) {
    cors(req, res);
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (path === "/health" && req.method === "GET") return send(res, 200, { status: "ok" });
    if (path === "/" && req.method === "GET")
      return send(res, 200, {
        service: "jobagent",
        description: "Reads a job post, checks fit against one candidate profile with evidence, drafts a tailored CV and cover letter, and verifies the draft with deterministic checks.",
        candidate: o.candidate.profile.name,
        model: MODEL,
        endpoints: { "POST /analyze": { body: { post: "job post text", effort: efforts.join(" | ") } }, "GET /health": {} },
        source: "https://github.com/JulianRasmussenArg/JobSerachingEng/tree/main/agent",
      });
    if (path === "/analyze") {
      if (req.method !== "POST") throw new HttpError(405, "use POST", { Allow: "POST, OPTIONS" });
      return analyzeRoute(req, res);
    }
    throw new HttpError(404, "not found");
  }

  return createServer((req, res) => {
    const start = now();
    handle(req, res)
      .catch((e: unknown) => {
        if (e instanceof HttpError) return send(res, e.status, { error: e.message }, e.headers);
        if (e instanceof Refused) return send(res, 422, { error: "Claude declined to analyze this post", detail: e.message });
        if (e instanceof Anthropic.APIError) {
          // An error from the Claude API: don't pass its details (or a key problem) to the caller.
          log(`claude api error ${e.status ?? "connection"}: ${e.message}`);
          const busy = e.status === 429 || e.status === 529;
          return send(res, busy ? 503 : 502, { error: "the Claude API call failed, try again later" });
        }
        log(`error: ${(e as Error)?.stack ?? e}`);
        return send(res, 500, { error: "internal error" });
      })
      .finally(() => log(`${req.method} ${req.url} ${res.statusCode} ${now() - start}ms`));
  });
}
