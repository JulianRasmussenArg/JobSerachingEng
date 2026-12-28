# Job application agent — TypeScript

A port of the [Python agent](../python) with the same behavior. It reads the same prompt,
candidate file, output schema and example posts from [`../shared`](../shared), runs the
same checks with the same messages, has the same CLI, and passes the same test cases. The
[main agent README](../README.md) explains *what* the agent does and *why*. This page
covers how the TypeScript version is built and how to run it.

## Contents

- [Requirements and setup](#requirements-and-setup)
- [Usage](#usage)
- [How the code maps to the Python version](#how-the-code-maps-to-the-python-version)
- [Web page](#web-page)
- [HTTP API](#http-api)
- [Deploy](#deploy)
- [The Claude call](#the-claude-call)
- [PDFs](#pdfs)
- [Tests](#tests)
- [Keeping the ports in sync](#keeping-the-ports-in-sync)

## Requirements and setup

- Node.js 22.18 or newer. It runs `.ts` files directly (type stripping), so there is no
  build step and no `dist/`.
- Claude API credentials, only for `analyze` and the PDF profile import: run
  `ant auth login` (browser sign-in with a Claude Console account), or set
  `ANTHROPIC_API_KEY`.
- Python 3 and Chrome, only if you want PDFs (see [PDFs](#pdfs)).

```
cd agent/typescript
npm install
```

Dependencies are kept small: `@anthropic-ai/sdk` (the official SDK), `zod` (the output
schema and its validation), `fflate` (reading ZIP and .docx files), and `pdfkit` with
`dejavu-fonts-ttf` (the PDFs of the web page).

## Usage

The CLI has the same commands and prints the same output as `python -m jobagent`.

```
node src/cli.ts analyze ../shared/examples/01-engineering-manager.txt
node src/cli.ts analyze POST.txt --json
node src/cli.ts analyze POST.txt --offer offer.json      # draft in cv-generator format
node src/cli.ts analyze POST.txt --pdf out               # CV + cover letter PDFs
node src/cli.ts POST.txt                                 # shortcut for analyze
```

| Option | What it does |
|---|---|
| `--json` | Full analysis, issues and token usage as JSON. |
| `--offer FILE` | Write the draft as an offer JSON that `cv-generator/print_offer.py` prints. Only when every check passed. |
| `--pdf DIR` | Print the CV and cover letter to PDF in `DIR` (calls `cv-generator`, see below). |
| `--effort` | `low`, `medium`, `high` (default) or `xhigh`. |

Exit codes: `0` when every check passed, `1` when there are issues, `2` for bad usage or
a bad profile edit.

The profile commands are identical to the Python ones. The
[main README](../README.md#the-candidate-profile) explains each of them.

```
node src/cli.ts profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip --dry-run
node src/cli.ts profile import-linkedin ~/Downloads/Profile.pdf
node src/cli.ts profile show
node src/cli.ts profile add-job "Engineering Manager — Globex" "2021 – 2024" --key em
node src/cli.ts profile lack Go Terraform
node src/cli.ts profile --file ~/jobsearch/me.json validate
```

As with Python, `JOBAGENT_PROFILE` points the agent at a candidate file outside the repo.

### As a library

```ts
import { analyze, Refused, profile, linkedin } from "./src/index.ts";

const r = await analyze(postText);           // one Claude call + the checks
r.analysis.fit;                              // "yes" | "partial" | "no"
r.issues;                                    // [] when every rule held
r.inputTokens; r.outputTokens;

const c = profile.load();                    // or profile.load("/path/to/me.json")
profile.lack(c, "Kafka");
profile.save(c);
```

`analyze(post, { client, candidate, effort })` accepts a client (anything with
`beta.messages.parse`, useful for tests) and a candidate object, so a web server can keep
several profiles in memory.

## How the code maps to the Python version

| TypeScript (`src/`) | Python (`jobagent/`) | What it does |
|---|---|---|
| `agent.ts` | `agent.py` | The Claude call, refusal and truncation handling, then the checks. |
| `schema.ts` | `schema.py` | The output contract (Zod here, Pydantic there). |
| `checks.ts` | `checks.py` | The guardrails. Same rules, same issue messages, same order. |
| `candidate.ts` | `candidate.py` | Profile text for the prompt, role lookups. |
| `prompt.ts` | `prompt.py` | Fills `shared/system_prompt.md`. |
| `profile.ts` | `profile.py` | Load, validate, edit, merge and save the candidate file. |
| `linkedin.ts` | `linkedin.py` | LinkedIn data export (CSV parser included) and profile PDF. |
| `offer.ts` | `offer.py` | Draft to cv-generator offer. |
| `cli.ts` | `__main__.py` | Command line. |
| `server.ts`, `serve.ts` | — | The web page and the HTTP API around `analyze()`, and their entry point. |
| `cv.ts` | — | Turns an uploaded CV (PDF, Word, text or LinkedIn ZIP) into a profile. |
| `pdf.ts` | — | Prints the CV and the letter to PDF without Python or Chrome, for the web page. |
| `site.ts` | — | Loads the page's files (`../web`) and strips their types. |
| `paths.ts` | — | Locates `agent/shared` and the default profile. |
| `index.ts` | `__init__.py` | Public API. |

Five differences:

- **The candidate is passed in, not global.** Python loads the candidate once at import.
  Here `analyze()` and `check()` take it as an argument, defaulting to `profile.load()`,
  so tests never depend on `JOBAGENT_PROFILE`.
- **Drafts on request.** `analyze(post, { draftAnyway: true })` writes the drafts even when a
  hard filter fails. Only this version has it, for the web page.
- **The job title can name a technology.** The letter's opening may say "the Backend
  Engineer (Go) role" when the candidate lacks Go. The other ports still flag it.
- **PDFs go through Python.** The PDF builder is Python, so `--pdf` writes an offer JSON
  and calls `cv-generator/print_offer.py` (see below). Only the web page prints its own.
- **The model is cheaper.** This version uses Claude Haiku 5.5 by default, because it runs
  as a public demo. The other ports use Claude Opus 5.5. See [The model](#the-model).

## Web page

```
ANTHROPIC_API_KEY=sk-ant-... npm run serve      # then open http://localhost:8080
```

Anyone can use the agent from a browser, with nothing to install:

1. **Add a CV.** A PDF, a Word file, plain text, the LinkedIn data export, or by hand. The
   page turns it into a form, so the person can correct what was read. It asks three things
   a CV doesn't say: the country they work from, the kind of job they would take, and the
   technologies they have never used, which is the list the checks enforce.
2. **Paste a job post** and check the fit. The answer shows the verdict, the evidence for
   each requirement, the gaps, and both drafts. When a hard
   filter fails there are no drafts: the page says why, and the person can ask for them
   anyway. That is a second analysis, so it uses one of the day's live checks. The verdict
   doesn't change, the letter has to name what rules the job out, and every other check
   still applies.
3. **Download the CV and the cover letter** as PDFs, only when every check passed.

Without a CV at hand, a visitor can check a post against the server's own candidate, or
open one of three **saved examples**. Those cost nothing, so the page still has something
to show when the day's live checks are used up. They are fictional and were written by
following `shared/system_prompt.md`, not captured from an API call. The tests hold them to
the schema and to every check.

**Personal data.** A CV goes from the browser to this server and from there to the Claude
API. The server keeps nothing: no file is written, and the logs have one line per request
with no post or CV text, not even inside an error message. The form is kept in the tab's
`sessionStorage`, so a reload doesn't lose it, and it is gone when the tab closes. "Save
profile to a file" downloads it in the candidate file format, which the CLI also reads.

**How it's built.** `web/` has the HTML, the CSS and two TypeScript files. There is no
bundler and no build step: at startup `site.ts` strips the types with Node's
`stripTypeScriptTypes` and serves the result (Node prints an "experimental" warning for
it). `form.ts` has the logic without DOM, so Node can test it; `main.ts` has the DOM. All
text from the model or the post is inserted as text, never as HTML, and the page's
Content-Security-Policy allows only its own scripts.

## HTTP API

`src/server.ts` serves the page and puts `analyze()` behind HTTP, so another app can use
the agent too without holding a Claude API key. The key stays on the server.

```
curl -X POST localhost:8080/analyze -H 'Content-Type: application/json' \
     -d '{"post": "Engineering Manager, remote from Argentina...", "effort": "medium"}'
curl -X POST localhost:8080/profile -H 'Content-Type: application/octet-stream' --data-binary @cv.pdf
```

| Endpoint | What it does |
|---|---|
| `GET /` | The web page. |
| `GET /api` | Candidate name, model, limits, analyses left today, and endpoints. |
| `GET /health` | `{"status": "ok"}`, for the hosting platform's health check. |
| `POST /profile` | The CV file as the raw body, up to 5 MB. Returns `{"candidate": {...}, "source": "pdf" \| "text" \| "linkedin"}`. The kind of file is detected from its content. |
| `POST /analyze` | Body `{"post": "...", "effort": "low" \| "medium" \| "high", "candidate": {...}, "draft_anyway": false}`, or the post as `text/plain`. `draft_anyway` asks for the drafts even when a hard filter fails. Effort defaults to `high` (the page sends `medium`). Without `candidate` it uses the server's own. |
| `POST /pdf` | Body `{"kind": "cv" \| "letter", "analysis": {...}, "candidate": {...}, "date": "YYYY-MM-DD", "draft_anyway": false}`, with the analysis that `/analyze` returned. Returns the PDF. The checks run again here, so an edited draft that breaks a rule is refused. |

A PDF for the server's own candidate leaves out their email and phone, because any visitor
can print it.

A successful `/analyze` returns:

```json
{
  "analysis": { "company": "...", "fit": "partial", "matches": [], "gaps": [], "draft": {} },
  "issues": [],
  "ok": true,
  "offer": { "folder": "01 Northwind Freight", "...": "the draft in cv-generator format, only when ok" },
  "model": "claude-haiku-5-5",
  "usage": { "input_tokens": 4100, "output_tokens": 2300 }
}
```

Errors are JSON `{"error": "..."}`: `400` bad input, `401` missing or wrong token, `413`
body, post or candidate too long, `415` wrong content type, `422` Claude declined, the file
can't be used as a CV, or the draft didn't pass the checks, `429` over a limit (with
`Retry-After`), `502`/`503` the Claude API failed or its answer was incomplete. API error details
and post text never reach the response or the logs.

Every call spends money on your key, so the server protects it:

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | The Claude API key. Required on a server. |
| `JOBAGENT_PROFILE_JSON` | — | The candidate file's contents. Easier than a file on most hosts. |
| `JOBAGENT_PROFILE` | `agent/shared/candidate.json` | Path to the candidate file. Without either variable the API answers for the fictional sample. |
| `JOBAGENT_MODEL` | `claude-haiku-5-5` | The model that analyzes posts. See [The model](#the-model). |
| `JOBAGENT_API_TOKEN` | — | When set, every `POST` needs `Authorization: Bearer <token>`, and the page asks for it as an access code. |
| `RATE_LIMIT_PER_HOUR` | `10` | Requests per client per hour that reach Claude (`0` turns it off). |
| `DAILY_LIMIT` | `10` | Analyses per day for the whole server, all visitors together (`0` turns it off). |
| `IMPORT_DAILY_LIMIT` | `10` | CVs read by Claude per day for the whole server (`0` turns it off). LinkedIn ZIPs and forms filled in by hand don't count, because they don't use Claude. |
| `ALLOWED_ORIGINS` | — | Comma-separated sites allowed to call from a browser (CORS), or `*`. |
| `TRUST_PROXY` | — | `1` to take the client address from `X-Forwarded-For`. Set it behind Render, Cloud Run or any load balancer, or every caller shares one limit. |
| `PORT` | `8080` | Port to listen on. |

Effort `xhigh` is not offered over HTTP, to keep the cost per request predictable. A PDF is
measured with the free token-counting endpoint before it is read, and refused above 40,000
tokens. A call that ends in an API error status isn't billed, so it doesn't use up a limit.
Requests that never reach Claude (PDFs, uploads) have their own limit of 120 per client per
hour.

**The limits are not a hard cap on spend.** They live in memory, so they start again when
the server restarts, and Render's free plan stops the server after 15 minutes without
traffic. The hard cap is the monthly spend limit of the API key's workspace: set it in the
[Claude Console](https://platform.claude.com) before publishing the URL.

### The model

`JOBAGENT_MODEL` picks the model that analyzes posts, in the server and in the CLI. On
Render, change it in the service's Environment tab. Editing `render.yaml` only reaches a
service that is linked to the Blueprint, after its next sync. Prices are per million tokens, as of December 2026:

| `JOBAGENT_MODEL` | Input / output | When |
|---|---|---|
| `claude-haiku-5-5` (default) | $0.10 / $0.50 | A public demo on a small budget. |
| `claude-sonnet-5-6` | $2 / $10 | Better judgment on long or ambiguous posts, at 20 times the price. |
| `claude-opus-5-5` | $4 / $20 | What the Python, Java and C# ports use. |

Nothing else needs to change: `fallbackParams()` sends the server-side fallback only to the
models that accept it. CVs are always read by Haiku, because copying facts into fields
doesn't need more. The checks in code are the same whichever model writes the draft.

## Deploy

The page and the API ship as one Docker image (`Dockerfile`, built from `agent/` because it
reads `agent/shared`):

```
cd agent
docker build -f typescript/Dockerfile -t jobagent-api .
docker run -p 8080:8080 -e ANTHROPIC_API_KEY=sk-ant-... jobagent-api
```

The image has only the production dependencies and runs the `.ts` sources directly
(Node 24 strips the types), as the unprivileged `node` user.

**Render (recommended for a portfolio demo).** The repo has a `render.yaml` Blueprint:

1. Sign in to [Render](https://render.com) with GitHub and give it access to this repo.
2. New > Blueprint, pick the repo. Render reads `render.yaml` and creates the
   `jobagent-api` web service.
3. Fill in the secrets it asks for: `ANTHROPIC_API_KEY` (required), and optionally
   `JOBAGENT_PROFILE_JSON` (paste your real candidate file), `JOBAGENT_API_TOKEN` and
   `ALLOWED_ORIGINS`.
4. Set a monthly spend limit for the key in the Claude Console.
5. Deploy. The service gets a URL like `https://jobagent-api.onrender.com`; check
   `/health`, then open the URL itself to use the page. Every push to `main` that touches `agent/typescript` or `agent/shared`
   redeploys it.

The free plan sleeps after 15 minutes without traffic, so the first request after a pause
takes about a minute to wake it. A paid instance stays up.

**Google Cloud Run** is a good alternative if you prefer it: it scales to zero and takes
the same image: build and push it to Artifact Registry, then
`gcloud run deploy jobagent-api --image ...`. Set the same variables, with the key in
Secret Manager, and `TRUST_PROXY=1`.

## The Claude call

```ts
client.beta.messages.parse({
  model: "claude-haiku-5-5",           // or JOBAGENT_MODEL
  max_tokens: 16000,
  system: systemPrompt(candidate),
  messages: [{ role: "user", content: userMessage(post) }],
  output_config: { effort: "high", format: betaZodOutputFormat(FitAnalysis) },
  // on models that support it: betas: ["server-side-fallback-2026-07-01"], fallbacks: "default"
});
```

- `betaZodOutputFormat` turns the Zod schema into a structured-output JSON Schema, and the
  SDK parses the answer into `parsed_output`. The agent validates it again with
  `FitAnalysis.parse()` before the checks run.
- `fallbacks: "default"`: if a safety classifier declines, the API retries on a fallback
  model in the same call. Haiku doesn't have it, so there a refusal goes straight to
  `Refused`.
- Any `stop_reason` other than `end_turn`, or an unparsable answer, throws `Incomplete`
  instead of returning half a result.

The PDF profile import uses `client.messages.parse` with the PDF as a base64 `document`
block, `effort: "low"` and `zodOutputFormat`. Job keys are regenerated in code after
extraction. The web page's CV upload shares that call.

## PDFs

There are two printers with the same content, order and look. The web page uses `pdf.ts`
(PDFKit), so its image needs neither Python nor a browser. It covers Latin, Greek and
Cyrillic; Chinese, Japanese and Korean aren't in its font. The CLI uses `cv-generator`
(Python, headless Chrome), like every other port.

```
node src/cli.ts analyze POST.txt --pdf out
```

This writes the offer JSON to a temp file and runs
`python3 ../../cv-generator/print_offer.py OFFER.json out` with the same `JOBAGENT_PROFILE`.
Set `PYTHON` to use another interpreter, and `CHROME` if Chrome isn't on the PATH. To
print by hand:

```
node src/cli.ts analyze POST.txt --offer offer.json
python ../../cv-generator/print_offer.py offer.json out
```

## Tests

```
npm test            # node --test, 143 tests, no network or API key needed
npm run typecheck   # tsc --noEmit, strict mode
```

The fixtures are the Python ones (`../python/tests/fixtures`): the same good answer, the
same broken variants and the same fake LinkedIn export. That way both languages are held to
the same cases.

| File | Covers |
|---|---|
| `checks.test.ts` | Every guardrail, one broken variant per rule (same cases as Python). |
| `agent.test.ts` | The request sent to the API, refusals, truncated answers and empty posts, with a fake client. |
| `prompt.test.ts` | The template is fully filled and keeps contact details out. **The prompt is byte-for-byte equal to the Python one** (it runs Python if available, and skips otherwise). **The Zod schema has the same shape as `shared/fit_analysis.schema.json`**: types, properties, required fields and enums. |
| `offer.test.ts` | Mapping to the cv-generator format. |
| `profile.test.ts` | Validation, every edit, warnings and import merging. **Saving writes exactly the same bytes as Python**, so both CLIs can edit the same file. |
| `linkedin.test.ts` | The export from a folder and from a ZIP, the CSV parser (quotes and line breaks), descriptions split into bullets, and the PDF path with a fake client. |
| `server.test.ts` | The HTTP API with a fake `analyze()`: the response shape, plain-text posts, bad input, size limits, the token, per-client and daily limits (and that bad requests don't use them up), forwarded addresses, CORS, refusals and API errors without leaking details, and logs without post or CV text. Also the visitor's candidate, uploads, PDFs, the separate limits and what is left today. |
| `cv.test.ts` | Detecting the kind of file by content, Word text, ZIP bombs, PDFs that are too long or damaged, and what counts as a spent call. |
| `pdf.test.ts` | Reads the text back from the PDFs: every section, missing contact details, accents, long CVs, links, and letters in English and Spanish. |
| `form.test.ts` | The page's form: a profile survives the round trip, loose typing, and what is still missing. |
| `site.test.ts` | Every file the page asks for is served, nothing inline, and the saved examples pass the schema and the checks. |
| `cli.test.ts` | The text report matches Python's line for line, JSON, `--offer`, no PDFs when checks fail, usage errors, and the profile commands end to end. |

## Keeping the ports in sync

When the behavior changes, change it in this order:

1. `shared/` (prompt, candidate format, examples) and the Python model. Then run
   `python -m jobagent.export_schema` to regenerate the JSON Schemas.
2. The Python code and tests.
3. This port. `prompt.test.ts` and `profile.test.ts` fail if the prompt, the schema shape
   or the saved file drift from Python.
