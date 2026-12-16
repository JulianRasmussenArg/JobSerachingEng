#!/usr/bin/env node
/**
 * Command line. Same commands and output as the Python CLI (python -m jobagent):
 *
 *   node src/cli.ts analyze POST.txt [--offer FILE] [--pdf DIR] [--json] [--effort LEVEL]
 *   node src/cli.ts profile [--file PATH] COMMAND ...
 *
 * 'node src/cli.ts POST.txt' is a shortcut for 'analyze'. The candidate file is
 * agent/shared/candidate.json, or the one in JOBAGENT_PROFILE. Analyzing and reading a
 * profile PDF need Claude API credentials (`ant auth login` or ANTHROPIC_API_KEY).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { analyze as analyzeImpl, type Effort } from "./agent.ts";
import { fromExport, fromPdf } from "./linkedin.ts";
import { toOffer } from "./offer.ts";
import { DEFAULT_PROFILE, SHARED } from "./paths.ts";
import * as P from "./profile.ts";

export interface Io { out: (s: string) => void; err: (s: string) => void; analyze: typeof analyzeImpl }
const defaultIo: Io = { out: (s) => console.log(s), err: (s) => console.error(s), analyze: analyzeImpl };

const USAGE = `usage: jobagent analyze POST [--offer FILE] [--pdf DIR] [--json] [--effort low|medium|high|xhigh]
       jobagent profile [--file PATH] show [--json] | validate | init NAME [--force]
                        | import-linkedin SOURCE [--dry-run] | set FIELD VALUE
                        | add-job TITLE DATES [--key K] [--intro TEXT] [--last]
                        | edit-job KEY [--title T] [--dates D] [--intro I] [--new-key K]
                        | remove-job KEY | add-bullet KEY TEXT | remove-bullet KEY NUMBER
                        | skill CATEGORY VALUE | lack TECH... | unlack TECH... | limit TECH NOTE`;

class UsageError extends Error {}

function need(pos: string[], n: number, what: string) {
  if (pos.length < n) throw new UsageError(`missing ${what}`);
}

// ---------- analyze ----------

async function cmdAnalyze(argv: string[], io: Io): Promise<number> {
  const { values: o, positionals: pos } = parseArgs({ args: argv, allowPositionals: true, options: {
    offer: { type: "string" }, pdf: { type: "string" }, json: { type: "boolean" }, effort: { type: "string", default: "high" } } });
  need(pos, 1, "POST");
  if (!["low", "medium", "high", "xhigh"].includes(o.effort!)) throw new UsageError(`invalid effort '${o.effort}'`);
  const text = pos[0] === "-" ? readFileSync(0, "utf8") : readFileSync(pos[0], "utf8");
  const r = await io.analyze(text, { effort: o.effort as Effort });
  const a = r.analysis;

  if (o.json) {
    io.out(JSON.stringify({ analysis: a, issues: r.issues, model: r.model,
      usage: { input_tokens: r.inputTokens, output_tokens: r.outputTokens } }, null, 2));
  } else {
    io.out(`${a.role} at ${a.company}: fit ${a.fit.toUpperCase()}`);
    io.out(`  ${a.reason}`);
    for (const f of a.hard_filters_failed) io.out(`  FAILS  ${f}`);
    for (const m of a.matches) io.out(`  MATCH  ${m.requirement}  [${m.source}]`);
    for (const g of a.gaps) io.out(`  GAP    ${g.requirement}${g.mandatory ? " (must-have)" : ""}: ${g.note}`);
    io.out(`Checks: ${r.ok ? "all rules held" : `${r.issues.length} issue(s)`}`);
    for (const i of r.issues) io.out(`  ! ${i}`);
    io.out(`Tokens: ${r.inputTokens} in, ${r.outputTokens} out (${r.model})`);
  }

  if (o.offer || o.pdf) {
    if (!a.draft) io.out("No PDFs: the post failed a hard filter.");
    else if (!r.ok) {
      io.out("No PDFs: fix the issues above first (or review the JSON with --json).");
      return 1;
    } else {
      const offerPath = o.offer ?? join(mkdtempSync(join(tmpdir(), "jobagent-")), "offer.json");
      writeFileSync(offerPath, JSON.stringify(toOffer(a), null, 2));
      if (o.offer) io.out(`wrote ${offerPath}`);
      if (o.pdf) {
        const script = resolve(SHARED, "..", "..", "cv-generator", "print_offer.py");
        const py = spawnSync(process.env.PYTHON || "python3", [script, offerPath, o.pdf], { encoding: "utf8",
          env: { ...process.env, JOBAGENT_PROFILE: DEFAULT_PROFILE } });
        if (py.error || py.status !== 0) {
          io.err(`could not print PDFs with cv-generator (needs Python 3 and Chrome): ${py.error?.message ?? py.stderr}`);
          return 1;
        }
        io.out(py.stdout.trimEnd());
      }
    }
  }
  return r.ok ? 0 : 1;
}

// ---------- profile ----------

function show(c: P.CandidateFile, io: Io) {
  const p = c.profile;
  io.out(`${p.name} · ${p.location || "no location"}`);
  io.out(`Contact: ${[p.email, p.phone, p.linkedin].filter(Boolean).join(" · ") || "none"}`);
  io.out("Jobs:");
  for (const j of p.jobs) {
    io.out(`  [${j.key}] ${j.title} (${j.dates})`);
    if (j.intro) io.out(`      ${j.intro}`);
    j.bullets.forEach((b, i) => io.out(`      ${i + 1}. ${b}`));
  }
  io.out(`Education: ${p.education.join("; ") || "none"}`);
  io.out(`Certifications: ${p.certifications.join("; ") || "none"}`);
  io.out(`Languages: ${p.languages.map(([l, v]) => `${l} (${v})`).join("; ") || "none"}`);
  io.out("Skills:");
  for (const [k, v] of Object.entries(c.skills)) io.out(`  ${k}: ${v}`);
  io.out(`Not in profile: ${c.not_in_profile.join(", ") || "none"}`);
  io.out(`Limited: ${Object.entries(c.limited).map(([k, v]) => `${k} (${v})`).join("; ") || "none"}`);
  const cr = c.criteria;
  io.out(`Criteria: ${cr.work_model}, hiring from ${cr.hire_from || "?"}; roles: ${cr.target_roles.join(", ") || "any"}`);
}

const report = (c: P.CandidateFile, io: Io) => { for (const w of P.warnings(c)) io.out(`  warning: ${w}`); };

async function cmdProfile(argv: string[], io: Io): Promise<number> {
  let path = DEFAULT_PROFILE;
  if (argv[0] === "--file") { path = argv[1]; argv = argv.slice(2); }
  const [cmd, ...rest] = argv;
  const { values: o, positionals: pos } = parseArgs({ args: rest, allowPositionals: true, options: {
    json: { type: "boolean" }, force: { type: "boolean" }, "dry-run": { type: "boolean" }, last: { type: "boolean" },
    key: { type: "string" }, intro: { type: "string" }, title: { type: "string" }, dates: { type: "string" },
    "new-key": { type: "string" } } });

  if (cmd === "init") {
    need(pos, 1, "NAME");
    if (existsSync(path) && !o.force) { io.out(`${path} already exists. Use --force to replace it.`); return 1; }
    const c = P.newCandidate(pos[0]);
    P.save(c, path);
    io.out(`created ${path}`);
    report(c, io);
    return 0;
  }

  if (cmd === "import-linkedin") {
    need(pos, 1, "SOURCE");
    const imp = pos[0].toLowerCase().endsWith(".pdf") ? await fromPdf(pos[0]) : fromExport(pos[0]);
    const current = existsSync(path) ? P.load(path) : null;
    const c = P.mergeImported(current, imp.profile, imp.skills);
    const ip = imp.profile;
    io.out(`Imported ${ip.jobs.length} jobs, ${ip.education.length} education entries, ${ip.certifications.length} certifications, ` +
      `${ip.languages.length} languages, ${Object.keys(imp.skills).length} skill categories.`);
    if (o["dry-run"]) { show(c, io); io.out("(dry run: nothing saved)"); }
    else {
      P.save(c, path);
      io.out(`saved ${path}`);
      io.out("Review the bullets: they are your LinkedIn text as written. Then add what LinkedIn can't know:");
      io.out('  jobagent profile lack Go Terraform ...   and   profile limit React "maintenance only"');
    }
    report(c, io);
    return 0;
  }

  const c = P.load(path);
  switch (cmd) {
    case "show":
      if (o.json) io.out(JSON.stringify(c, null, 2));
      else { show(c, io); report(c, io); }
      return 0;
    case "validate": {
      const ws = P.warnings(c);
      io.out("valid" + (ws.length ? `, ${ws.length} warning(s)` : ", no warnings"));
      report(c, io);
      return 0;
    }
    case "set": need(pos, 2, "FIELD VALUE"); P.setField(c, pos[0], pos[1]); break;
    case "add-job":
      need(pos, 2, "TITLE DATES");
      io.out(`added job '${P.addJob(c, pos[0], pos[1], { key: o.key, intro: o.intro, last: o.last })}'`);
      break;
    case "edit-job":
      need(pos, 1, "KEY");
      P.updateJob(c, pos[0], { title: o.title, dates: o.dates, intro: o.intro, newKey: o["new-key"] });
      break;
    case "remove-job": need(pos, 1, "KEY"); P.removeJob(c, pos[0]); break;
    case "add-bullet": need(pos, 2, "KEY TEXT"); P.addBullet(c, pos[0], pos[1]); break;
    case "remove-bullet": need(pos, 2, "KEY NUMBER"); P.removeBullet(c, pos[0], Number(pos[1])); break;
    case "skill": need(pos, 2, "CATEGORY VALUE"); P.setSkill(c, pos[0], pos[1]); break;
    case "lack": need(pos, 1, "TECH"); pos.forEach((t) => P.lack(c, t)); break;
    case "unlack": need(pos, 1, "TECH"); pos.forEach((t) => P.unlack(c, t)); break;
    case "limit": need(pos, 2, "TECH NOTE"); P.limit(c, pos[0], pos[1]); break;
    default: throw new UsageError(`unknown profile command '${cmd ?? ""}'`);
  }
  P.save(c, path); // validates before writing
  io.out(`saved ${path}`);
  report(c, io);
  return 0;
}

export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") { io.out(USAGE); return argv.length ? 0 : 2; }
  if (argv[0] !== "analyze" && argv[0] !== "profile") argv = ["analyze", ...argv];
  try {
    return argv[0] === "analyze" ? await cmdAnalyze(argv.slice(1), io) : await cmdProfile(argv.slice(1), io);
  } catch (e) {
    if (e instanceof UsageError) { io.err(`${e.message}\n${USAGE}`); return 2; }
    if (e instanceof P.ProfileError) { io.err(`error: ${e.message}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
