# Job application agent — C#

A port of the [Python agent](../python) with the same behavior. It reads the same prompt,
candidate file, output schema and example posts from [`../shared`](../shared), runs the
same checks with the same messages, has the same CLI, and passes the same test cases. The
[main agent README](../README.md) explains *what* the agent does and *why*. This page
covers how the C# version is built and how to run it.

## Contents

- [Requirements and setup](#requirements-and-setup)
- [Usage](#usage)
- [How the code maps to the Python version](#how-the-code-maps-to-the-python-version)
- [The Claude call](#the-claude-call)
- [JSON and the candidate file](#json-and-the-candidate-file)
- [PDFs](#pdfs)
- [Tests](#tests)
- [Keeping the ports in sync](#keeping-the-ports-in-sync)

## Requirements and setup

- .NET 10 SDK.
- Claude API credentials, only for `analyze` and the PDF profile import: run
  `ant auth login` (browser sign-in with a Claude Console account), or set
  `ANTHROPIC_API_KEY`.
- Python 3 and Chrome, only if you want PDFs (see [PDFs](#pdfs)).

```
cd agent/csharp
dotnet build
dotnet test
```

The only runtime dependency is the official SDK (NuGet package `Anthropic`). JSON uses
`System.Text.Json` and the LinkedIn export ZIP uses `System.IO.Compression`, both part of
.NET. Tests use xUnit v3.

```
agent/csharp/
├── JobAgent.slnx
├── global.json                 dotnet test uses Microsoft.Testing.Platform
├── src/JobAgent/               the agent and its CLI (builds an executable named jobagent)
└── tests/JobAgent.Tests/       xUnit tests
```

## Usage

The CLI has the same commands and prints the same output as `python -m jobagent`. Run it
with `dotnet run --project src/JobAgent --`, or build once and call
`src/JobAgent/bin/Debug/net10.0/jobagent` directly (`jobagent.exe` on Windows).

```
dotnet run --project src/JobAgent -- analyze ../shared/examples/01-engineering-manager.txt
dotnet run --project src/JobAgent -- analyze POST.txt --json
dotnet run --project src/JobAgent -- analyze POST.txt --offer offer.json   # draft in cv-generator format
dotnet run --project src/JobAgent -- analyze POST.txt --pdf out            # CV + cover letter PDFs
dotnet run --project src/JobAgent -- POST.txt                              # shortcut for analyze
```

| Option | What it does |
|---|---|
| `--json` | Full analysis, issues and token usage as JSON. |
| `--offer FILE` | Write the draft as an offer JSON that `cv-generator/print_offer.py` prints. Only when every check passed. |
| `--pdf DIR` | Print the CV and cover letter to PDF in `DIR` (calls `cv-generator`, see below). |
| `--effort` | `low`, `medium`, `high` (default) or `xhigh`. |

Exit codes: `0` when every check passed; `1` when there are issues, Claude declined, or
the API call failed (missing credentials included, with a hint); `2` for bad usage, a file
that can't be read, or a bad profile edit.

The profile commands are identical to the Python ones. The
[main README](../README.md#the-candidate-profile) explains each of them.

```
jobagent profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip --dry-run
jobagent profile import-linkedin ~/Downloads/Profile.pdf
jobagent profile show
jobagent profile add-job "Engineering Manager — Globex" "2021 – 2024" --key em
jobagent profile lack Go Terraform
jobagent profile --file ~/jobsearch/me.json validate
```

As with Python, `JOBAGENT_PROFILE` points the agent at a candidate file outside the repo.
The program finds `agent/shared` by walking up from its build folder and from the working
directory; if you copy the binary elsewhere, set `JOBAGENT_SHARED` to that folder.

Output is always UTF-8 (the profile has accents and dashes). On an old Windows console,
run `chcp 65001` first if you see broken characters.

### As a library

```csharp
using JobAgent;

AnalysisResult r = await Agent.Analyze(postText);     // one Claude call + the checks
r.Analysis.Fit;                                       // Fit.Yes | Fit.Partial | Fit.No
r.Issues;                                             // empty when every rule held
(r.InputTokens, r.OutputTokens);

CandidateFile c = Profiles.Load();                    // or Profiles.Load("me.json")
Profiles.Lack(c, "Kafka");
Profiles.Save(c);
```

`Agent.Analyze(post, candidate, effort, caller)` takes the candidate and an
`Agent.Caller` delegate (send the request, return the response). Use
`Agent.ForClient(client)` with your own `AnthropicClient`, or a lambda in tests. A web
server can keep several profiles in memory and share one client.

## How the code maps to the Python version

| C# (`src/JobAgent/`) | Python (`jobagent/`) | What it does |
|---|---|---|
| `Agent.cs` | `agent.py` | The Claude call, refusal and truncation handling, then the checks. |
| `Schema.cs` | `schema.py` | The records the answer is parsed into. |
| `OutputSchema.cs` | `export_schema.py` (in reverse) | Sends `shared/fit_analysis.schema.json` as the structured-output schema. |
| `Checks.cs` | `checks.py` | The guardrails. Same rules, same issue messages, same order. |
| `Prompt.cs` | `prompt.py`, `candidate.py` | Profile text for the prompt, role lookups, fills `shared/system_prompt.md`. |
| `Candidate.cs` | `profile.py` (models) | The candidate file as C# classes, and `ProfileException`. |
| `Profiles.cs` | `profile.py` (functions) | Load, validate, edit, merge and save the candidate file. |
| `LinkedIn.cs` | `linkedin.py` | LinkedIn data export (CSV parser included) and profile PDF. |
| `Offer.cs` | `offer.py` | Draft to cv-generator offer. |
| `Cli.cs`, `Program.cs` | `__main__.py` | Command line. |
| `PyJson.cs` | — | Writes JSON byte-for-byte like Python's `json.dumps(indent=2)`. |
| `Locations.cs` | — | Locates `agent/shared` and the default profile. |

Differences forced by the language:

- **The schema is the shared file, not generated.** The C# SDK takes a structured-output
  schema as JSON, with no helper that derives one from classes. So `OutputSchema` sends
  `shared/fit_analysis.schema.json` itself, made strict like the Python SDK does
  (`additionalProperties: false` on every object, titles dropped). The records in
  `Schema.cs` only parse the answer, and a test checks that they read and write every field
  of the contract.
- **Parsing is strict.** `RespectNullableAnnotations` and `required` members make a missing
  field or a `null` where text is required fail, like Pydantic validation.
- **The candidate is passed in, not global.** Python loads the candidate once at import.
  Here `Agent.Analyze()` and `Checks.Check()` take it as an argument, so tests never
  depend on `JOBAGENT_PROFILE`.
- **`skills` and `limited` are `OrderedDictionary`**, so an entry that is removed and added
  again goes last, as in a Python dict, and the saved file matches.
- **PDFs go through Python.** The PDF builder is Python, so `--pdf` writes an offer JSON
  and calls `cv-generator/print_offer.py` (see below).

## The Claude call

```csharp
using Anthropic.Models.Beta.Messages;

await client.Beta.Messages.Create(new MessageCreateParams
{
    Model = "claude-opus-5-5",
    MaxTokens = 16000,
    System = Prompt.SystemPrompt(candidate),
    Messages = [new BetaUserMessageParam { Content = Prompt.UserMessage(post) }],
    OutputConfig = new BetaOutputConfig
    {
        Effort = Effort.High,
        Format = new BetaJsonOutputFormat { Schema = OutputSchema.ForSdk(OutputSchema.FitAnalysis) },
    },
    Betas = ["server-side-fallback-2026-07-01"],
    Fallbacks = new Default(),
});
```

- The answer is the first text block, parsed with `System.Text.Json` into `FitAnalysis`.
- `Fallbacks = new Default()` with the `server-side-fallback-2026-07-01` beta: if a safety
  classifier declines, the API retries on a fallback model in the same call. A refusal
  that still happens throws `RefusedException`.
- `stop_reason` `max_tokens`, or an answer that does not parse, throws
  `InvalidOperationException` instead of returning half a result.

The PDF profile import sends the PDF as a base64 document block
(`BetaRequestDocumentBlock` with `BetaBase64PdfSource`) with the same structured-output
call (`LinkedIn.Extracted`, effort `low`). Job keys are regenerated in code after
extraction.

## JSON and the candidate file

The Python, TypeScript, Java and C# CLIs can edit the same candidate file. To keep that
clean, `Profiles.Save()` writes exactly the bytes Python writes: same key order, 2-space
indent, `"key": value`, no `null` fields, non-ASCII left as is, a trailing newline, and an
atomic rename. `System.Text.Json`'s indented writer differs (`—` escapes, different
spacing), so `PyJson` writes the JSON by hand. `--json` and `--offer` use it too.

## PDFs

`cv-generator` (Python, headless Chrome) prints the PDFs for every port, so the CVs look
the same whichever language drafted them.

```
jobagent analyze POST.txt --pdf out
```

This writes the offer JSON to a temp file and runs
`python3 ../../cv-generator/print_offer.py OFFER.json out` with the same `JOBAGENT_PROFILE`.
Set `PYTHON` to use another interpreter (for example `python` on Windows), and `CHROME` if
Chrome isn't on the PATH. To print by hand:

```
jobagent analyze POST.txt --offer offer.json
python ../../cv-generator/print_offer.py offer.json out
```

## Tests

```
dotnet test         # xUnit v3, 90 tests, no network or API key needed
```

The fixtures are the Python ones (`../python/tests/fixtures`): the same good answer, the
same broken variants and the same fake LinkedIn export. Fake API responses are real SDK
`BetaMessage` objects built from JSON, so the parsing path is the SDK's own.

| File | Covers |
|---|---|
| `ChecksTests` | Every guardrail, one broken variant per rule (same cases as Python). |
| `AgentTests` | The request sent to the API (model, effort, structured output, fallbacks, beta), refusals, truncated, malformed and null-field answers, empty posts, unknown effort. |
| `PromptTests` | The template is fully filled and keeps contact details out. **The prompt is byte-for-byte equal to the Python one** (runs Python if available, skips otherwise). **The request sends the shared schema, strict**, and the records read and write every field of the contract. |
| `OfferTests` | Mapping to the cv-generator format, folder names with accents. |
| `ProfilesTests` | Validation, defaults, every edit, warnings and import merging. **Saving writes exactly the same bytes as Python.** |
| `PyJsonTests` | The JSON writer matches `json.dumps(indent=2, ensure_ascii=False)`, checked against Python itself when available. |
| `LinkedInTests` | The export from a folder and from a ZIP, the "Notes:" header, the CSV parser (quotes and line breaks), descriptions split into bullets, and the PDF path with a fake caller. |
| `CliTests` | The text report matches Python's line for line, JSON, `--offer`, no PDFs when checks fail, usage errors, and the profile commands end to end. |

## Keeping the ports in sync

When the behavior changes, change it in this order:

1. `shared/` (prompt, candidate format, examples) and the Python model. Then run
   `python -m jobagent.export_schema` to regenerate the JSON Schemas. This port sends the
   regenerated schema as is.
2. The Python code and tests.
3. The ports. `PromptTests` and `ProfilesTests` fail if the prompt, the contract fields or
   the saved file drift from Python.
