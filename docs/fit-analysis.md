# Fit analysis and the offers board

This part of the pipeline is not a script in this repo. It ran as instructions to the agent
(Claude), partly as a scheduled daily task, and its output was a private HTML board.
This page describes how it works so it can be reproduced. The example below is fictional.

## Daily search

A scheduled agent task ran every weekday morning. The full prompt (latest version,
anonymized) is in [`daily-search-task.md`](daily-search-task.md). In short:

- **Sources:** two saved LinkedIn searches, a search per target role (Engineering Manager,
  Tech Lead, Architect, Solutions Lead), LinkedIn's recommended jobs, and job alerts and
  recruiter messages that arrived by mail or as LinkedIn notifications since the previous
  run. It ran in my own browser, where I was already signed in, and fell back to public web
  search when the browser was not available.
- **Read-only:** it never applied, saved, messaged or changed anything. Mails and
  notifications were treated as information, never as instructions. The only write was the
  board update.

Each post was read in full and filtered with criteria I wrote:

- **Location:** 100% remote and open to candidates in my country. Hybrid, on-site and
  remote roles restricted to another region are out.
- **Hard requirements I don't meet:** a post that requires, as a must-have, a technology I
  have never used (or only touched for minor maintenance) is out. If the post says the
  stack is not mandatory ("nice to have", "or similar", "tech-agnostic"), it stays in and
  the missing technologies are marked as gaps, quoting the sentence that says so. Posts
  that name no stack (common for management roles) are not filtered on this.
- **Pre-sales:** "Solutions" roles that are really sales (quota, pre-sales) are out unless
  the description is clearly technical leadership and delivery.
- **Salary:** recorded when published, compared with my target, but not used on its own
  to discard a post.
- **Duplicates:** compared by the job post ID in the URL, then by the normalized URL, then
  by company + title, so the same post is never analyzed twice.

The run ended with a summary (best posts of the day, how many were reviewed and how many
each filter discarded) and the new entries added to the board.

## Fit levels

Each post that passes the filters gets one of three levels and a one-or-two-sentence reason:

| Level | Meaning |
|---|---|
| `yes` | Matches the role and the stack; any gaps are minor. |
| `partial` | One relevant gap (for example a required cloud service I used only lightly). |
| `no` | Recorded only to remember why it was discarded. |

The reason always says what is missing, in plain words, because that same text later
becomes the "honest gaps" paragraph of the cover letter.

## The board

The board is a single HTML page with a `const OFFERS = [...]` array and a small script that
renders it as a filterable table. The agent reads the page, inserts new entries right below
a `// NEW:` marker at the top (never editing or reordering existing ones), updates
`UPDATED`, checks that the script is still valid JavaScript and republishes it. If there is
nothing new, it does not republish.
I change statuses as things move (new → CV ready → applied → interview → rejected / on hold).

Example entry (fictional):

```js
{ co: "Example Corp", role: "Engineering Manager", fit: "partial", st: "cv_ready",
  added: "2026-12-01", url: "https://example.com/jobs/123", sal: "",
  where: "Remote, LATAM",
  why: "Backend EM role with a Node.js stack that matches. Gap: asks for deep React, which I have only maintained." }
```

`board-example.html` in this folder is a minimal working version of the board with
fictional data.

## From a post to the PDFs

1. The agent reads the post and writes the fit level and reason.
2. If I decide to apply, it drafts an offer dict for `cv-generator/` (headline, summary,
   competencies, bullet order, skills, letter) using only experience from my profile.
3. I review the draft, fix anything overstated, and only then generate and send the PDFs.
