# Job application agent

The agent behind my job search, as code. Give it a job post and it:

1. **Checks the hard filters** (fully remote and open to my country, no must-have technology
   I have never used, not a disguised sales role).
2. **Matches every requirement to evidence**: a specific role in the candidate's history,
   or a gap explained in plain words.
3. **Drafts a tailored CV and cover letter** that reorder and reword real experience only.
   The letter always has one paragraph that names the gaps.
4. **Verifies its own answer in code**. Deterministic checks catch invented numbers,
   technologies the candidate doesn't have, citations to roles that don't exist, and
   drafts for posts that should have been rejected.
5. **Prints the PDFs** with the existing [`cv-generator`](../cv-generator), only if every
   check passed.

A human (me) reviewed every result before anything was sent. The agent drafts and checks;
it never applies on its own.

The candidate in this repo is fictional (Alex Sample). Everything runs as-is.

## Contents

- [How it works](#how-it-works)
- [Folder layout](#folder-layout)
- [Setup](#setup)
- [Usage](#usage)
- [The output contract](#the-output-contract)
- [The guardrails](#the-guardrails)
- [Tests](#tests)
- [Using your own data](#using-your-own-data)
- [Porting to other languages](#porting-to-other-languages)
- [Design decisions](#design-decisions)
- [Limits and next steps](#limits-and-next-steps)

## How it works

```mermaid
flowchart LR
    P[Job post] --> M
    C[shared/candidate.json] --> S[System prompt<br>shared/system_prompt.md]
    S --> M[Claude<br>structured output]
    M --> A[FitAnalysis<br>shared/fit_analysis.schema.json]
    A --> K{Code checks}
    K -- issues --> R[Report the issues<br>no PDFs]
    K -- all rules held --> G[cv-generator<br>CV + cover letter PDF]
    G --> H[Human review]
```

One request per post. The system prompt carries the candidate profile, the search criteria
and the rules. The post goes in the user message, wrapped in `<job_post>` tags and treated
as data, so instructions hidden inside a post (some posts address AI tools directly) are
ignored.

Claude answers in a fixed JSON shape (structured outputs). The SDK validates it against the
Pydantic model, so the code never parses free text. Then `checks.py` re-verifies the rules
that matter most. The model is asked to follow them, and the code makes sure it did.

The request uses:

| Setting | Value | Why |
|---|---|---|
| Model | `claude-opus-5-5` | Best reasoning per cost for reading long posts and judging fit. |
| Effort | `high` (CLI flag `--effort`) | Fit judgment and honest drafting are worth the extra thinking. `medium` is a cheaper option for batch runs. |
| Output | `output_format=FitAnalysis` | Structured outputs: the answer always parses. |
| Fallbacks | `fallbacks="default"` (beta `server-side-fallback-2026-07-01`) | If a safety classifier declines, the API retries on a fallback model in the same call. A refusal that still happens raises `Refused`. |

## Folder layout

```
agent/
├── README.md                  this file
├── shared/                    language-neutral: every implementation reads these
│   ├── candidate.json         profile, skills, what the candidate lacks, search criteria
│   ├── system_prompt.md       the prompt template ({{placeholders}})
│   ├── fit_analysis.schema.json   the output contract (JSON Schema)
│   └── examples/              fictional job posts, one per rule
└── python/
    ├── requirements.txt
    ├── jobagent/
    │   ├── __init__.py        public API: analyze(), AnalysisResult, Refused
    │   ├── __main__.py        command line
    │   ├── agent.py           the Claude call
    │   ├── candidate.py       loads shared/candidate.json
    │   ├── prompt.py          fills shared/system_prompt.md
    │   ├── schema.py          Pydantic model of the contract
    │   ├── checks.py          the guardrails
    │   ├── offer.py           analysis -> cv-generator offer dict
    │   └── export_schema.py   regenerates shared/fit_analysis.schema.json
    └── tests/                 unit tests, no network needed
```

`cv-generator/sample_profile.py` also reads `shared/candidate.json`, so the CV the agent
drafts and the PDF it prints use the same work history.

## Setup

Python 3.10 or newer. Chrome or Chromium is needed only for the PDFs.

```
cd agent/python
pip install -r requirements.txt
```

Credentials for the Claude API: run `ant auth login` (browser sign-in with a Claude
Console account), or set `ANTHROPIC_API_KEY`. The SDK picks up either one.

## Usage

### Command line

Run from `agent/python`:

```
python -m jobagent ../shared/examples/01-engineering-manager.txt
```

```
Engineering Manager, Platform at Northwind Freight: fit PARTIAL
  Management, delivery and backend stack match. Gaps: React only for maintenance and no Terraform, both nice to have.
  MATCH  3+ years managing software engineers  [em]
  MATCH  Node.js / TypeScript backend  [dev]
  MATCH  AWS (Lambda, API Gateway, RDS)  [skills]
  GAP    React: Only minor features and maintenance.
  GAP    Terraform: Not in my experience.
Checks: all rules held
Tokens: 4100 in, 2300 out (claude-opus-5-5)
```

*(This is the report format, printed from the test fixture with illustrative token counts.
A real run words things differently each time.)*

| Option | What it does |
|---|---|
| `POST` | A text file with the job post, or `-` to read stdin. |
| `--pdf DIR` | Also print the CV and cover letter to PDF in `DIR` (only if every check passed). |
| `--json` | Print the full analysis, the issues and token usage as JSON. |
| `--effort` | `low`, `medium`, `high` (default) or `xhigh`. |

The exit code is `0` when every check passed and `1` when there are issues. That makes the
CLI easy to use in scripts and CI.

### As a library

```python
from jobagent import analyze, Refused

result = analyze(post_text)            # one call to Claude + the checks
result.analysis.fit                    # "yes" | "partial" | "no"
result.analysis.gaps                   # list of Gap(requirement, mandatory, note)
result.issues                          # [] when every rule held
result.input_tokens, result.output_tokens
```

`analyze()` has no CLI or web dependencies on purpose. A web API is a thin wrapper:

```python
# Sketch of the next step, not in the repo yet
@app.post("/analyze")
def analyze_endpoint(body: PostIn):
    r = analyze(body.text)
    return {"analysis": r.analysis.model_dump(), "issues": r.issues}
```

Pass `client=` to reuse an `anthropic.Anthropic` instance, or to inject a fake in tests.

## The output contract

`shared/fit_analysis.schema.json` is the single source of truth for what the agent returns,
in every language. In Python it is generated from `jobagent/schema.py`. A unit test fails if
the two drift apart.

| Field | Meaning |
|---|---|
| `company`, `role`, `location`, `salary` | As the post states them. Salary is recorded, never used to discard. |
| `fit` | `yes` (minor gaps at most), `partial` (a relevant gap), `no` (a hard filter failed). |
| `reason` | One or two sentences that always say what is missing. |
| `hard_filters_failed` | Why the post is out. Not empty exactly when `fit` is `no`. |
| `matches[]` | `requirement`, `evidence`, `source` (a role key such as `em`, or `skills`). |
| `gaps[]` | `requirement`, `mandatory`, `note`. |
| `draft` | `null` when `fit` is `no`. Otherwise: `headline`, `summary`, `competencies`, `bullets` grouped by role key, `skills`, and `letter` (`language`, `company`, `role`, `paragraphs`, `gaps_paragraph`). |

## The guardrails

The prompt states the rules. `checks.py` verifies them on every answer:

| Check | Catches |
|---|---|
| Hard filters are consistent | `fit: no` with no reason; a failed filter with `fit: yes`; a CV drafted for a rejected post; a passing post with no draft. |
| Citations exist | A match or a bullet that points to a role key that isn't in the profile. |
| Numbers come from the source | A bullet with a number that doesn't appear in *that role's* text (a team of 10 can't move to another job), or a summary number that isn't anywhere in the profile. |
| No missing technologies | Anything in `not_in_profile` (Go, Terraform, Kafka...) claimed in the headline, summary, competencies, bullets or skills. The match is case-sensitive and whole-word, so "Go" the language is caught but "go deep" and "Google" are not. |
| The letter names the gaps | When there are gaps, `gaps_paragraph` must point to a real paragraph. Missing technologies may only appear in that paragraph. |

When a check fails, the CLI prints the issues and refuses to print PDFs. These checks are
deliberately simple and deterministic. They don't judge tone or relevance, which stays with
the human reviewer.

## Tests

```
cd agent/python
python -m unittest discover -s tests -t .
```

39 tests, no network and no API key needed. Claude is replaced by a fake client.

| File | Covers |
|---|---|
| `test_checks.py` | Each guardrail, with a passing fixture and one broken variant per rule. |
| `test_prompt.py` | The template is fully filled, lists every role key, keeps contact details out, and states the core rules. The shared JSON Schema matches the Pydantic model. |
| `test_agent.py` | The request sent to the API (model, structured output, effort, fallbacks), refusals, truncated answers, and empty posts. |
| `test_offer.py` | The mapping to `cv-generator` and the rendered CV and letter HTML. |
| `test_cli.py` | Text and JSON reports, exit codes, and no PDFs when checks fail or the post was rejected. |

The fixture `tests/fixtures/good_analysis.json` is a hand-written answer for example 01.
Each test changes one field and checks that exactly the right issue appears.

These are unit tests of the code around the model. Measuring the model's own judgment, with
real calls over the example posts, is the job of evals. Those are the next step (see below).

## Using your own data

1. Replace `shared/candidate.json` with your profile. Keep the `key` of each job short
   (`current`, `em`...): the model cites it.
2. Be strict with `not_in_profile` and `limited`. They are what keeps the drafts honest.
3. Adjust `criteria` (work model, country, target roles).
4. Run the tests: `test_checks.py` uses the sample profile, so update the fixture if you
   change job keys.

## Porting to other languages

The plan is to add `typescript/`, `java/` and `csharp/` next to `python/`. Everything in
`shared/` is already language-neutral, so a port only needs to:

1. Load `shared/candidate.json` and build the profile text the same way as
   `candidate.profile_text()`.
2. Fill `shared/system_prompt.md` by replacing each `{{name}}` placeholder.
3. Call the Messages API with the official SDK for that language, using
   `shared/fit_analysis.schema.json` as the structured-output schema, the same model,
   effort and fallbacks.
4. Port `checks.py`. It is about 80 lines of plain logic. Reuse
   `tests/fixtures/good_analysis.json` and the same broken variants, so every language
   passes the same test cases.

## Design decisions

- **One call, not a loop.** Analyzing one post is a fixed pipeline, so a single structured
  request is cheaper, faster and easier to test than a tool-calling loop. The "agent" part
  is the judgment the model makes inside that call, plus the checks and the human review
  around it.
- **Rules in the prompt, enforcement in code.** The prompt asks for honesty, and the code
  verifies the parts that can be verified. A model that occasionally slips can't put an
  invented metric on a CV.
- **Gaps are a feature.** Every letter names what's missing. In my real search that
  started as a correction: early drafts oversold technologies I had only maintained. I
  turned that correction into a rule, and then into a check.
- **Shared files over shared code.** The prompt, profile, schema and examples are plain
  files, so the Python, TypeScript, Java and C# versions behave the same and are tested
  against the same cases.
- **Fictional data in the repo.** The real profile and the real board of offers stay
  private.

## Limits and next steps

- The checks are textual. A claim reworded without numbers or technology names (for
  example, overstating seniority) still needs a human eye.
- Fetching posts from job boards is not here. In my search that was a scheduled task with
  browser access (see [`docs/daily-search-task.md`](../docs/daily-search-task.md)). This
  agent starts from the post text.
- Next: evals over `shared/examples` with real calls, a FastAPI `/analyze` endpoint
  around `analyze()`, and the TypeScript, Java and C# ports.
