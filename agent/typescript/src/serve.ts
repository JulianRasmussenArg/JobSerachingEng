#!/usr/bin/env node
/**
 * Starts the HTTP API (src/server.ts) with settings from environment variables:
 *
 *   ANTHROPIC_API_KEY        Claude API key (required; `ant auth login` also works locally)
 *   PORT                     default 8080
 *   JOBAGENT_PROFILE_JSON    the candidate file's contents, for hosts where a secret is easier than a file
 *   JOBAGENT_PROFILE         path to the candidate file (default: agent/shared/candidate.json, fictional)
 *   JOBAGENT_API_TOKEN       when set, callers must send "Authorization: Bearer <token>"
 *   ALLOWED_ORIGINS          comma-separated origins allowed from browsers, or *
 *   RATE_LIMIT_PER_HOUR      per client, default 10 (0 = off)
 *   DAILY_LIMIT              whole server, default 100 (0 = off)
 *   TRUST_PROXY              1 to read the client address from X-Forwarded-For (set it behind Render, Cloud Run...)
 */
import Anthropic from "@anthropic-ai/sdk";
import { analyze } from "./agent.ts";
import { load, parseCandidate } from "./profile.ts";
import { createApi } from "./server.ts";

const env = process.env;
const int = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number.parseInt(v, 10));

const candidate = env.JOBAGENT_PROFILE_JSON ? parseCandidate(JSON.parse(env.JOBAGENT_PROFILE_JSON)) : load();
if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN)
  console.log("ANTHROPIC_API_KEY is not set: /analyze will fail unless `ant auth login` credentials are on this machine");
const client = new Anthropic(); // one client, reused by every request
const server = createApi({
  analyze: (post, opts) => analyze(post, { ...opts, client }),
  candidate,
  token: env.JOBAGENT_API_TOKEN || undefined,
  allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  perClientPerHour: int(env.RATE_LIMIT_PER_HOUR, 10),
  perDay: int(env.DAILY_LIMIT, 100),
  trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
});
// One analysis can take a few minutes at high effort; don't let Node cut it off.
server.requestTimeout = 10 * 60_000;
server.headersTimeout = 60_000;

const port = int(env.PORT, 8080);
server.listen(port, () => {
  console.log(`jobagent API on port ${port}, candidate: ${candidate.profile.name}`);
  if (!env.JOBAGENT_API_TOKEN) console.log("JOBAGENT_API_TOKEN is not set: /analyze is open to anyone (rate limits still apply)");
});
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
