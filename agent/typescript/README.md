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
- [How it acts as an agent](#how-it-acts-as-an-agent)
- [MCP server: use it from your own Claude](#mcp-server-use-it-from-your-own-claude)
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

Dependencies are kept small: `@anthropic-ai/sdk` and `@modelcontextprotocol/server` (the official SDKs), `zod` (the output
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
| `link.ts`, `html.ts` | — | Download a job post from a link, safely, and get its text. |
| `experience.ts` | — | Time worked, from the dates of the jobs. |
| `compare.ts` | — | Judge several posts and rank them by fit. |
| `mcp.ts` | — | The MCP server: the tools a person's own Claude uses. |
| `downloads.ts` | — | Keeps the PDFs made through MCP in memory for a few minutes. |
| `visitor.ts`, `limiter.ts` | — | What a stranger's profile must have, and the usage limits. Shared by the HTTP API and the MCP server. |
| `site.ts` | — | Loads the page's files (`../web`) and strips their types. |
| `paths.ts` | — | Locates `agent/shared` and the default profile. |
| `index.ts` | `__init__.py` | Public API. |

Nine differences:

- **The candidate is passed in, not global.** Python loads the candidate once at import.
  Here `analyze()` and `check()` take it as an argument, defaulting to `profile.load()`,
  so tests never depend on `JOBAGENT_PROFILE`.
- **Questions, links and comparisons.** `analyze(post, { ask: true })` also returns questions
  for the candidate, `readLink(url)` gets a post from its page, and `compare(posts)` ranks
  several. Only this version has them. See [How it acts as an agent](#how-it-acts-as-an-agent).
- **Years of experience are computed in code.** `experience.ts` adds up the dates of the jobs
  (overlaps count once, breaks don't count, unclear dates are left out and named) and gives
  the model the total and the time in each job. Left to add them up itself, the model once
  reported "10+ years" as missing for a candidate who had worked since 2015. The drafts
  don't quote these figures, because the checks only accept numbers written in the profile.
- **It is also an MCP server**, for people who want to use it from their own Claude. See
  [MCP server](#mcp-server-use-it-from-your-own-claude).
- **A post can't close its own tag.** `</job_post>` is removed from the text of a post before
  it goes into the prompt.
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
2. **Paste a job post, or its link,** and check the fit. With two to five posts, the page
   compares them instead and the person picks which ones get a CV and a letter. The answer
   shows the verdict, the evidence for each requirement, the gaps, and both drafts. When a
   hard filter fails there are no drafts: the page says why, and the person can ask for them
   anyway. That is a second analysis, so it uses one of the day's live checks. The verdict
   doesn't change, the letter has to name what rules the job out, and every other check
   still applies.
3. **Answer the agent's questions**, if it has any, and check the post again.
4. **Download the CV and the cover letter** as PDFs, only when every check passed.

Without a CV at hand, a visitor can check a post against the server's own candidate, or
open one of three **saved examples**, or a comparison of the three. Those cost nothing, so the page still has something
to show when the day's live checks are used up. They are fictional and were written by
following `shared/system_prompt.md`, not captured from an API call. The tests hold them to
the schema and to every check.

**Personal data.** A CV goes from the browser to this server and from there to the Claude
API. The server keeps nothing (PDFs made through the [MCP server](#mcp-server-use-it-from-your-own-claude)
are the one exception, for 15 minutes in memory): no file is written, and the logs have one line per request
with no post or CV text, not even inside an error message. The form is kept in the tab's
`sessionStorage`, so a reload doesn't lose it, and it is gone when the tab closes. "Save
profile to a file" downloads it in the candidate file format, which the CLI also reads.

**How it's built.** `web/` has the HTML, the CSS and two TypeScript files. There is no
bundler and no build step: at startup `site.ts` strips the types with Node's
`stripTypeScriptTypes` and serves the result (Node prints an "experimental" warning for
it). `form.ts` has the logic without DOM, so Node can test it; `main.ts` has the DOM. All
text from the model or the post is inserted as text, never as HTML, and the page's
Content-Security-Policy allows only its own scripts.

## How it acts as an agent

The model reads and judges. The code decides what happens next, what it costs and what is
allowed. No step lets the model choose an address to open or an action to take, because the
job post is text from a stranger that tries, now and then, to give it orders.

### Reading a link

`readLink()` downloads the page and gets the text without calling Claude, so it is free.

- If the page describes the job as a schema.org `JobPosting` (Lever, Ashby, Get on Board and
  many others do), it uses that: title, company, work model, location, salary, description.
- Otherwise it takes all the visible text and the page asks the person to check it before a
  live check is spent.
- A page that needs a login or JavaScript, blocks the request or has almost no text gives an
  error that says to paste the text. LinkedIn links are always refused, because its terms
  don't allow automated reading.

Any visitor can write the link and the server opens it, so `link.ts` guards against
server-side request forgery:

| Risk | What it does |
|---|---|
| A link to the server's own network or the host's metadata address | Only public addresses, http or https, on the default port. IPv6 is an allow list. |
| A public name that resolves to a private address, or changes between the check and the connection (DNS rebinding) | The check runs inside the lookup the connection uses, on every address of the name. |
| A redirect to any of those | Every redirect goes through the same checks, up to four. |
| Huge, slow or compressed pages | 3 MB after decompression and 10 seconds for everything. The HTML reader walks the page once. |
| Using the server as a proxy | Only text comes back, with a limit of 30 links per client per hour, and one error message for every address that isn't allowed. |

### Comparing posts

`compare()` makes one short call per post, in parallel, that judges the fit and writes no
drafts. Posts don't share a call, so one can't influence how another is judged, and one that
fails doesn't lose the rest. The order is decided in code (`byFit`), so it can be explained
and tested: the verdict, then how many filters failed, must-haves missing, the share of
requirements missing, and the number of matches.

### Asking what the CV doesn't say

With `ask`, the answer can bring up to three questions about things the post wants and the
profile neither shows nor rules out. The drafts are still written, with those points as gaps,
so nobody has to answer to get a result. Code drops questions about anything already listed
as never used.

The page writes the answers **into the profile**, not into the prompt: a line under the job
where it happened, a limited skill if it wasn't in a job, or the "never used" list. So the
person can see and edit them, they count for the next posts, and the checks hold the drafts
to them like any other fact.

### What each step costs

| Step | Live checks it uses |
|---|---|
| Read a link | None, no Claude call |
| Analyze one post, with or without questions | 1 |
| Check again with the answers | 1 |
| Compare 2 to 5 posts | 2 |
| Write the CV and letter for a compared post | 1 |

A comparison counts as two because judging five posts should cost about what two full
analyses do. That is an estimate from the price list, not a measurement.

## MCP server: use it from your own Claude

The same service is a [Model Context Protocol](https://modelcontextprotocol.io) server at
`/mcp`. A person adds that address to their Claude and works in a normal conversation: they
attach a CV, paste a job post, answer questions and get the two PDFs.

**Who does what.** The person's Claude reads, judges and writes, on their own plan. This server
never calls the Claude API for it, so it needs no key, spends nothing and has no daily limit of
analyses. Nobody shares a password or an API key with anyone. The server contributes the
method and the parts that are better done in code.

### Add it to Claude

It works on every plan. The free plan allows one custom connector.

1. Open <https://jobagent-api-4pdx.onrender.com/> and wait for the page. The free host sleeps
   after 15 minutes without visits and takes about a minute to wake up, which can make the next
   steps fail.
2. In Claude, open [Connectors](https://claude.ai/customize/connectors), select **Add**, then
   **Add custom connector**.
3. Enter `https://jobagent-api-4pdx.onrender.com/mcp` as the server URL and continue.
4. If it asks how to sign in, choose **No sign-in**. Then select **Add**, and **Connect** if it
   appears.
5. In a new chat, check in the **+** menu that the connector is on. Attach your CV, paste a job
   post or its link, and ask, for example, "How well does this job fit me? Use the Job fit agent."

On Team and Enterprise plans an Owner adds it for the organization, in Organization settings >
Connectors. These steps come from
[Claude's documentation](https://claude.com/docs/connectors/custom/remote-mcp.md), which is the
place to look if a screen has changed.

In Claude Code:

```
claude mcp add --transport http jobagent https://jobagent-api-4pdx.onrender.com/mcp
```

To try local changes, run `npm run serve` and add `http://localhost:8080/mcp` to Claude Code
the same way. Claude on the web can't reach your computer. If the server has a
`JOBAGENT_API_TOKEN`, send it as an `Authorization: Bearer <token>` header: in the connector's
dialog choose **API key**, or in Claude Code add `--header "Authorization: Bearer <token>"`.

### Tools

| Tool | What it does |
|---|---|
| `get_application_method` | The steps, the rules for judging and drafting (the same `shared/system_prompt.md` every version uses, without a candidate in it) and the profile format. |
| `check_profile` | Validates the profile Claude built from the CV, says what is missing, and adds up the years of experience. |
| `read_job_post` | Gets the text of a post from its link, with the [same protections](#reading-a-link) as the page. |
| `rank_job_posts` | Orders 2 to 10 judged posts with the same fixed rules as the page's comparison. |
| `create_application` | Runs every check on the draft. If all pass, prints the CV and the letter and returns two links. If not, returns what to correct. |

There is also a prompt, `check_job_post`, which starts the whole flow from a link or a text.

### Design decisions

- **Checking and printing are one tool.** A model can skip a step it was told to take. Here it
  can't: the only way to a PDF goes through the checks.
- **The person confirms the profile.** The checks compare the draft with the profile, and it is
  Claude who writes the profile from the CV. The server never sees the CV, so it can't tell if
  something was added. That is why the method has the person confirm the profile first, and says
  to correct the draft, never the profile, when a check fails. This is an instruction, not a
  guarantee. On the web page the person edits the profile in a form instead.
- **No sampling.** MCP has a feature for a server to borrow the client's model. It is deprecated
  since the 2026-07-28 specification and Claude doesn't support it.
- **Stateless.** Each call carries the profile it needs, so the server has no sessions or
  accounts and can restart at any time. The cost is that Claude sends the profile more than once.
- **Links, not files.** Claude shows text and images from a tool, so the PDFs are
  delivered as download links.
- **Two protocol versions.** The SDK answers clients of the 2025 protocol and of 2026-07-28 with
  the same code. The tests cover both.

### Security and personal data

Without a token, anyone with the address can use the server.

| Risk | What it does |
|---|---|
| CVs left on the server | Nothing is written to disk. Only the finished PDFs stay, in memory, and a timer erases them after 15 minutes. |
| Someone else opening a PDF | The link has 192 random bits and is left out of the logs. Whoever has the link can open it, and the tool says so. |
| Personal data in the logs | One line per call with the tool's name and how it ended. No arguments, results or error details. |
| Heavy use | Hourly limits for links and for printed applications, shared by all users: Claude calls from Anthropic's addresses, so a limit per address wouldn't tell people apart. Also limits on the size of requests, profiles and drafts, and 50 MB for waiting PDFs. |
| Links into the server's network | The protections in [Reading a link](#reading-a-link). |
| A post with hidden orders | It is returned inside `<job_post>`, which it can't close, marked as information and not instructions. Whatever Claude makes of it, the checks still run on the draft. |
| Another site's page calling the server | Browser calls are refused unless they come from Claude or `ALLOWED_ORIGINS`. |

The shared limits have a weak side: one person can use up the hour for everyone. For a demo
that is acceptable. A service with real users would need accounts (OAuth) and a limit for each.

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
| `POST /analyze` | Body `{"post": "...", "effort": "low" \| "medium" \| "high", "candidate": {...}, "draft_anyway": false, "ask": false}`, or the post as `text/plain`. `ask` adds `questions` to the answer, a list of `{"topic", "question", "why"}`. `draft_anyway` asks for the drafts even when a hard filter fails. Effort defaults to `high` (the page sends `medium`). Without `candidate` it uses the server's own. |
| `POST /post` | Body `{"url": "https://..."}`. Returns `{"text": "...", "source": "job" \| "page", "truncated": false}`. |
| `POST /compare` | Body `{"posts": ["...", "..."], "effort": "medium", "candidate": {...}}`, 2 to 5 posts. Returns `{"ranking": [{"index": 1, "analysis": {...}, "issues": []}], "model", "usage"}`, best fit first. `index` is the position in the request. A post that failed has `"analysis": null` and an `error`. |
| `POST /mcp` | The [MCP server](#mcp-server-use-it-from-your-own-claude), over Streamable HTTP. |
| `GET /download/<secret>` | A PDF made through `/mcp`, for 15 minutes. |
| `POST /pdf` | Body `{"kind": "cv" \| "letter", "analysis": {...}, "candidate": {...}, "date": "YYYY-MM-DD", "draft_anyway": false}`, with the analysis that `/analyze` returned. Returns the PDF. The checks run again here, so an edited draft that breaks a rule is refused. |

A PDF for the server's own candidate leaves out their email and phone, because any visitor
can print it.

A successful `/analyze` returns:

```json
{
  "analysis": { "company": "...", "fit": "partial", "matches": [], "gaps": [], "draft": {} },
  "issues": [],
  "ok": true,
  "questions": [],
  "offer": { "folder": "01 Northwind Freight", "...": "the draft in cv-generator format, only when ok" },
  "model": "claude-haiku-5-5",
  "usage": { "input_tokens": 4100, "output_tokens": 2300 }
}
```

Errors are JSON `{"error": "..."}`: `400` bad input, `401` missing or wrong token, `413`
body, post or candidate too long, `415` wrong content type, `422` Claude declined, the link can't be read, the file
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
| `DAILY_LIMIT` | `10` | Analyses per day for the whole server, all visitors together (`0` turns it off). A comparison counts as 2. |
| `LINK_LIMIT_PER_HOUR` | `30` | Job posts read from a link, per client per hour (`0` turns it off). They don't use Claude. |
| `MCP_LINKS_PER_HOUR` | `120` | Links read through `/mcp` per hour, all users together (`0` turns it off). |
| `MCP_APPLICATIONS_PER_HOUR` | `60` | CV and letter pairs printed through `/mcp` per hour, all users together (`0` turns it off). |
| `PUBLIC_URL` | `RENDER_EXTERNAL_URL`, or the request's host | The address people use, for the download links `/mcp` gives. Render sets its own, so it is only needed elsewhere. |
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
npm test            # node --test, 215 tests, no network or API key needed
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
| `compare.test.ts` | The order, one call per post, a post that fails, the checks without drafts, and which questions are kept. |
| `link.test.ts` | Addresses that must not be reached (private, mapped, odd spellings, names, redirects), limits, compression, charsets and every error message, against local servers. |
| `html.test.ts` | Text from HTML, broken and hostile pages, and `JobPosting` data. |
| `experience.test.ts` | Date formats in English and Spanish, unclear dates, overlaps and breaks, and that both prompts get the figures. |
| `mcp.test.ts` | The MCP server called by the official MCP client over HTTP, in both protocol versions: from the method to the PDFs, every tool's errors, limits, expired links, the token, other origins, and logs without personal data. |
| `downloads.test.ts` | Links that can't be guessed, files erased on time, and the memory limit. |
| `offer.test.ts` | Mapping to the cv-generator format. |
| `profile.test.ts` | Validation, every edit, warnings and import merging. **Saving writes exactly the same bytes as Python**, so both CLIs can edit the same file. |
| `linkedin.test.ts` | The export from a folder and from a ZIP, the CSV parser (quotes and line breaks), descriptions split into bullets, and the PDF path with a fake client. |
| `server.test.ts` | The HTTP API with a fake `analyze()`: the response shape, plain-text posts, bad input, size limits, the token, per-client and daily limits (and that bad requests don't use them up), forwarded addresses, CORS, refusals and API errors without leaking details, and logs without post or CV text. Also the visitor's candidate, uploads, PDFs, the separate limits and what is left today. |
| `cv.test.ts` | Detecting the kind of file by content, Word text, ZIP bombs, PDFs that are too long or damaged, and what counts as a spent call. |
| `pdf.test.ts` | Reads the text back from the PDFs: every section, missing contact details, accents, long CVs, links, and letters in English and Spanish. |
| `form.test.ts` | The page's form: a profile survives the round trip, loose typing, what is still missing, and how answers enter the profile. |
| `site.test.ts` | Every file the page asks for is served, nothing inline, and the saved examples pass the schema and the checks. |
| `cli.test.ts` | The text report matches Python's line for line, JSON, `--offer`, no PDFs when checks fail, usage errors, and the profile commands end to end. |

## Keeping the ports in sync

When the behavior changes, change it in this order:

1. `shared/` (prompt, candidate format, examples) and the Python model. Then run
   `python -m jobagent.export_schema` to regenerate the JSON Schemas.
2. The Python code and tests.
3. This port. `prompt.test.ts` and `profile.test.ts` fail if the prompt, the schema shape
   or the saved file drift from Python.
