# JobSerachingEng

The pipeline I used for my own job search in late 2026, built with a coding agent (Claude).
It finds and filters job posts, scores how well each one fits my profile, keeps a board of
every offer I analyzed, and produces a tailored CV and cover letter as PDFs for the ones I
decide to apply to. Then it tracks each application by status and drafts a follow-up when
a company goes quiet. It also includes the tools I used to prepare for interviews and a
timed coding assessment.

All personal data, real CV content, companies and recruiters have been removed. Everything
in this repo uses fictional sample data so it runs as-is.

## What's in here

| Folder | What it does |
|---|---|
| `agent/` | The agent as code: reads a job post, checks fit with evidence for every requirement, drafts a tailored CV and cover letter, and verifies its own answer with deterministic checks before printing PDFs. It also creates and edits the candidate profile, importing it from the LinkedIn data export or profile PDF, and tracks each application by status with its next action, drafting a follow-up after 10 days without an answer (two at most, never sent by the agent). Implemented in Python, TypeScript, Java and C#, with the same CLI, checks and test cases. The prompt, profile and output schema are shared files that every version reads. See [`agent/README.md`](agent/README.md). |
| `cv-generator/` | Builds a tailored CV and cover letter (English or Spanish) as HTML and prints them to PDF with headless Chrome. `print_offer.py` prints an offer JSON written by any agent port. Fixed data lives in a profile; everything tailored per job lives in an offer dict. |
| `docs/` | The prompt of the scheduled daily search task (`daily-search-task.md`), how the fit analysis works (`fit-analysis.md`), and a minimal working version of the offers board (`board-example.html`). |
| `audio-review/` | Turns an interview-review script (questions, suggested answers, notes) into an MP3 with local text-to-speech (kokoro-onnx), so I could review while walking. |
| `coding-practice/` | 10 timed TypeScript algorithm exercises with test cases (including a large hidden case with a 1-second limit) and separate solutions, plus 16 critical-thinking questions. Written in Spanish, my native language. |

## How to run it

**Agent** (Python 3.10+, Claude API credentials via `ant auth login` or `ANTHROPIC_API_KEY`):

```
cd agent/python
pip install -r requirements.txt
python -m jobagent profile import-linkedin ~/Downloads/Basic_LinkedInDataExport.zip   # optional: your profile
python -m jobagent analyze ../shared/examples/01-engineering-manager.txt --pdf out
python -m jobagent track add "Example Corp" "Tech Lead" --status applied   # then: track list, track follow-up
python -m unittest discover -s tests -t .   # 96 unit tests, no API key needed
```

The TypeScript version (Node.js 22.18+) works the same way: `cd agent/typescript && npm install && node src/cli.ts analyze ../shared/examples/01-engineering-manager.txt`. Run its tests with `npm test`. It also runs as a web page (`npm run serve`, then open http://localhost:8080) where anyone can add their CV, paste a post or its link, compare several posts, answer the agent's questions, see the fit and download the CV and cover letter, with an HTTP API behind it. The same service is an MCP server, so anyone can add the agent to their own Claude as a connector and use it on their own plan ([how](agent/typescript/README.md#mcp-server-use-it-from-your-own-claude)). It deploys to Render from `render.yaml` or to any container host from its Dockerfile, with the API key kept on the server. See [`agent/typescript/README.md`](agent/typescript/README.md).

The Java version (Java 21+, Maven) too: `cd agent/java && mvn package && java -jar target/jobagent.jar analyze ../shared/examples/01-engineering-manager.txt`. `mvn package` runs its 80 tests first. See [`agent/java/README.md`](agent/java/README.md).

The C# version (.NET 10) too: `cd agent/csharp && dotnet run --project src/JobAgent -- analyze ../shared/examples/01-engineering-manager.txt`. Run its 90 tests with `dotnet test`. See [`agent/csharp/README.md`](agent/csharp/README.md).

**CV and cover letter** (Python 3, Chrome or Chromium installed; no Python packages needed):

```
cd cv-generator
python generate.py out
```

This writes two sample applications to `out/`. To use it for real, replace
`agent/shared/candidate.json` (read by `sample_profile.py`) with your data and add one dict per job post to `offers_example.py`.
Set `CHROME=/path/to/chrome` if the binary isn't on your PATH.

**Interview audio** (Python 3, ffmpeg):

```
cd audio-review
pip install kokoro-onnx soundfile
# download kokoro-v1.0.int8.onnx and voices-v1.0.bin from
# https://github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0) into this folder
python generate_audio.py sample_script.txt review.mp3
```

**Coding practice** (Node.js 22.18+ runs TypeScript directly):

```
cd coding-practice
node ejercicios/01-top-usuarios.ts     # your attempt, fails until you solve it
node soluciones/01-top-usuarios.ts     # reference solution, all cases pass
```

**Offers board:** open `docs/board-example.html` in a browser.

## What the agent did vs. what I did

**The agent (Claude)** wrote almost all of the code in this repo: the HTML/PDF generator, the
audio script, the board page, and the practice exercises with their test cases and
solutions. It also ran the daily search and fit analysis, and wrote the first draft of
every tailored CV and cover letter.

**I** decided what to build and defined the fit criteria: which roles, fully remote,
which hard requirements rule a post out, and that salary is recorded but not a reason to
discard on its own. I reviewed every result before it went anywhere. When drafts
overstated my skills (for example, presenting technologies I had only maintained as
strengths), I corrected them and turned those corrections into standing rules, including
one that every cover letter must name my real gaps for that post plainly. I rejected the
outputs and offers that didn't fit.

In short: the agent did the building and the drafting; I owned the direction, the
judgment calls and the final say on everything that carried my name.
