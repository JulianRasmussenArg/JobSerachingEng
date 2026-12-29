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

It also manages the candidate profile it works from: create it by hand, import it from
LinkedIn (the official data export, or the profile PDF), and edit it from the command line.

After applying, it **tracks each application** by status (found, applied, interview,
offer, rejected, discarded) with its next action, and **drafts a short follow-up** when a
company hasn't answered in 10 days, at most two per application. It drafts the follow-up;
it never sends it.

A human (me) reviewed every result before anything was sent. The agent drafts and checks;
it never applies on its own.

The candidate in this repo is fictional (Alex Sample). Everything runs as-is.

## Contents

- [How it works](#how-it-works)
- [Folder layout](#folder-layout)
- [Setup](#setup)
- [Usage](#usage)
- [The candidate profile](#the-candidate-profile)
- [Tracking applications and follow-ups](#tracking-applications-and-follow-ups)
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
| Model | `claude-opus-5-5` | Best reasoning per cost for reading long posts and judging fit. The TypeScript version defaults to `claude-haiku-5-5` because it runs as a public demo ([why and how to change it](typescript/README.md#the-model)). |
| Effort | `high` (CLI flag `--effort`) | Fit judgment and honest drafting are worth the extra thinking. `medium` is a cheaper option for batch runs. |
| Output | `output_format=FitAnalysis` | Structured outputs: the answer always parses. |
| Fallbacks | `fallbacks="default"` (beta `server-side-fallback-2026-07-01`) | If a safety classifier declines, the API retries on a fallback model in the same call. A refusal that still happens raises `Refused`. |

## Folder layout

```
agent/
├── README.md                  this file
├── shared/                    language-neutral: every implementation reads these
│   ├── candidate.json         profile, skills, what the candidate lacks, search criteria
│   ├── candidate.schema.json  the format of candidate.json (JSON Schema)
│   ├── system_prompt.md       the prompt template ({{placeholders}})
│   ├── fit_analysis.schema.json   the output contract (JSON Schema)
│   ├── tracker.schema.json    the format of the applications tracker (JSON Schema)
│   └── examples/              fictional job posts, one per rule
├── typescript/                the same agent in TypeScript (see typescript/README.md)
├── java/                      the same agent in Java (see java/README.md)
├── csharp/                    the same agent in C# (see csharp/README.md)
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
    │   ├── profile.py         create, validate, edit and merge the candidate file
    │   ├── linkedin.py        import from the LinkedIn data export or profile PDF
    │   ├── tracker.py         application statuses, next actions and follow-up drafts
    │   └── export_schema.py   regenerates the JSON Schemas in shared/
    └── tests/                 unit tests, no network needed
        └── fixtures/          a hand-written answer and a fake LinkedIn export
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
python -m jobagent analyze ../shared/examples/01-engineering-manager.txt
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
| `--track` | Also add the post to the applications tracker as `found` (or `discarded` if it failed a hard filter). `--tracker PATH` picks the file. |

The exit code is `0` when every check passed and `1` when there are issues. That makes the
CLI easy to use in scripts and CI. `python -m jobagent POST.txt` (without `analyze`) still
works as a shortcut.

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

## The candidate profile

Everything the agent knows about the candidate lives in one JSON file,
`shared/candidate.json` by default. To keep your real profile out of git, put it anywhere
else and point `JOBAGENT_PROFILE` at it:

```
export JOBAGENT_PROFILE=~/jobsearch/me.json        # Windows: set JOBAGENT_PROFILE=...
```

The file has four parts, described by `shared/candidate.schema.json`:

| Part | What it holds | Where it comes from |
|---|---|---|
| `profile` | Name, contact, jobs (each with a short `key`, title, dates, intro and bullets), education, certifications, languages. This is what the CV prints. | LinkedIn import, or by hand |
| `skills` | Skill categories the candidate can claim. | LinkedIn adds a "From LinkedIn" category; you curate the rest |
| `not_in_profile`, `limited` | What the candidate lacks, and what they only know a little. The guardrails use these. | **Only you.** LinkedIn can't know your gaps. |
| `criteria` | Work model, country to hire from, target roles, salary rule. | By hand |

### Import from LinkedIn

There are two ways, and both start from files LinkedIn gives you. Nothing logs in to
LinkedIn or scrapes it, which its terms don't allow.

**The data export (recommended).** On LinkedIn go to *Settings > Data privacy > Get a copy
of your data*, and pick the data you want or the full archive. LinkedIn emails a ZIP, usually
within minutes for the basic data. Import it as is:

```
python -m jobagent profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip --dry-run
python -m jobagent profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip
```

This reads `Profile.csv`, `Positions.csv`, `Education.csv`, `Skills.csv`, `Languages.csv`,
`Certifications.csv` and `Email Addresses.csv` with plain code: no model, no network, the
same result every time. Each position's description becomes an intro line and bullets,
split on line breaks and list markers. Column names are matched loosely because LinkedIn
has changed them over time.

**The profile PDF.** On your profile click *More > Save to PDF*, then:

```
python -m jobagent profile import-linkedin ~/Downloads/Profile.pdf
```

The PDF has no structure, so Claude reads it (`claude-opus-5-5`, low effort, structured
output) and is told to copy facts exactly as written. Job keys are regenerated in code so
they are always valid and unique. This needs API credentials. Check the result with
`profile show`.

**What an import changes.** It replaces the work history, education, certifications and
languages. It keeps `not_in_profile`, `limited` and `criteria` as they are, keeps contact
details the import doesn't have, and never overwrites a skill category you wrote. Run with
`--dry-run` first to see the result without saving.

### Edit from the command line

```
python -m jobagent profile init "Alex Sample"                 # empty profile (--force to replace)
python -m jobagent profile show                               # readable view, numbered bullets
python -m jobagent profile show --json
python -m jobagent profile validate                           # schema check + warnings

python -m jobagent profile set location "Springfield (Remote)"
python -m jobagent profile set hire_from Argentina
python -m jobagent profile set target_roles "Engineering Manager, Tech Lead"

python -m jobagent profile add-job "Engineering Manager — Globex" "2021 – 2024" --key em
python -m jobagent profile edit-job em --dates "2021 – 2025" --new-key globex-em
python -m jobagent profile add-bullet globex-em "Defined roadmaps, KPIs and delivery metrics."
python -m jobagent profile remove-bullet globex-em 2
python -m jobagent profile remove-job globex-em

python -m jobagent profile skill Backend "Node.js, Spring Boot, REST"
python -m jobagent profile lack Go Terraform Kafka            # never claimed, always a gap
python -m jobagent profile unlack Kafka
python -m jobagent profile limit React "minor features and maintenance only"
```

Add `--file PATH` after `profile` to edit another file. Every change is validated before
it is saved (job keys must be unique, lowercase letters, digits or `-`), and the file is
written atomically. A bad edit prints `error: ...` and exits with code `2`.

After every change the CLI prints **warnings** for things that are valid but will make the
agent worse:

- no jobs, or a job with no intro or bullets (nothing to cite),
- no skills,
- an empty `not_in_profile` (the agent can't know what you lack),
- no country in `criteria.hire_from` (the remote filter needs it),
- a technology that is both in `skills` and in `not_in_profile`.

From Python, `jobagent.profile` has the same operations as plain functions (`load`,
`save`, `add_job`, `update_job`, `lack`, `merge_imported`...), ready for a web API to reuse.

## Tracking applications and follow-ups

Analyzing a post is the start. The tracker follows what happens after: where each
application stands, what the next step is and when, and when a silence deserves a
follow-up. It keeps one JSON file, `shared/applications.json` by default (ignored by git),
or the one in `JOBAGENT_TRACKER`. Its format is `shared/tracker.schema.json`.

```
python -m jobagent track add "Northwind Freight" "Engineering Manager" --status applied --contact "Dana Lee"
python -m jobagent track list
```

```
  [northwind-freight-engineering-manager] Engineering Manager at Northwind Freight · applied · next: Follow up if there's no reply (2026-12-11)  << follow-up due
  [globex-tech-lead] Tech Lead at Globex · interview · next: Interview; follow up if there's no reply after it (2026-12-20)
1 follow-up(s) due: run 'track follow-up' to draft them.
```

**Statuses.** `found` (not applied yet), `applied`, `interview`, `offer`, and at any point
`rejected` (they said no) or `discarded` (I dropped it). Every move sets a default next
action with a date, which `--next TEXT --on DATE` replaces. Every change goes to the
application's history with its date.

| Command | What it does |
|---|---|
| `track add COMPANY ROLE` | Add an application, as `found` or with `--status applied`. Options: `--url`, `--contact`, `--id`, `--date`, `--note`. |
| `track status ID STATUS` | Move it. For `interview`, `--date` is the interview date. |
| `track reply ID` | They answered: the next message is mine, so no follow-up is due. |
| `track wrote ID` | I wrote to them (an answer, a thank-you). The 10-day clock starts again. It doesn't count as a follow-up. |
| `track follow-up [ID]` | Print a draft for every follow-up that is due, or for one application. `--lang en\|es`, `--name` for the signature (default: the profile's name). |
| `track sent ID` | Record that I sent the follow-up. |
| `track list [--all]` | Open applications, soonest next action first. `--all` adds the closed ones. |
| `track show ID [--json]`, `track note ID TEXT`, `track remove ID` | Read, annotate, delete. |

Dates are `YYYY-MM-DD` and default to today. `list`, `show` and `follow-up` take `--today`
to see the state on another day.

**The follow-up rules**, in code (`tracker.py`), not in a prompt:

- A follow-up is due when the application is `applied` or `interview`, the last message
  was mine, and 10 days passed without an answer (`FOLLOW_UP_AFTER_DAYS`).
- At most two per application, whatever its status (`MAX_FOLLOW_UPS`). After the second,
  the next action becomes deciding whether to close it.
- After an interview the clock starts on the interview date, so nothing is due before it.
- The draft is a fixed, short template in English or Spanish: the first asks for an update,
  the second also asks them to say so if the process moved on, and after an interview it
  thanks them for the conversation. It uses the contact's first name when there is one.
- **Nothing is sent.** `follow-up` only prints; I send it myself and then run `track sent`.

The follow-up is a template, not a call to Claude, on purpose: it is two or three
sentences, it must never invent anything, and it has to work offline and give the same
text every time. From Python, `jobagent.tracker` has the same operations as plain
functions with the date as a parameter, ready for a web API to reuse.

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

96 tests, no network and no API key needed. Claude is replaced by a fake client.

| File | Covers |
|---|---|
| `test_checks.py` | Each guardrail, with a passing fixture and one broken variant per rule. |
| `test_prompt.py` | The template is fully filled, lists every role key, keeps contact details out, and states the core rules. The shared JSON Schemas match the Pydantic models, and the shared candidate file is valid. |
| `test_agent.py` | The request sent to the API (model, structured output, effort, fallbacks), refusals, truncated answers, and empty posts. |
| `test_offer.py` | The mapping to `cv-generator` and the rendered CV and letter HTML. |
| `test_cli.py` | Text and JSON reports, exit codes, and no PDFs when checks fail or the post was rejected. |
| `test_profile.py` | Loading and saving without changes, validation (duplicate or malformed keys), every edit, the warnings, and how an import merges with an existing file. |
| `test_linkedin.py` | The data export from a folder and from a ZIP (with a "Notes:" header block and a primary email), descriptions split into bullets, missing files, and the PDF path with a fake client. |
| `test_cli_profile.py` | Building a profile from scratch with the CLI, `init` not overwriting, importing, `--dry-run`, and error exit codes. |
| `test_tracker.py` | Each status move and its next action, replies, when a follow-up is due (10 days, two at most, not before an interview), the drafts in both languages, and saving without changes. |
| `test_cli_track.py` | An application from applying to its last follow-up through the CLI, drafting without changing anything, errors, and `analyze --track`. |

The fixture `tests/fixtures/good_analysis.json` is a hand-written answer for example 01.
Each test changes one field and checks that exactly the right issue appears.

These are unit tests of the code around the model. Measuring the model's own judgment, with
real calls over the example posts, is the job of evals. Those are the next step (see below).

## Using your own data

1. Set `JOBAGENT_PROFILE` to a file outside the repo, then import from LinkedIn or start with
   `profile init` (see [The candidate profile](#the-candidate-profile)).
2. Read the imported bullets and fix anything LinkedIn phrased loosely. The agent only
   rewords what is there.
3. Be strict with `profile lack` and `profile limit`. They are what keeps the drafts honest.
4. Set `criteria` (work model, country, target roles), then run `profile validate` until
   there are no warnings.

The unit tests always use the fictional `shared/candidate.json`, so your file doesn't
affect them.

## Porting to other languages

| Language | Folder | Status |
|---|---|---|
| Python | [`python/`](python) | Reference implementation. The applications tracker (`track`) is only here for now. |
| TypeScript | [`typescript/`](typescript) | Done: same CLI, same checks, same test cases ([README](typescript/README.md)) |
| Java | [`java/`](java) | Done: same CLI, same checks, same test cases ([README](java/README.md)) |
| C# | [`csharp/`](csharp) | Done: same CLI, same checks, same test cases ([README](csharp/README.md)) |

Everything in `shared/` is language-neutral, so a port only needs to:

1. Load `shared/candidate.json` (format: `shared/candidate.schema.json`) and build the
   profile text the same way as `candidate.profile_text()`.
2. Fill `shared/system_prompt.md` by replacing each `{{name}}` placeholder.
3. Call the Messages API with the official SDK for that language, using
   `shared/fit_analysis.schema.json` as the structured-output schema, the same model,
   effort and fallbacks.
4. Port `checks.py`. It is about 80 lines of plain logic. Reuse
   `python/tests/fixtures/good_analysis.json` and the same broken variants, so every
   language passes the same test cases.
5. Port the profile commands. The LinkedIn export importer is plain CSV parsing and can
   reuse `python/tests/fixtures/linkedin_export/`.
6. For PDFs, write the draft as an offer JSON and call `cv-generator/print_offer.py`.

The TypeScript, Java and C# ports add cross-language tests that the next ports should copy.
The prompt must be byte-for-byte equal to Python's, the output schema must have the same
shape as the shared one, and saving the candidate file must produce the same bytes.

Where the SDK derives the schema from typed models (Zod in TypeScript, records in Java),
the shape test compares the schema the SDK actually sends with
`shared/fit_analysis.schema.json`, so the contract is checked rather than copied. The C#
SDK takes the schema as JSON, so that port sends the shared file itself, made strict.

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
- The LinkedIn import reads only what LinkedIn exports. It can't tell what you *don't*
  know, so `not_in_profile` and `limited` always need a human.
- Fetching posts from job boards is not here. In my search that was a scheduled task with
  browser access (see [`docs/daily-search-task.md`](../docs/daily-search-task.md)). This
  agent starts from the post text.
- The TypeScript version also runs as a web page and an HTTP API (`npm run serve`), where
  anyone can add their own CV, check a post and download the PDFs. It has a Dockerfile and a
  Render Blueprint (`render.yaml`) to deploy it. See
  [`typescript/README.md`](typescript/README.md#web-page). It is an MCP server too, so people can
  use it [from their own Claude](typescript/README.md#mcp-server-use-it-from-your-own-claude).
- The applications tracker is in Python only. Porting it means reading and writing
  `shared/tracker.schema.json` and reusing the cases in `tests/test_tracker.py`.
- The tracker doesn't read email. Updating it from the companies' answers in Gmail, with
  drafts of the replies, would be the first step that needs tools in a loop.
- Next: evals over `shared/examples` with real calls.
