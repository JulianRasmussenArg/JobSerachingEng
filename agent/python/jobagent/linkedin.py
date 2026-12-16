"""Builds a candidate profile from LinkedIn, using the two exports LinkedIn itself offers.

1. The data export (Settings > Data privacy > Get a copy of your data). LinkedIn emails a
   ZIP with CSV files: Profile.csv, Positions.csv, Education.csv, Skills.csv,
   Languages.csv, Certifications.csv and Email Addresses.csv. `from_export()` reads the
   ZIP (or the unzipped folder) with no network and no model: it is deterministic.
2. The profile PDF (your profile > More > Save to PDF). `from_pdf()` sends the PDF to
   Claude and asks for the same structure. Use it when you don't want to wait for the
   data export.

Neither path logs in to LinkedIn or scrapes it: both start from files LinkedIn gives you.
Column names are matched loosely (case and spacing ignored), because LinkedIn has changed
them over time.
"""
import base64
import csv
import io
import os
import re
import zipfile
from typing import Dict, List, Optional, Tuple

from pydantic import BaseModel, Field

from .profile import Job, Profile, slug

MODEL = "claude-opus-5-5"


# ---------- reading the export ----------

def _norm(s):
    return re.sub(r"[^a-z]", "", (s or "").lower())


def _read_files(path) -> Dict[str, str]:
    """{normalized file name: text} for every CSV in a ZIP or a folder."""
    out = {}
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            for n in z.namelist():
                if n.lower().endswith(".csv"):
                    out[_norm(os.path.basename(n)[:-4])] = z.read(n).decode("utf-8-sig", "replace")
    elif os.path.isdir(path):
        for root, _, files in os.walk(path):
            for n in files:
                if n.lower().endswith(".csv"):
                    with open(os.path.join(root, n), encoding="utf-8-sig", errors="replace") as f:
                        out[_norm(n[:-4])] = f.read()
    else:
        raise ValueError("expected the LinkedIn export ZIP or its unzipped folder: %s" % path)
    return out


def _rows(files, name) -> List[Dict[str, str]]:
    text = files.get(_norm(name))
    if not text:
        return []
    # Some LinkedIn CSVs start with a "Notes:" block (quoted text, then a blank line).
    lines = text.splitlines()
    if lines and lines[0].strip().lower().startswith("notes"):
        lines.pop(0)
        while lines and (not lines[0].strip() or lines[0].lstrip().startswith('"')):
            lines.pop(0)
    return [{_norm(k): (v or "").strip() for k, v in r.items() if k} for r in csv.DictReader(io.StringIO("\n".join(lines)))]


def _get(row, *names):
    for n in names:
        v = row.get(_norm(n))
        if v:
            return v
    return ""


def _dates(start, end):
    start = start or "?"
    return "%s – %s" % (start, end or "Present")


def _bullets(description) -> Tuple[Optional[str], List[str]]:
    """Splits a LinkedIn position description into an intro line and bullets."""
    lines = [l.strip() for l in re.split(r"[\r\n]+", description or "") if l.strip()]
    intro, bullets = None, []
    for l in lines:
        m = re.match(r"^\s*(?:[-•*·▪●–]|\d+[.)])\s*(.+)", l)
        if m:
            bullets.append(m.group(1).strip())
        elif intro is None and not bullets:
            intro = l
        else:
            bullets.append(l)
    return intro, bullets


