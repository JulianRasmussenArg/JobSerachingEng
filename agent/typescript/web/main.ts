/**
 * The page: reads a CV into an editable profile, sends it with a job post, shows the answer
 * and downloads the PDFs. The model's text and the post are only ever inserted as text nodes.
 */
import type { CandidateFile } from "../src/profile.ts";
import type { FitAnalysis, Question, Screening } from "../src/schema.ts";
import { applyAnswers, emptyForm, isLink, missing, newJobKey, toCandidate, toForm, WORK_MODELS, type ProfileForm } from "./form.ts";

interface Info {
  candidate: string;
  roles: Record<string, string>;
  token_required: boolean;
  limits: { post_chars: number; upload_bytes: number };
  compare: { max_posts: number; cost: number };
  analyses: { per_day: number; left_today: number | null };
}
interface Answer { analysis: FitAnalysis; issues: string[]; ok: boolean; questions?: Question[] }
interface Ranked { index: number; analysis: Screening | null; issues: string[]; error?: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return el;
}
const list = (items: Child[]) => h("ul", {}, ...items.map((i) => h("li", {}, i)));

// ---------- state, kept in this tab so a reload doesn't lose a CV that was already read ----------

const STORE = "jobagent";
let form: ProfileForm | null = null;
let info: Info = { candidate: "Sample candidate", roles: {}, token_required: false, limits: { post_chars: 20_000, upload_bytes: 5 * 1024 * 1024 }, compare: { max_posts: 5, cost: 2 }, analyses: { per_day: 0, left_today: null } };
/** One text per box: a job post, or a link to one. */
let posts: string[] = [""];
/** Slow tasks running now. The main button stays off until they end. */
let working = 0;

function remember() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ form, posts }));
  } catch { /* storage is off or full: the page still works */ }
}

function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null");
    if (!saved) return;
    if (Array.isArray(saved.posts) && saved.posts.length) posts = saved.posts.map(String);
    if (saved.form) showForm({ ...emptyForm(), ...saved.form });
  } catch { /* unreadable: start clean */ }
}

// ---------- calls ----------

