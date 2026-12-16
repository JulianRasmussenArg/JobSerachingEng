# Job application agent — Java

A port of the [Python agent](../python) with the same behavior. It reads the same prompt,
candidate file, output schema and example posts from [`../shared`](../shared), runs the
same checks with the same messages, has the same CLI, and passes the same test cases. The
[main agent README](../README.md) explains *what* the agent does and *why*. This page
covers how the Java version is built and how to run it.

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

- Java 21 or newer, and Maven 3.9 or newer.
- Claude API credentials, only for `analyze` and the PDF profile import: run
  `ant auth login` (browser sign-in with a Claude Console account), or set
  `ANTHROPIC_API_KEY`.
- Python 3 and Chrome, only if you want PDFs (see [PDFs](#pdfs)).

```
cd agent/java
mvn package          # compiles, runs the tests, builds target/jobagent.jar
```

`target/jobagent.jar` is a single runnable JAR with every dependency inside. The
dependencies are the official SDK (`com.anthropic:anthropic-java`), Jackson (already used
by the SDK) and JUnit for the tests. The LinkedIn export is read with `java.util.zip` and a
small CSV parser, so nothing else is needed.

## Usage

The CLI has the same commands and prints the same output as `python -m jobagent`.

```
java -jar target/jobagent.jar analyze ../shared/examples/01-engineering-manager.txt
java -jar target/jobagent.jar analyze POST.txt --json
java -jar target/jobagent.jar analyze POST.txt --offer offer.json   # draft in cv-generator format
java -jar target/jobagent.jar analyze POST.txt --pdf out            # CV + cover letter PDFs
java -jar target/jobagent.jar POST.txt                              # shortcut for analyze
```

| Option | What it does |
|---|---|
| `--json` | Full analysis, issues and token usage as JSON. |
| `--offer FILE` | Write the draft as an offer JSON that `cv-generator/print_offer.py` prints. Only when every check passed. |
| `--pdf DIR` | Print the CV and cover letter to PDF in `DIR` (calls `cv-generator`, see below). |
| `--effort` | `low`, `medium`, `high` (default) or `xhigh`. |

Exit codes: `0` when every check passed; `1` when there are issues, Claude declined, or
the API call failed (missing credentials included, with a hint); `2` for bad usage or a bad
profile edit.

The profile commands are identical to the Python ones. The
[main README](../README.md#the-candidate-profile) explains each of them.

```
java -jar target/jobagent.jar profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip --dry-run
java -jar target/jobagent.jar profile import-linkedin ~/Downloads/Profile.pdf
java -jar target/jobagent.jar profile show
java -jar target/jobagent.jar profile add-job "Engineering Manager — Globex" "2021 – 2024" --key em
java -jar target/jobagent.jar profile lack Go Terraform
java -jar target/jobagent.jar profile --file ~/jobsearch/me.json validate
```

As with Python, `JOBAGENT_PROFILE` points the agent at a candidate file outside the repo.
The JAR finds `agent/shared` by walking up from where it lives and from the working
directory; if you move the JAR elsewhere, set `JOBAGENT_SHARED` to that folder.

Output is always UTF-8 (the profile has accents and dashes). On an old Windows console,
run `chcp 65001` first if you see broken characters.

### As a library

```java
import dev.jobagent.*;

Agent.AnalysisResult r = Agent.analyze(postText);    // one Claude call + the checks
r.analysis().fit();                                  // Fit.yes | Fit.partial | Fit.no
r.issues();                                          // [] when every rule held
r.inputTokens(); r.outputTokens();

Candidate.CandidateFile c = Profiles.load();         // or Profiles.load(Path.of("me.json"))
Profiles.lack(c, "Kafka");
Profiles.save(c, Locations.defaultProfile());
```

`Agent.analyze(post, candidate, effort, caller)` takes the candidate and an
`Agent.Caller` (one method: send the request, return the response). Use
`Agent.caller(client)` with your own `AnthropicClient`, or a lambda in tests. A web server
can keep several profiles in memory and share one client.

## How the code maps to the Python version

| Java (`src/main/java/dev/jobagent/`) | Python (`jobagent/`) | What it does |
|---|---|---|
| `Agent.java` | `agent.py` | The Claude call, refusal and truncation handling, then the checks. |
| `Schema.java` | `schema.py` | The output contract, as Java records. |
| `Checks.java` | `checks.py` | The guardrails. Same rules, same issue messages, same order. |
| `Prompt.java` | `prompt.py`, `candidate.py` | Profile text for the prompt, role lookups, fills `shared/system_prompt.md`. |
| `Candidate.java` | `profile.py` (models) | The candidate file as Java classes. |
| `Profiles.java` | `profile.py` (functions) | Load, validate, edit, merge and save the candidate file. |
| `LinkedIn.java` | `linkedin.py` | LinkedIn data export (CSV parser included) and profile PDF. |
| `Offer.java` | `offer.py` | Draft to cv-generator offer. |
| `Cli.java` | `__main__.py` | Command line. |
| `PyJson.java` | — | Writes JSON byte-for-byte like Python's `json.dumps(indent=2)`. |
| `Locations.java` | — | Locates `agent/shared` and the default profile. |
| `ProfileException.java` | `KeyError` / `ValueError` | A bad edit or an invalid file. The CLI prints it and exits with 2. |

Differences forced by the language:

- **The candidate is passed in, not global.** Python loads the candidate once at import.
  Here `Agent.analyze()` and `Checks.check()` take it as an argument, so tests never
  depend on `JOBAGENT_PROFILE`.
- **Enum constants are lowercase** (`Fit.yes`, `Language.es`). The SDK writes enum values
  in the JSON Schema from the constant names, and the contract says `"yes"` and `"es"`.
- **The candidate file is a set of mutable classes** with public fields, edited in place
  by `Profiles` and validated before every save, which mirrors how the Python functions
  edit the Pydantic model.
- **PDFs go through Python.** The PDF builder is Python, so `--pdf` writes an offer JSON
  and calls `cv-generator/print_offer.py` (see below).

## The Claude call

```java
MessageCreateParams.builder()                         // com.anthropic.models.beta.messages
        .model("claude-opus-5-5")
        .maxTokens(16000L)
        .system(Prompt.systemPrompt(candidate))
        .addUserMessage(Prompt.userMessage(post))
        .outputConfig(FitAnalysis.class, BetaOutputConfig.Effort.of("high"), JsonSchemaLocalValidation.YES)
        .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01)
        .fallbacksDefault()
        .build();
client.beta().messages().create(params);              // StructuredMessage<FitAnalysis>
```

- `outputConfig(FitAnalysis.class, ...)` makes the SDK derive the JSON Schema from the
  records in `Schema.java`, send it as structured output, and parse the answer back into a
  `FitAnalysis`. `JsonSchemaLocalValidation.YES` checks the schema locally first.
- `fallbacksDefault()` with the `server-side-fallback-2026-07-01` beta: if a safety
  classifier declines, the API retries on a fallback model in the same call. A refusal
  that still happens throws `Agent.Refused`.
- `stop_reason` `max_tokens`, or an answer that does not parse, throws
  `IllegalStateException` instead of returning half a result.

The PDF profile import sends the PDF as a base64 `document` block with the same
structured-output call (`LinkedIn.Extracted` records, effort `low`). Job keys are
regenerated in code after extraction.

## JSON and the candidate file

The Python, TypeScript and Java CLIs can edit the same candidate file. To keep that clean,
`Profiles.save()` writes exactly the bytes Python writes: same key order, 2-space indent,
`"key": value`, no `null` fields, non-ASCII left as is, a trailing newline, and an atomic
rename. Jackson's own pretty printer differs (`"key" : value`, arrays on one line), so
`PyJson` writes the JSON by hand. `--json` and `--offer` use it too.

## PDFs

`cv-generator` (Python, headless Chrome) prints the PDFs for every port, so the CVs look
the same whichever language drafted them.

```
java -jar target/jobagent.jar analyze POST.txt --pdf out
```

This writes the offer JSON to a temp file and runs
`python3 ../../cv-generator/print_offer.py OFFER.json out` with the same `JOBAGENT_PROFILE`.
Set `PYTHON` to use another interpreter, and `CHROME` if Chrome isn't on the PATH. To
print by hand:

```
java -jar target/jobagent.jar analyze POST.txt --offer offer.json
python ../../cv-generator/print_offer.py offer.json out
```

## Tests

```
mvn test            # JUnit 5, 80 tests, no network or API key needed
```

The fixtures are the Python ones (`../python/tests/fixtures`): the same good answer, the
same broken variants and the same fake LinkedIn export. Fake API responses are real SDK
`BetaMessage` objects built from JSON, so the parsing path is the SDK's own.

| File | Covers |
|---|---|
| `ChecksTest` | Every guardrail, one broken variant per rule (same cases as Python). |
| `AgentTest` | The request sent to the API (model, effort, structured output, fallbacks, beta header), refusals, truncated and malformed answers, empty posts, unknown effort. |
| `PromptTest` | The template is fully filled and keeps contact details out. **The prompt is byte-for-byte equal to the Python one** (runs Python if available, skips otherwise). **The schema the SDK sends has the same shape as `shared/fit_analysis.schema.json`**: types, properties, required fields, enums and the nullable draft. |
| `OfferTest` | Mapping to the cv-generator format, folder names with accents. |
| `ProfilesTest` | Validation, defaults, every edit, warnings and import merging. **Saving writes exactly the same bytes as Python.** |
| `PyJsonTest` | The JSON writer matches `json.dumps(indent=2, ensure_ascii=False)`, checked against Python itself when available. |
| `LinkedInTest` | The export from a folder and from a ZIP, the "Notes:" header, the CSV parser (quotes and line breaks), descriptions split into bullets, and the PDF path with a fake caller. |
| `CliTest` | The text report matches Python's line for line, JSON, `--offer`, no PDFs when checks fail, usage errors, and the profile commands end to end. |

## Keeping the ports in sync

When the behavior changes, change it in this order:

1. `shared/` (prompt, candidate format, examples) and the Python model. Then run
   `python -m jobagent.export_schema` to regenerate the JSON Schemas.
2. The Python code and tests.
3. The ports. `PromptTest` and `ProfilesTest` fail if the prompt, the schema shape or the
   saved file drift from Python.
