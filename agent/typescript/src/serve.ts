#!/usr/bin/env node
/**
 * Starts the web page and the HTTP API (src/server.ts) with settings from environment variables:
 *
 *   ANTHROPIC_API_KEY        Claude API key (required; `ant auth login` also works locally)
 *   JOBAGENT_MODEL           model that analyzes posts, default claude-haiku-5-5
 *   PORT                     default 8080
 *   JOBAGENT_PROFILE_JSON    the candidate file's contents, for hosts where a secret is easier than a file
 *   JOBAGENT_PROFILE         path to the candidate file (default: agent/shared/candidate.json, fictional)
 *   JOBAGENT_API_TOKEN       when set, callers must send "Authorization: Bearer <token>"
 *   ALLOWED_ORIGINS          comma-separated origins allowed from browsers, or *
 *   RATE_LIMIT_PER_HOUR      per client, Claude calls, default 10 (0 = off)
 *   DAILY_LIMIT              analyses per day for the whole server, default 10 (0 = off); a comparison counts as 2
 *   LINK_LIMIT_PER_HOUR      per client, job posts read from a link, default 30 (0 = off)
 *   IMPORT_DAILY_LIMIT       CVs read by Claude per day for the whole server, default 10 (0 = off)
 *   MCP_LINKS_PER_HOUR       links read through /mcp, all users together, default 120 (0 = off)
 *   MCP_APPLICATIONS_PER_HOUR  applications printed through /mcp, all users together, default 60 (0 = off)
 *   PUBLIC_URL               the address people use, for the download links of /mcp (Render sets RENDER_EXTERNAL_URL by itself)
 *   TRUST_PROXY              1 to read the client address from X-Forwarded-For (set it behind Render, Cloud Run...)
 */
import Anthropic from "@anthropic-ai/sdk";
import { analyze, MODEL } from "./agent.ts";
import { compare } from "./compare.ts";
import { read } from "./cv.ts";
import { readLink } from "./link.ts";
import { load, parseCandidate } from "./profile.ts";
import { createApi } from "./server.ts";

const env = process.env;
const int = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number.parseInt(v, 10));

const candidate = env.JOBAGENT_PROFILE_JSON ? parseCandidate(JSON.parse(env.JOBAGENT_PROFILE_JSON)) : load();
if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN)
  console.log("ANTHROPIC_API_KEY is not set: analyses will fail unless `ant auth login` credentials are on this machine");
const client = new Anthropic(); // one client, reused by every request
const server = createApi({
  analyze: (post, opts) => analyze(post, { ...opts, client }),
  compare: (posts, opts) => compare(posts, { ...opts, client }),
  readLink,
  readCv: (file) => read(file, client),
  candidate,
  token: env.JOBAGENT_API_TOKEN || undefined,
  allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  perClientPerHour: int(env.RATE_LIMIT_PER_HOUR, 10),
  perDay: int(env.DAILY_LIMIT, 10),
  linksPerClientPerHour: int(env.LINK_LIMIT_PER_HOUR, 30),
  importsPerDay: int(env.IMPORT_DAILY_LIMIT, 10),
  mcpLinksPerHour: int(env.MCP_LINKS_PER_HOUR, 120),
  mcpApplicationsPerHour: int(env.MCP_APPLICATIONS_PER_HOUR, 60),
  publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || undefined,
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
});
// One analysis can take a few minutes at high effort; don't let Node cut it off.
server.requestTimeout = 10 * 60_000;
server.headersTimeout = 60_000;

const port = int(env.PORT, 8080);
server.listen(port, () => {
  console.log(`jobagent on http://localhost:${port}, candidate: ${candidate.profile.name}, model: ${MODEL}`);
  if (!env.JOBAGENT_API_TOKEN) console.log("JOBAGENT_API_TOKEN is not set: the page and the API are open to anyone (rate limits still apply)");
});
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