async function call(path: string, body: BodyInit, type: string): Promise<Response> {
  const token = $<HTMLInputElement>("token").value.trim();
  let r: Response;
  try {
    r = await fetch(path, { method: "POST", body, headers: { "Content-Type": type, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new Error("The server can't be reached. Check your connection and try again.");
  }
  if (r.ok) return r;
  if (r.status === 401) throw new Error("The access code is missing or wrong.");
  const error: string = await r.json().then((b) => b.error, () => "") || `the server answered ${r.status}`;
  throw new Error(error[0].toUpperCase() + error.slice(1) + ".");
}

/** Runs a slow task with its button off and the seconds counting, and shows its error if it fails. */
async function busy(status: HTMLElement, buttons: HTMLButtonElement[], message: string, task: () => Promise<string>) {
  status.classList.remove("error");
  buttons.forEach((b) => (b.disabled = true));
  working++;
  updateGo();
  // Screen readers hear the message once; the counter is only visual.
  const seconds = h("span", { ariaHidden: "true" });
  status.replaceChildren(message, seconds);
  const start = Date.now();
  const timer = setInterval(() => (seconds.textContent = ` ${Math.round((Date.now() - start) / 1000)} s`), 1000);
  try {
    const done = await task();
    status.textContent = done;
  } catch (e) {
    fail(status, (e as Error).message);
  } finally {
    clearInterval(timer);
    buttons.forEach((b) => (b.disabled = false));
    working--;
    updateGo();
  }
}

function fail(status: HTMLElement, message: string) {
  status.textContent = message;
  status.classList.add("error");
}

function save(blob: Blob, name: string) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// ---------- the CV ----------

const cvStatus = $("cv-status");
let reading = false;

async function readCv(data: Blob) {
  if (reading) return;
  if (data.size > info.limits.upload_bytes) return fail(cvStatus, `The file is too large (max ${Math.floor(info.limits.upload_bytes / 1024 / 1024)} MB).`);
  if (!data.size) return fail(cvStatus, "There is nothing to read yet.");
  reading = true;
  await busy(cvStatus, [$<HTMLButtonElement>("read-text")], "Reading your CV. This can take a minute.", async () => {
    const text = data instanceof File && /\.json$/i.test(data.name) ? await data.text() : null;
    let candidate: Partial<CandidateFile>;
    if (text !== null) {
      try {
        candidate = JSON.parse(text);
        showForm(toForm(candidate));
      } catch {
        throw new Error("That .json file is not a profile saved from this page.");
      }
    } else {
      ({ candidate } = await (await call("/profile", data, "application/octet-stream")).json());
      showForm(toForm(candidate));
    }
    return "Check that everything is right, then answer the three questions below.";
  });
  reading = false;
}

const FIELDS = {
  name: "Name", email: "Email", phone: "Phone", location: "Location", linkedin: "LinkedIn address",
} as const;

/** Draws the form for a profile and keeps `form` in step with every edit. */
function showForm(f: ProfileForm) {
  form = f;
  let ids = 0;
  const field = (label: string, value: string, set: (v: string) => void, o: { rows?: number; hint?: string; id?: string } = {}) => {
    const id = o.id ?? `p${ids++}`;
    const input = o.rows ? h("textarea", { id, rows: o.rows, value }) : h("input", { id, value });
    input.addEventListener("input", () => { set(input.value); remember(); });
    const hint = o.hint ? h("p", { id: `${id}-hint`, className: "hint" }, o.hint) : null;
    if (hint) input.setAttribute("aria-describedby", hint.id);
    return h("div", {}, h("label", { htmlFor: id }, label), hint, input);
  };
  const text = (key: Exclude<keyof ProfileForm, "jobs">, label: string, rows?: number, hint?: string) =>
    field(label, f[key], (v) => (f[key] = v), { rows, hint, id: `f-${key}` });

  const models = WORK_MODELS.includes(f.workModel) ? WORK_MODELS : [f.workModel, ...WORK_MODELS];
  const model = h("select", { id: "f-workModel" }, ...models.map((m) => h("option", { value: m, selected: m === f.workModel }, m[0].toUpperCase() + m.slice(1))));
  model.addEventListener("change", () => { f.workModel = model.value; remember(); });

  const jobs = h("div");
  const drawJobs = () => jobs.replaceChildren(...f.jobs.map((j, i) => h("div", { className: "job" },
    h("div", { className: "pair" },
      field("Role and company", j.title, (v) => (j.title = v)),
      field("Dates", j.dates, (v) => (j.dates = v))),
    field("What you did, one item per line", j.text, (v) => (j.text = v), { rows: Math.min(8, j.text.split("\n").length + 2) }),
    h("button", { type: "button", className: "link", ariaLabel: `Remove job ${j.title || i + 1}`, onclick: () => { f.jobs.splice(i, 1); drawJobs(); remember(); } }, "Remove this job"))));
  drawJobs();
  const addJob = h("button", { type: "button", className: "quiet", id: "add-job", onclick: () => {
    f.jobs.push({ key: newJobKey(f.jobs), title: "", dates: "", text: "" });
    drawJobs();
    jobs.lastElementChild?.querySelector("input")?.focus();
    remember();
  } }, "Add a job");

  $("profile").replaceChildren(
    text("country", "Which country do you work from?", undefined, "Jobs that can't hire there are ruled out."),
    h("div", {}, h("label", { htmlFor: "f-workModel" }, "What kind of job would you take?"), model),
    text("lacks", "Which technologies have you never used?", 2, "Separate them with commas. Any draft that claims one of these is blocked, so include those that posts in your field often ask for."),
    h("details", { open: !f.jobs.length, id: "all-fields" },
      h("summary", {}, "Your details, jobs and skills"),
      h("div", { className: "pair" }, ...(Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((k) => text(k, FIELDS[k]))),
      h("h3", {}, "Jobs"), jobs, h("p", {}, addJob),
      text("skills", "Skills", 5, "One group per line, such as “Backend: Node.js, Java”."),
      text("limited", "Skills you only know a little", 2, "One per line, such as “React: small fixes only”. The drafts keep the limit."),
      text("education", "Education", 2), text("certifications", "Certifications", 2),
      text("languages", "Languages", 2, "One per line, such as “English: advanced”.")),
    h("div", { className: "row" },
      h("button", { type: "button", className: "quiet", onclick: () => save(new Blob([JSON.stringify(toCandidate(f), null, 2) + "\n"], { type: "application/json" }), "profile.json") }, "Save profile to a file"),
      h("button", { type: "button", className: "link", onclick: clearCv }, "Use another CV")));
  $("profile").hidden = false;
  $("import").hidden = true;
  remember();
}

function clearCv() {
  form = null;
  $("profile").hidden = true;
  $("profile").replaceChildren();
  $("import").hidden = false;
  $<HTMLInputElement>("file").value = "";
  cvStatus.textContent = "";
  remember();
  $("file").focus();
}

// ---------- the job posts ----------

const boxOf = (i: number) => $<HTMLTextAreaElement>(`post-${i}`);

function drawPosts() {
  $("posts").replaceChildren(...posts.map((text, i) => {
    const several = posts.length > 1;
    const box = h("textarea", { id: `post-${i}`, rows: several ? 6 : 14, value: text, placeholder: "https://…  or the title, company, location, responsibilities and requirements" });
    const status = h("p", { className: "status", id: `post-status-${i}` });
    status.setAttribute("role", "status");
    box.addEventListener("input", () => { posts[i] = box.value; status.textContent = ""; status.classList.remove("error"); remember(); updateGo(); });
    // Read a pasted link right away, so the person can look at the text before spending a live check.
    box.addEventListener("paste", () => setTimeout(() => { if (isLink(box.value)) void readPost(i); }));
    return h("div", { className: "slot" },
      h("div", { className: "slot-head" },
        h("label", { htmlFor: box.id }, several ? `Post ${i + 1}` : "Link or full description"),
        several && h("button", { type: "button", className: "link", ariaLabel: `Remove post ${i + 1}`, onclick: () => { posts.splice(i, 1); drawPosts(); remember(); } }, "Remove")),
      box, status);
  }));
  updateGo();
}

/** Replaces a link with the text of its post. Returns where the text came from, or null if it couldn't be read. */
async function readPost(i: number): Promise<"job" | "page" | null> {
  const box = boxOf(i), status = $(`post-status-${i}`), url = box.value.trim();
  let source: "job" | "page" | null = null;
  const moving = [...document.querySelectorAll<HTMLButtonElement>("#posts button"), $<HTMLButtonElement>("add-post")];
  box.readOnly = true;
  await busy(status, moving, "Reading the link.", async () => {
    const r = await (await call("/post", JSON.stringify({ url }), "application/json")).json();
    box.value = posts[i] = r.text;
    source = r.source;
    remember();
    return (r.source === "job" ? "Read from the link." : "Read from the link. This is all the text of the page, so check that the job post is there and delete what isn't part of it.")
      + (r.truncated ? " The page was too long and the end was left out." : "");
  });
  box.readOnly = false;
  return source;
}

/** The main button and the note under it follow the number of posts and the checks left today. */
function updateGo() {
  const n = posts.filter((p) => p.trim()).length;
  const { left_today: left, per_day } = info.analyses;
  const cost = n > 1 ? info.compare.cost : 1;
  const go = $<HTMLButtonElement>("go");
  go.textContent = n > 1 ? `Compare ${n} posts` : "Check the fit";
  go.disabled = working > 0 || (left !== null && left < cost);
  $<HTMLButtonElement>("add-post").hidden = posts.length >= info.compare.max_posts;
  $("quota").textContent = left === null ? ""
    : left === 0 ? "Today's live checks are used up. This demo runs on a small budget, so come back tomorrow, or open a saved example below."
    : `This demo runs on a small budget: ${left} of ${per_day} live checks left today, for all visitors.`
      + (n > 1 ? left < cost ? ` A comparison uses ${cost}, so leave only one post.` : ` This comparison uses ${cost}.` : "");
  updateCosts();
}

// ---------- the answer ----------

const FIT = { yes: "Good fit", partial: "Partial fit", no: "Not a fit" } as const;

interface Asked {
  post: string;
  candidate: CandidateFile | null;
  /** A saved example: shown with its post, and never sent to the server. */
  saved: boolean;
  /** The person asked for the drafts of a job that something rules out. */
  anyway?: boolean;
  /** Topics the agent already asked about for this post, so it doesn't ask twice. */
  asked?: string[];
}

/** Sends a post to the agent and shows the answer. */
async function analyze(asked: Asked) {
  const { post, candidate, anyway } = asked;
  const r = await call("/analyze", JSON.stringify({ post, effort: "medium", ask: true, ...(candidate ? { candidate } : {}), ...(anyway ? { draft_anyway: true } : {}) }), "application/json");
  showAnswer(await r.json(), asked);
}

/** Shown instead of the drafts when something rules the job out. */
function noDraft(asked: Asked) {
  const status = h("p", { className: "status" });
  status.setAttribute("role", "status");
  const b = h("button", { type: "button", className: "quiet paid" }, "Write them anyway");
  b.addEventListener("click", () => void busy(status, [b, $<HTMLButtonElement>("go")], "Writing the CV and the letter. This can take a minute.", async () => {
    await analyze({ ...asked, anyway: true });
    return "";
  }).then(loadInfo));
  return h("div", { className: "note bad", id: "no-draft" }, h("b", {}, "The CV and cover letter weren't written, because this job isn't a fit."),
    h("p", {}, "If a reason above is wrong, correct your country, the kind of job you would take or your technologies under “Your CV”, and check the fit again."),
    !asked.saved && h("p", {}, "You can still ask for them. They won't hide what is missing: the letter names what rules the job out."),
    !asked.saved && h("div", { className: "row" }, b, h("span", { className: "cost" })),
    !asked.saved && status);
}

/** Keeps every other button that uses a live check in step with the ones left. */
function updateCosts() {
  const left = info.analyses.left_today;
  for (const b of document.querySelectorAll<HTMLButtonElement>("button.paid")) b.disabled = working > 0 || left === 0;
  for (const note of document.querySelectorAll(".cost"))
    note.textContent = left === null ? "" : left === 0 ? "Today's live checks are used up. Come back tomorrow." : `Uses one of the ${left} live check${left === 1 ? "" : "s"} left today.`;
}

/** What the agent wants to know. The answers go into the profile, and the post is checked again with them. */
function questionsBox(questions: Question[], asked: Asked) {
  const intro = h("h3", {}, questions.length === 1 ? "The agent has a question" : `The agent has ${questions.length} questions`);
  if (!asked.candidate)
    return h("section", { className: "ask" }, intro, list(questions.map((q) => h("span", {}, q.question, h("div", { className: "hint" }, q.why)))),
      h("p", { className: "hint" }, "This is the sample candidate, so nobody can answer. With your own CV you can, and the agent checks the post again with your answers."));
  const jobs = asked.candidate.profile.jobs;
  const fields = questions.map((q, i) => {
    const text = h("textarea", { id: `q${i}`, rows: 2 });
    text.setAttribute("aria-label", "Your answer");
    const where = h("select", { id: `q${i}-where` }, ...jobs.map((j) => h("option", { value: j.key }, j.title)), h("option", { value: "" }, "Not in a job (a course, my own project)"));
    const never = h("input", { type: "checkbox", id: `q${i}-never` });
    const details = h("div", {}, text, h("label", { htmlFor: where.id }, "Where was this?"), where);
    never.addEventListener("change", () => (details.hidden = never.checked));
    return { q, text, where, never, el: h("fieldset", {}, h("legend", {}, q.question), h("p", { className: "hint" }, q.why),
      details, h("label", { className: "check", htmlFor: never.id }, never, `I have never done this (${q.topic})`)) };
  });
  const status = h("p", { className: "status" });
  status.setAttribute("role", "status");
  const b = h("button", { type: "button", className: "paid" }, "Check again with my answers");
  b.addEventListener("click", () => {
    if (!form) return fail(status, "Your CV is no longer loaded. Add it again first.");
    const answers = fields.map(({ q, text, where, never }) => ({ topic: q.topic, text: text.value, where: where.value, never: never.checked }));
    if (!applyAnswers(form, answers)) return fail(status, "Answer at least one question first.");
    showForm(form); // the answers are now part of the profile, where they can be edited
    const again = { ...asked, candidate: toCandidate(form), asked: [...(asked.asked ?? []), ...questions.map((q) => q.topic.toLowerCase())] };
    void busy(status, [], "Checking the post again with your answers. This can take a minute.", async () => {
      await analyze(again);
      return "";
    }).then(loadInfo);
  });
  return h("section", { className: "ask" }, intro,
    h("p", {}, "Your CV doesn't say, so the answer below counts these as missing. Answer the ones you can. Your answers are added to “Your CV”, for this post and the next ones."),
    ...fields.map((f) => f.el), h("div", { className: "row" }, b, h("span", { className: "cost" })), status);
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Shows posts in order of fit. `open` gets the full answer for one of them. */
function showComparison(ranking: Ranked[], note: string, action: (a: Screening) => string, uses: boolean, open: (r: Ranked, status: HTMLElement) => void) {
  const box = $("comparison");
  const row = (r: Ranked, i: number) => {
    const a = r.analysis;
    if (!a) return h("li", {}, h("span", { className: "place" }, "–"), h("div", {}, h("h3", {}, `Post ${r.index + 1}`), h("p", {}, `${r.error![0].toUpperCase()}${r.error!.slice(1)}.`)));
    const status = h("p", { className: "status" });
    status.setAttribute("role", "status");
    const label = action(a);
    const must = a.gaps.filter((g) => g.mandatory);
    return h("li", {}, h("span", { className: "place" }, String(i + 1)), h("div", {},
      h("h3", {}, [a.role, a.company].filter(Boolean).join(", ") || `Post ${r.index + 1}`),
      h("p", {}, h("span", { className: `pill ${a.fit}` }, h("strong", {}, FIT[a.fit])), " ",
        `${count(a.matches.length, "requirement")} met, ${count(must.length, "must-have")} missing, ${count(a.gaps.length - must.length, "other gap")}`),
      h("p", {}, a.reason),
      h("p", { className: "hint" }, [`Post ${r.index + 1}`, a.location, a.salary].filter(Boolean).join(" · ")),
      a.hard_filters_failed.length > 0 && h("div", {}, h("b", {}, "What rules it out"), list(a.hard_filters_failed)),
      a.gaps.length > 0 && h("details", {}, h("summary", {}, "What is missing"), list(a.gaps.map((g) => h("span", {}, h("b", {}, g.requirement), `: ${g.note}`)))),
      r.issues.length > 0 && h("div", { className: "note bad" }, h("b", {}, "This one didn't pass every check, so read it with care."), list(r.issues)),
      h("div", { className: "row" }, h("button", { type: "button", className: uses ? "quiet paid" : "quiet", ariaLabel: `${label}: ${a.role}, ${a.company}`, onclick: () => open(r, status) }, label),
        uses && h("span", { className: "cost" })),
      status));
  };
  const judged = ranking.filter((r) => r.analysis);
  const best = judged[0]?.analysis;
  box.replaceChildren(
    h("h2", { id: "comparison-h" }, best && best.fit !== "no" ? `Best fit: ${[best.role, best.company].filter(Boolean).join(", ")}` : "None of these is a fit"),
    h("p", { className: "hint" }, `${note} Ordered by verdict, then by must-haves missing, then by how many requirements are met.`),
    h("ol", { className: "ranking" }, ...ranking.map(row)));
  box.hidden = false;
  $("result").hidden = true;
  updateCosts();
  reveal(box);
}

function reveal(box: HTMLElement) {
  box.focus({ preventScroll: true });
  box.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function showAnswer({ analysis: a, issues, ok, questions = [] }: Answer, asked: Asked) {
  const open = questions.filter((q) => !asked.asked?.includes(q.topic.toLowerCase()));
  const { candidate, saved, anyway } = asked;
  const title = (key: string) => key === "skills" ? "Skills list" : (candidate ? candidate.profile.jobs.find((j) => j.key === key)?.title : info.roles[key]) ?? key;
  const req = (cls: string, tag: string, name: string, detail: string, from = "") => h("li", {},
    h("span", { className: `tag ${cls}` }, tag),
    h("div", {}, h("b", {}, name), detail, from && h("div", { className: "hint" }, `From: ${from}`)));
  const d = a.draft;
  const status = h("p", { className: "status" });
  status.setAttribute("role", "status");

  const download = (kind: "cv" | "letter", label: string) => {
    const b = h("button", { type: "button" }, label);
    b.addEventListener("click", () => busy(status, [b], "Making the PDF.", async () => {
      const t = new Date();
      const date = [t.getFullYear(), t.getMonth() + 1, t.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
      const r = await call("/pdf", JSON.stringify({ kind, analysis: a, date, ...(candidate ? { candidate } : {}), ...(anyway ? { draft_anyway: true } : {}) }), "application/json");
      const name = r.headers.get("Content-Disposition")?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
      save(await r.blob(), name ? decodeURIComponent(name) : `${kind}.pdf`);
      return "Downloaded.";
    }));
    return b;
  };
  const copy = h("button", { type: "button", className: "quiet", onclick: async () => {
    try {
      await navigator.clipboard.writeText(d!.letter.paragraphs.join("\n\n"));
      status.classList.remove("error");
      status.textContent = "Letter copied.";
    } catch {
      fail(status, "The browser didn't allow copying. Select the text instead.");
    }
  } }, "Copy the letter");

  const box = $("result");
  const parts: Child[] = [
    h("h2", { id: "result-h" }, [a.role, a.company].filter(Boolean).join(", ")),
    saved && h("p", { className: "hint" }, "Saved example with a fictional company and candidate. It wasn't generated just now."),
    saved && h("details", {}, h("summary", {}, "Read the job post"), h("div", { className: "paper post" }, asked.post)),
    h("div", { className: `verdict ${a.fit}` }, h("strong", {}, FIT[a.fit]), h("p", {}, a.reason)),
    open.length > 0 && questionsBox(open, asked),
    h("p", { className: "hint" }, [a.location, a.salary].filter(Boolean).join(" · ")),
    d && a.fit === "no" && h("p", {}, "You asked for the CV and cover letter anyway. The letter names what rules the job out."),
    d && h("p", {}, h("a", { href: "#drafts" }, "Go to the CV and cover letter")),
    a.hard_filters_failed.length > 0 && h("h3", {}, "What rules it out"),
    a.hard_filters_failed.length > 0 && list(a.hard_filters_failed),
    !d && a.fit === "no" && noDraft(asked),
    h("h3", {}, "Requirements"),
    h("ul", { className: "reqs" },
      ...a.matches.map((m) => req("yes", "Match", m.requirement, m.evidence, title(m.source))),
      ...a.gaps.map((g) => req(g.mandatory ? "no" : "partial", g.mandatory ? "Must-have" : "Gap", g.requirement, g.note))),
    issues.length
      ? h("div", { className: "note bad" }, h("b", {}, "The draft didn't pass every check, so it can't be downloaded."), list(issues),
          h("p", {}, "Check the fit again to get a new draft. If the same line comes back, look for it in your profile."))
      : d && h("p", { className: "note good" }, "Checks passed: the numbers and roles in this draft come from the CV, and it claims none of the technologies listed as never used."),
    d && h("div", { className: "drafts", id: "drafts" },
      h("div", {}, h("h3", {}, "CV draft"),
        h("div", { className: "paper" },
          h("h4", {}, d.headline), ...d.summary.map((s) => h("p", {}, s)),
          list(d.competencies.map((c) => h("span", {}, h("b", {}, `${c.name}: `), c.detail))),
          ...d.bullets.flatMap((b) => [h("h4", {}, title(b.role)), list(b.bullets)]),
          h("h4", {}, "Skills"), list(d.skills.map((c) => h("span", {}, h("b", {}, `${c.name}: `), c.detail)))),
        ok && download("cv", "Download CV (PDF)")),
      h("div", {}, h("h3", {}, "Cover letter draft"),
        h("div", { className: "paper" }, ...d.letter.paragraphs.map((p, i) => h("p", { className: i === d.letter.gaps_paragraph ? "gap-para" : "" }, p))),
        h("div", { className: "row" }, ok && download("letter", "Download letter (PDF)"), copy))),
    d && status,
  ];
  box.replaceChildren(...parts.filter((x) => x instanceof Node));
  box.hidden = false;
  updateCosts();
  reveal(box);
}

// ---------- wiring ----------

const mine = () => document.querySelector<HTMLInputElement>("input[name=who]:checked")!.value === "mine";

function go() {
  const status = $("status");
  let candidate: CandidateFile | null = null;
  if (mine()) {
    if (!form) return fail(status, "Add your CV first, or switch to the sample candidate.");
    const [gap] = missing(form);
    if (gap) {
      if (gap.field !== "country") $<HTMLDetailsElement>("all-fields").open = true;
      $(gap.field === "jobs" ? "add-job" : `f-${gap.field}`).focus();
      return fail(status, gap.message);
    }
    candidate = toCandidate(form);
  }
  const filled = posts.flatMap((p, i) => (p.trim() ? [i] : []));
  if (!filled.length) {
    boxOf(0).focus();
    return fail(status, "Add a job post first.");
  }
  void busy(status, [], filled.length > 1 ? "Checking each post against the CV. This usually takes a minute." : "Checking the post against the CV. This usually takes a minute or two.", async () => {
    for (const i of filled.filter((i) => isLink(posts[i]))) {
      const source = await readPost(i);
      const which = filled.length > 1 ? `post ${i + 1}` : "the post";
      if (!source) throw new Error(`The link of ${which} couldn't be read. Nothing was used up.`);
      if (source === "page") throw new Error(`Check the text of ${which} first, then try again. Nothing was used up.`);
    }
    const max = info.limits.post_chars;
    const texts = filled.map((i) => posts[i].trim());
    const long = texts.findIndex((t) => t.length > max);
    if (long >= 0) throw new Error(`Post ${filled[long] + 1} is too long (max ${max.toLocaleString("en")} characters).`);
    if (texts.length === 1) {
      $("comparison").hidden = true;
      await analyze({ post: texts[0], candidate, saved: false });
    } else {
      const { ranking } = await (await call("/compare", JSON.stringify({ posts: texts, effort: "medium", ...(candidate ? { candidate } : {}) }), "application/json")).json();
      showComparison(ranking.map((r: Ranked) => ({ ...r, index: filled[r.index] })), "Each post was checked on its own.", (a) => (a.fit === "no" ? "Write the CV and letter anyway" : "Write the CV and letter"), true, (r, rowStatus) => {
        void busy(rowStatus, [], "Writing the CV and the letter. This can take a minute.", async () => {
          // The CV may have changed since the comparison, for example with answers to a question.
          await analyze({ post: texts[filled.indexOf(r.index)], candidate: candidate && form ? toCandidate(form) : candidate, saved: false,
            anyway: r.analysis!.fit === "no" }); // they saw what rules it out, so one check is enough
          return "Done. The answer is below.";
        }).then(loadInfo);
      });
    }
    return "Done. The answer is below.";
  }).then(loadInfo);
}

$("go").addEventListener("click", go);
$("add-post").addEventListener("click", () => {
  posts.push("");
  drawPosts();
  boxOf(posts.length - 1).focus();
  remember();
});
$<HTMLInputElement>("file").addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void readCv(file).then(() => (input.value = "")); // so the same file can be chosen again
});
$("read-text").addEventListener("click", () => void readCv(new Blob([$<HTMLTextAreaElement>("cv-text").value.trim()])));
$("by-hand").addEventListener("click", () => { showForm(emptyForm()); $("f-country").focus(); });
$("profile").addEventListener("submit", (e) => e.preventDefault());

const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const file = e.dataTransfer?.files[0];
  if (file) void readCv(file);
});

const switchWho = () => { $("mine").hidden = !mine(); $("sample").hidden = mine(); };
for (const r of document.querySelectorAll("input[name=who]")) r.addEventListener("change", switchWho);
async function openExample(name: string) {
  const r = await fetch(`/examples/${name}.json`).catch(() => null);
  if (!r?.ok) return fail($("ex-status"), "The example can't be loaded. Try again.");
  const { post, candidate, analysis } = await r.json();
  $("ex-status").textContent = "";
  showAnswer({ analysis, issues: [], ok: true }, { post, candidate, saved: true });
}
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-example]"))
  b.addEventListener("click", () => {
    $("comparison").hidden = true;
    void openExample(b.dataset.example!);
  });
$("ex-compare").addEventListener("click", async () => {
  const r = await fetch("/examples/compare.json").catch(() => null);
  if (!r?.ok) return fail($("ex-status"), "The example can't be loaded. Try again.");
  const { ranking }: { ranking: (Ranked & { name: string })[] } = await r.json();
  $("ex-status").textContent = "";
  showComparison(ranking, "Saved example with fictional companies and a fictional candidate.", () => "Open this one", false, (x) => void openExample((x as Ranked & { name: string }).name));
});

restore();
drawPosts();
switchWho();
void loadInfo();

/** What the server offers, and how many live checks are left today. */
async function loadInfo() {
  try {
    info = await (await fetch("/api")).json();
  } catch {
    return; // the defaults still work
  }
  $("sample-name").textContent = info.candidate;
  $("sample-note").textContent = `The agent will check the post against the CV of ${info.candidate}, the candidate this server comes with. Nothing to fill in.`;
  $("token-card").hidden = !info.token_required;
  $("connect").hidden = info.token_required; // a private server isn't for visitors to connect to
  $("mcp-url").textContent = `${location.origin}/mcp`;
  updateGo();
}