def from_export(path) -> Tuple[Profile, Dict[str, str]]:
    """Returns (profile, skills) from a LinkedIn data export ZIP or folder."""
    files = _read_files(path)
    prof = (_rows(files, "Profile") or [{}])[0]
    name = " ".join(x for x in (_get(prof, "First Name"), _get(prof, "Last Name")) if x) or "Unnamed"

    jobs, taken = [], set()
    for r in _rows(files, "Positions"):
        company, title = _get(r, "Company Name", "Company"), _get(r, "Title")
        if not (company or title):
            continue
        intro, bullets = _bullets(_get(r, "Description"))
        key = slug("%s %s" % (company, title), taken)
        taken.add(key)
        jobs.append(Job(key=key, title=" — ".join(x for x in (title, company) if x),
                        dates=_dates(_get(r, "Started On", "Start Date"), _get(r, "Finished On", "End Date")),
                        intro=intro, bullets=bullets))

    education = []
    for r in _rows(files, "Education"):
        school, degree = _get(r, "School Name", "School"), _get(r, "Degree Name", "Degree")
        end = _get(r, "End Date", "Finished On")
        education.append(", ".join(x for x in (degree, school) if x) + (" — %s" % end if end else ""))

    certs = []
    for r in _rows(files, "Certifications"):
        n, auth, d = _get(r, "Name"), _get(r, "Authority"), _get(r, "Started On")
        if n:
            certs.append(" — ".join(x for x in (n, ", ".join(y for y in (auth, d) if y)) if x))

    langs = [(_get(r, "Name"), _get(r, "Proficiency") or "—") for r in _rows(files, "Languages") if _get(r, "Name")]

    emails = _rows(files, "Email Addresses")
    primary = next((e for e in emails if _get(e, "Primary").lower() == "yes"), emails[0] if emails else {})

    skills_list = [_get(r, "Name") for r in _rows(files, "Skills") if _get(r, "Name")]
    skills = {"From LinkedIn": ", ".join(skills_list)} if skills_list else {}

    profile = Profile(name=name, location=_get(prof, "Geo Location", "Location"),
                      email=_get(primary, "Email Address"), linkedin=_first_url(_get(prof, "Websites")),
                      jobs=jobs, education=education, certifications=certs, languages=langs)
    return profile, skills


def _first_url(text):
    m = re.search(r"https?://\S+", text or "")
    return m.group(0).rstrip("],") if m else ""


# ---------- the profile PDF, read by Claude ----------

class _Job(BaseModel):
    key: str
    title: str
    dates: str
    intro: str
    bullets: List[str]


class _Language(BaseModel):
    name: str
    level: str


class _Extracted(BaseModel):
    """What Claude returns for a profile PDF. Plain fields, no defaults, so it maps
    cleanly to a structured-output schema."""
    name: str
    location: str
    email: str
    linkedin: str
    jobs: List[_Job]
    education: List[str]
    certifications: List[str]
    languages: List[_Language]
    skills: str = Field(description="Comma-separated")


PDF_PROMPT = """This is a LinkedIn profile saved as PDF. Extract the candidate's CV data.
Copy facts exactly as written: do not reword, summarize away, merge or invent anything.
- jobs: one per position, most recent first. title is "Role — Company". dates as written
  (e.g. "Jan 2021 – Present"). intro is the first sentence of the description if it is not a
  list item; every other line or list item is a bullet. key: a short lowercase slug of
  company and role, unique.
- education: "Degree, School — years". certifications and languages as written.
- skills: the "Top Skills" or skills section, comma-separated.
Leave a field empty when the PDF doesn't show it."""


def from_pdf(path, client=None) -> Tuple[Profile, Dict[str, str]]:
    """Returns (profile, skills) from a LinkedIn profile PDF, read by Claude."""
    import anthropic

    with open(path, "rb") as f:
        data = base64.standard_b64encode(f.read()).decode()
    client = client or anthropic.Anthropic()
    response = client.messages.parse(
        model=MODEL,
        max_tokens=16000,
        messages=[{"role": "user", "content": [
            {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": data}},
            {"type": "text", "text": PDF_PROMPT},
        ]}],
        output_format=_Extracted,
        output_config={"effort": "low"},
    )
    if response.stop_reason != "end_turn" or response.parsed_output is None:
        raise RuntimeError("could not read the profile PDF (stop_reason=%s)" % response.stop_reason)
    out = response.parsed_output
    # Re-key defensively: keys must be valid and unique whatever the model returned.
    jobs, taken = [], set()
    for j in out.jobs:
        key = slug(j.key or j.title, taken)
        taken.add(key)
        jobs.append(Job(key=key, title=j.title, dates=j.dates, intro=j.intro or None, bullets=j.bullets))
    profile = Profile(name=out.name, location=out.location, email=out.email, linkedin=out.linkedin, jobs=jobs,
                      education=out.education, certifications=out.certifications,
                      languages=[(l.name, l.level) for l in out.languages])
    return profile, ({"From LinkedIn": out.skills} if out.skills else {})
