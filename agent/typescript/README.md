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
schema and its validation) and `fflate` (reading the LinkedIn export ZIP).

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
| `paths.ts` | — | Locates `agent/shared` and the default profile. |
| `index.ts` | `__init__.py` | Public API. |

Two small differences, both forced by the language:

- **The candidate is passed in, not global.** Python loads the candidate once at import.
  Here `analyze()` and `check()` take it as an argument, defaulting to `profile.load()`,
  so tests never depend on `JOBAGENT_PROFILE`.
- **PDFs go through Python.** The PDF builder is Python, so `--pdf` writes an offer JSON
  and calls `cv-generator/print_offer.py` (see below).

## The Claude call

```ts
client.beta.messages.parse({
  model: "claude-opus-5-5",
  max_tokens: 16000,
  system: systemPrompt(candidate),
  messages: [{ role: "user", content: userMessage(post) }],
  output_config: { effort: "high", format: betaZodOutputFormat(FitAnalysis) },
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
});
```

- `betaZodOutputFormat` turns the Zod schema into a structured-output JSON Schema, and the
  SDK parses the answer into `parsed_output`. The agent validates it again with
  `FitAnalysis.parse()` before the checks run.
- `fallbacks: "default"`: if a safety classifier declines, the API retries on a fallback
  model in the same call. A refusal that still happens throws `Refused`.
- `stop_reason: "max_tokens"` or an unparsable answer throws instead of returning half a
  result.

The PDF profile import uses `client.messages.parse` with the PDF as a base64 `document`
block, `effort: "low"` and `zodOutputFormat`. Job keys are regenerated in code after
extraction.

## PDFs

`cv-generator` (Python, headless Chrome) prints the PDFs for every port, so the CVs look
the same whichever language drafted them.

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
npm test            # node --test, 70 tests, no network or API key needed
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
| `cli.test.ts` | The text report matches Python's line for line, JSON, `--offer`, no PDFs when checks fail, usage errors, and the profile commands end to end. |

## Keeping the ports in sync

When the behavior changes, change it in this order:

1. `shared/` (prompt, candidate format, examples) and the Python model. Then run
   `python -m jobagent.export_schema` to regenerate the JSON Schemas.
2. The Python code and tests.
3. This port. `prompt.test.ts` and `profile.test.ts` fail if the prompt, the schema shape
   or the saved file drift from Python.
