"""Create, validate and edit the candidate file (agent/shared/candidate.json by default).

The candidate file has four parts:
- profile: what goes on the CV (name, contact, jobs with bullets, education...).
- skills: what the candidate can claim, by category.
- not_in_profile / limited: what the candidate lacks or only knows a little. LinkedIn
  can't tell you this; you fill it in yourself, and it is what keeps the drafts honest.
- criteria: what the search is for (work model, country, target roles, salary rule).

Every function here is pure data in, data out, so a web API can reuse it later.
"""
import json
import os
import re
from typing import Dict, List, Optional, Tuple

from pydantic import BaseModel, Field, field_validator, model_validator

DEFAULT_PATH = os.environ.get("JOBAGENT_PROFILE") or os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "shared", "candidate.json"))


class Job(BaseModel):
    key: str = Field(description="Short id the model cites, e.g. 'current' or 'acme-em'")
    title: str = Field(description="'Role — Company', as printed on the CV")
    dates: str
    intro: Optional[str] = None
    bullets: List[str] = []

    @field_validator("key")
    @classmethod
    def _key(cls, v):
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", v):
            raise ValueError("job key must be lowercase letters, digits or '-', up to 31 chars")
        return v


class Profile(BaseModel):
    name: str
    location: str = ""
    email: str = ""
    phone: str = ""
    linkedin: str = ""
    jobs: List[Job] = []
    education: List[str] = []
    certifications: List[str] = []
    languages: List[Tuple[str, str]] = []

    @model_validator(mode="after")
    def _unique_keys(self):
        keys = [j.key for j in self.jobs]
        dup = sorted({k for k in keys if keys.count(k) > 1})
        if dup:
            raise ValueError("duplicate job keys: %s" % ", ".join(dup))
        return self


class Criteria(BaseModel):
    work_model: str = "100% remote"
    hire_from: str = ""
    target_roles: List[str] = []
    salary_rule: str = "Record the salary when published; never discard a post for salary alone."


class CandidateFile(BaseModel):
    comment: str = Field("", alias="_comment")
    profile: Profile
    skills: Dict[str, str] = {}
    not_in_profile: List[str] = []
    limited: Dict[str, str] = {}
    criteria: Criteria = Criteria()

    model_config = {"populate_by_name": True}


# ---------- load / save ----------

def load(path=DEFAULT_PATH) -> CandidateFile:
    with open(path, encoding="utf-8") as f:
        return CandidateFile.model_validate(json.load(f))


def save(c: CandidateFile, path=DEFAULT_PATH):
    data = c.model_dump(by_alias=True, exclude_none=True)
    if not data.get("_comment"):
        data.pop("_comment", None)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def new(name: str) -> CandidateFile:
    return CandidateFile(profile=Profile(name=name))


def warnings(c: CandidateFile) -> List[str]:
    """Things that are valid but will make the agent worse. Shown after every change."""
    w = []
    if not c.profile.jobs:
        w.append("no jobs yet: the agent has no experience to cite")
    for j in c.profile.jobs:
        if not j.bullets and not j.intro:
            w.append("job '%s' has no intro or bullets: the agent can't cite anything from it" % j.key)
    if not c.skills:
        w.append("no skills: add them with 'profile skill CATEGORY \"A, B, C\"'")
    if not c.not_in_profile:
        w.append("not_in_profile is empty: list the technologies you lack so the agent never claims them")
    if not c.criteria.hire_from:
        w.append("criteria.hire_from is empty: the remote filter needs your country")
    overlap = [t for t in c.not_in_profile if any(re.search(r"(?<![\w.#])%s(?![\w#+])" % re.escape(t), v) for v in c.skills.values())]
    for t in overlap:
        w.append("'%s' is both in skills and in not_in_profile" % t)
    return w


# ---------- edits ----------

def slug(text: str, taken=()) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:24].strip("-") or "job"
    key, n = base, 2
    while key in taken:
        key = "%s-%d" % (base, n)
        n += 1
    return key


def _job(c, key) -> Job:
    for j in c.profile.jobs:
        if j.key == key:
            return j
    raise KeyError("no job with key '%s' (have: %s)" % (key, ", ".join(j.key for j in c.profile.jobs) or "none"))


PROFILE_FIELDS = ("name", "location", "email", "phone", "linkedin")
CRITERIA_FIELDS = ("work_model", "hire_from", "salary_rule")


def set_field(c, field, value):
    if field in PROFILE_FIELDS:
        setattr(c.profile, field, value)
    elif field in CRITERIA_FIELDS:
        setattr(c.criteria, field, value)
    elif field == "target_roles":
        c.criteria.target_roles = [r.strip() for r in value.split(",") if r.strip()]
    else:
        raise KeyError("unknown field '%s' (use one of: %s, target_roles)" % (field, ", ".join(PROFILE_FIELDS + CRITERIA_FIELDS)))
    return c


def add_job(c, title, dates, key=None, intro=None, last=False):
    key = key or slug(title, {j.key for j in c.profile.jobs})
    job = Job(key=key, title=title, dates=dates, intro=intro)
    if key in {j.key for j in c.profile.jobs}:
        raise KeyError("job key '%s' already exists" % key)
    c.profile.jobs.insert(len(c.profile.jobs) if last else 0, job)
    return key


def update_job(c, job_key, title=None, dates=None, intro=None, new_key=None):
    """Changes the given fields of one job. new_key renames it (it must stay unique)."""
    j = _job(c, job_key)
    if new_key is not None and new_key != job_key:
        Job(key=new_key, title="x", dates="x")  # validates the format
        if new_key in {x.key for x in c.profile.jobs}:
            raise KeyError("job key '%s' already exists" % new_key)
        j.key = new_key
    for k, v in (("title", title), ("dates", dates), ("intro", intro)):
        if v is not None:
            setattr(j, k, v or None if k == "intro" else v)
    return c


def remove_job(c, key):
    c.profile.jobs.remove(_job(c, key))
    return c


def add_bullet(c, key, text):
    _job(c, key).bullets.append(text)
    return c


def remove_bullet(c, key, index):
    j = _job(c, key)
    if not 1 <= index <= len(j.bullets):
        raise IndexError("job '%s' has %d bullets" % (key, len(j.bullets)))
    del j.bullets[index - 1]
    return c


def set_skill(c, category, value):
    if value:
        c.skills[category] = value
    else:
        c.skills.pop(category, None)
    return c


def lack(c, tech):
    if tech not in c.not_in_profile:
        c.not_in_profile.append(tech)
    return c


def unlack(c, tech):
    c.not_in_profile = [t for t in c.not_in_profile if t != tech]
    return c


def limit(c, tech, note):
    if note:
        c.limited[tech] = note
    else:
        c.limited.pop(tech, None)
    return c


def merge_imported(current: Optional[CandidateFile], imported: Profile, imported_skills: Dict[str, str]) -> CandidateFile:
    """Replaces the CV part with an import and keeps what LinkedIn can't know.

    The work history, education, certifications and languages come from the import.
    Contact details fall back to the current file when the import has none.
    not_in_profile, limited and criteria are kept as they are. Imported skills are added
    to a separate category so nothing you wrote by hand is overwritten.
    """
    if current is None:
        c = CandidateFile(profile=imported, skills=dict(imported_skills))
        return c
    p = imported.model_copy()
    for f in ("email", "phone", "linkedin", "location"):
        if not getattr(p, f):
            setattr(p, f, getattr(current.profile, f))
    skills = dict(current.skills)
    for k, v in imported_skills.items():
        skills.setdefault(k, v)
    return current.model_copy(update={"profile": p, "skills": skills})
