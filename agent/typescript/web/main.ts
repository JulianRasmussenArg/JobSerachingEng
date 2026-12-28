/**
 * The page: reads a CV into an editable profile, sends it with a job post, shows the answer
 * and downloads the PDFs. The model's text and the post are only ever inserted as text nodes.
 */
import type { CandidateFile } from "../src/profile.ts";
import type { FitAnalysis } from "../src/schema.ts";
import { emptyForm, missing, newJobKey, toCandidate, toForm, WORK_MODELS, type ProfileForm } from "./form.ts";

interface Info {
  candidate: string;
  roles: Record<string, string>;
  token_required: boolean;
  limits: { post_chars: number; upload_bytes: number };
  analyses: { per_day: number; left_today: number | null };
}
interface Answer { analysis: FitAnalysis; issues: string[]; ok: boolean }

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
let info: Info = { candidate: "Sample candidate", roles: {}, token_required: false, limits: { post_chars: 20_000, upload_bytes: 5 * 1024 * 1024 }, analyses: { per_day: 0, left_today: null } };

function remember() {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ form, post: $<HTMLTextAreaElement>("post").value }));
  } catch { /* storage is off or full: the page still works */ }
}

function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null");
    if (!saved) return;
    $<HTMLTextAreaElement>("post").value = saved.post ?? "";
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

// ---------- the answer ----------

const FIT = { yes: "Good fit", partial: "Partial fit", no: "Not a fit" } as const;

interface Asked {
  post: string;
  candidate: CandidateFile | null;
  /** A saved example: shown with its post, and never sent to the server. */
  saved: boolean;
  /** The person asked for the drafts of a job that something rules out. */
  anyway?: boolean;
}

/** Sends a post to the agent and shows the answer. */
async function analyze(asked: Asked) {
  const { post, candidate, anyway } = asked;
  const r = await call("/analyze", JSON.stringify({ post, effort: "medium", ...(candidate ? { candidate } : {}), ...(anyway ? { draft_anyway: true } : {}) }), "application/json");
  showAnswer(await r.json(), asked);
}

/** Shown instead of the drafts when something rules the job out. */
function noDraft(asked: Asked) {
  const status = h("p", { className: "status" });
  status.setAttribute("role", "status");
  const b = h("button", { type: "button", className: "quiet", id: "anyway" }, "Write them anyway");
  b.addEventListener("click", () => void busy(status, [b, $<HTMLButtonElement>("go")], "Writing the CV and the letter. This can take a minute.", async () => {
    await analyze({ ...asked, anyway: true });
    return "";
  }).then(loadInfo));
  return h("div", { className: "note bad", id: "no-draft" }, h("b", {}, "The CV and cover letter weren't written, because this job isn't a fit."),
    h("p", {}, "If a reason above is wrong, correct your country, the kind of job you would take or your technologies under “Your CV”, and check the fit again."),
    !asked.saved && h("p", {}, "You can still ask for them. They won't hide what is missing: the letter names what rules the job out."),
    !asked.saved && h("div", { className: "row" }, b, h("span", { id: "anyway-cost" })),
    !asked.saved && status);
}

/** Keeps the button in step with the live checks left. */
function updateAnyway() {
  const b = document.getElementById("anyway") as HTMLButtonElement | null;
  if (!b) return;
  const left = info.analyses.left_today;
  b.disabled = left === 0;
  $("anyway-cost").textContent = left === null ? "" : left === 0 ? "Today's live checks are used up. Come back tomorrow." : `Uses one of the ${left} live checks left today.`;
}

function showAnswer({ analysis: a, issues, ok }: Answer, asked: Asked) {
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
  updateAnyway();
  box.focus({ preventScroll: true });
  box.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// ---------- wiring ----------

const mine = () => document.querySelector<HTMLInputElement>("input[name=who]:checked")!.value === "mine";

function go() {
  const status = $("status");
  const post = $<HTMLTextAreaElement>("post").value.trim();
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
  if (!post) {
    $("post").focus();
    return fail(status, "Paste a job post first.");
  }
  if (post.length > info.limits.post_chars) return fail(status, `The post is too long (max ${info.limits.post_chars.toLocaleString("en")} characters).`);
  void busy(status, [$<HTMLButtonElement>("go")], "Checking the post against the CV. This usually takes a minute or two.", async () => {
    await analyze({ post, candidate, saved: false });
    return "Done. The answer is below.";
  }).then(loadInfo);
}

$("go").addEventListener("click", go);
$("post").addEventListener("input", remember);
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
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-example]"))
  b.addEventListener("click", async () => {
    const r = await fetch(`/examples/${b.dataset.example}.json`).catch(() => null);
    if (!r?.ok) return fail($("ex-status"), "The example can't be loaded. Try again.");
    const { post, candidate, analysis } = await r.json();
    $("ex-status").textContent = "";
    showAnswer({ analysis, issues: [], ok: true }, { post, candidate, saved: true });
  });

restore();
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
  const { per_day, left_today } = info.analyses;
  const used = left_today === 0;
  $<HTMLButtonElement>("go").disabled = used;
  updateAnyway();
  $("quota").textContent = left_today === null ? ""
    : used ? "Today's live checks are used up. This demo runs on a small budget, so come back tomorrow, or open a saved example below."
    : `This demo runs on a small budget: ${left_today} of ${per_day} live checks left today, for all visitors.`;
}
