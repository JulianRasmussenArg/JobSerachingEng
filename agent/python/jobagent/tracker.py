"""Track each application by status, with its next action and follow-ups.

The tracker file (JSON, format in agent/shared/tracker.schema.json) holds one entry per
application: company, role, status, the date of the last contact, who the ball is with,
the next action and how many follow-ups were sent.

Statuses, in order:

    found -> applied -> interview -> offer
    and, at any point, rejected (they said no) or discarded (I dropped it)

Follow-ups: when an application is 'applied' or 'interview', the last message was mine and
nobody has answered for FOLLOW_UP_AFTER_DAYS days, a follow-up is due. The code drafts a
short message; it never sends anything. After the person sends it, 'track sent' records it.
There are at most MAX_FOLLOW_UPS per application.

Every function here is pure data in, data out (the date is always a parameter), so a web
API can reuse it later and the tests don't depend on today's date.
"""
import datetime
import json
import os
import re
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

DEFAULT_PATH = os.environ.get("JOBAGENT_TRACKER") or os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "shared", "applications.json"))

FOLLOW_UP_AFTER_DAYS = 10
MAX_FOLLOW_UPS = 2

Status = Literal["found", "applied", "interview", "offer", "rejected", "discarded"]
STATUSES = ("found", "applied", "interview", "offer", "rejected", "discarded")
CLOSED = ("rejected", "discarded")
WAITING = ("applied", "interview")  # statuses where a silence can earn a follow-up


class Event(BaseModel):
    date: datetime.date
    text: str


class Application(BaseModel):
    id: str = Field(description="Short id used on the command line, e.g. 'acme-tech-lead'")
    company: str
    role: str
    url: str = ""
    contact: str = Field("", description="Who to write to (name or email), if known")
    status: Status = "found"
    created: datetime.date
    applied_on: Optional[datetime.date] = None
    last_contact: Optional[datetime.date] = Field(None, description="Last message, from either side")
    awaiting: Literal["me", "them"] = Field("me", description="Who owes the next message")
    next_action: str = ""
    next_action_on: Optional[datetime.date] = None
    follow_ups: int = Field(0, ge=0, description="Follow-ups sent so far")
    history: List[Event] = []

    @field_validator("id")
    @classmethod
    def _id(cls, v):
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", v):
            raise ValueError("application id must be lowercase letters, digits or '-', up to 41 chars")
        return v


class Tracker(BaseModel):
    applications: List[Application] = []

    @model_validator(mode="after")
    def _unique_ids(self):
        ids = [a.id for a in self.applications]
        dup = sorted({i for i in ids if ids.count(i) > 1})
        if dup:
            raise ValueError("duplicate application ids: %s" % ", ".join(dup))
        return self


# ---------- load / save ----------

def load(path=DEFAULT_PATH) -> Tracker:
    """An empty tracker when the file doesn't exist yet."""
    if not os.path.exists(path):
        return Tracker()
    with open(path, encoding="utf-8") as f:
        return Tracker.model_validate(json.load(f))


def save(t: Tracker, path=DEFAULT_PATH):
    data = t.model_dump(mode="json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def get(t: Tracker, app_id: str) -> Application:
    for a in t.applications:
        if a.id == app_id:
            return a
    raise KeyError("no application with id '%s'" % app_id)


def _slug(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:41].strip("-") or "app"


def new_id(t: Tracker, company: str, role: str) -> str:
    base = _slug("%s %s" % (company, role))[:38].strip("-")
    taken = {a.id for a in t.applications}
    i, candidate = 1, base
    while candidate in taken:
        i += 1
        candidate = "%s-%d" % (base, i)
    return candidate


# ---------- changes ----------

def _plus(day, days=FOLLOW_UP_AFTER_DAYS):
    return day + datetime.timedelta(days=days)


def _waiting_for_them(a: Application, day):
    a.awaiting = "them"
    a.last_contact = day
    if a.follow_ups >= MAX_FOLLOW_UPS:
        a.next_action = "No reply after %d follow-ups: decide whether to close it" % MAX_FOLLOW_UPS
    elif a.follow_ups:
        a.next_action = "Send a last follow-up if there's no reply"
    else:
        a.next_action = "Follow up if there's no reply"
    a.next_action_on = _plus(day)


def add(t: Tracker, company: str, role: str, day: datetime.date, status: str = "found",
        url: str = "", contact: str = "", app_id: Optional[str] = None, note: str = "") -> Application:
    """Add an application. Status 'found' (not applied yet) or 'applied'."""
    if status not in ("found", "applied"):
        raise ValueError("a new application starts as 'found' or 'applied'")
    if not company.strip() or not role.strip():
        raise ValueError("company and role can't be empty")
    app_id = app_id or new_id(t, company, role)
    if any(a.id == app_id for a in t.applications):
        raise ValueError("an application with id '%s' already exists" % app_id)
    a = Application(id=app_id, company=company.strip(), role=role.strip(), url=url, contact=contact,
                    created=day, history=[Event(date=day, text="added as %s" % status)])
    if status == "applied":
        a.status, a.applied_on = "applied", day
        _waiting_for_them(a, day)
    else:
        a.next_action, a.next_action_on = "Decide whether to apply", day
    if note:
        a.history.append(Event(date=day, text=note))
    t.applications.append(a)
    return a


def set_status(a: Application, status: str, day: datetime.date, note: str = ""):
    """Move to a new status and set the default next action for it.

    For 'interview', DAY is the date of the interview: the follow-up clock starts there,
    so a follow-up is never due before the interview happens.
    """
    if status not in STATUSES:
        raise ValueError("unknown status '%s' (use one of: %s)" % (status, ", ".join(STATUSES)))
    old = a.status
    a.status = status
    if status == "found":
        a.awaiting, a.next_action, a.next_action_on = "me", "Decide whether to apply", day
    elif status == "applied":
        a.applied_on = a.applied_on or day
        _waiting_for_them(a, day)
    elif status == "interview":
        _waiting_for_them(a, day)
        a.next_action, a.next_action_on = "Interview; follow up if there's no reply after it", day
    elif status == "offer":
        a.awaiting, a.last_contact = "me", day
        a.next_action, a.next_action_on = "Answer the offer", day
    else:  # rejected, discarded
        a.awaiting, a.next_action, a.next_action_on = "me", "", None
        if status == "rejected":
            a.last_contact = day
    a.history.append(Event(date=day, text="%s -> %s%s" % (old, status, ": " + note if note else "")))


def reply(a: Application, day: datetime.date, note: str = ""):
    """They answered: the next message is mine."""
    _require_open(a)
    a.awaiting, a.last_contact = "me", day
    a.next_action, a.next_action_on = "Answer them and update the status", day
    a.history.append(Event(date=day, text="they replied" + (": " + note if note else "")))


def wrote(a: Application, day: datetime.date, note: str = ""):
    """I wrote to them (an answer, a thank-you note). Not counted as a follow-up."""
    _require_open(a)
    _waiting_for_them(a, day)
    a.history.append(Event(date=day, text="I wrote to them" + (": " + note if note else "")))


def follow_up_sent(a: Application, day: datetime.date):
    """Record that the person sent the drafted follow-up."""
    _require_open(a)
    if a.status not in WAITING:
        raise ValueError("'%s' is %s: follow-ups are only for applied or interview" % (a.id, a.status))
    if a.follow_ups >= MAX_FOLLOW_UPS:
        raise ValueError("'%s' already had %d follow-ups, the maximum" % (a.id, MAX_FOLLOW_UPS))
    a.follow_ups += 1
    _waiting_for_them(a, day)
    a.history.append(Event(date=day, text="follow-up %d sent" % a.follow_ups))


def set_next(a: Application, text: str, day: Optional[datetime.date]):
    a.next_action, a.next_action_on = text, day


def add_note(a: Application, day: datetime.date, text: str):
    a.history.append(Event(date=day, text=text))


def remove(t: Tracker, app_id: str):
    t.applications.remove(get(t, app_id))


def _require_open(a: Application):
    if a.status in CLOSED:
        raise ValueError("'%s' is %s; set another status first if it's back on" % (a.id, a.status))


# ---------- follow-ups ----------

def follow_up_on(a: Application) -> Optional[datetime.date]:
    """The day the next follow-up becomes due, or None if none can be due."""
    if a.status not in WAITING or a.awaiting != "them" or a.follow_ups >= MAX_FOLLOW_UPS or not a.last_contact:
        return None
    return _plus(a.last_contact)


def follow_up_due(a: Application, today: datetime.date) -> bool:
    d = follow_up_on(a)
    return d is not None and today >= d


def due(t: Tracker, today: datetime.date) -> List[Application]:
    return sorted((a for a in t.applications if follow_up_due(a, today)), key=lambda a: a.last_contact)


def agenda(t: Tracker, include_closed: bool = False) -> List[Application]:
    """Open applications first, soonest next action first; undated ones after."""
    apps = [a for a in t.applications if include_closed or a.status not in CLOSED]
    far = datetime.date.max
    return sorted(apps, key=lambda a: (a.status in CLOSED, a.next_action_on or far, a.created))


_MONTHS_ES = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
              "septiembre", "octubre", "noviembre", "diciembre")


def _when(day, lang):
    if lang == "es":
        return "el %d de %s" % (day.day, _MONTHS_ES[day.month - 1])
    return "on %s %d" % (day.strftime("%B"), day.day)


def _first_name(contact):
    if not contact or "@" in contact:
        return ""
    return contact.split()[0]


def draft_follow_up(a: Application, sender: str, lang: str = "en") -> dict:
    """A short follow-up as {'to', 'subject', 'body'}. Only a draft: nothing is sent.

    The first one asks for an update; the second (the last) also asks them to say so if the
    process has moved on. After an interview it thanks them for the conversation instead.
    """
    if lang not in ("en", "es"):
        raise ValueError("language must be 'en' or 'es'")
    number = a.follow_ups + 1
    if number > MAX_FOLLOW_UPS:
        raise ValueError("'%s' already had %d follow-ups, the maximum" % (a.id, MAX_FOLLOW_UPS))
    name = _first_name(a.contact)
    when = " " + _when(a.applied_on, lang) if a.applied_on else ""
    signature = sender.split()[0] if sender.strip() else ""
    interview = a.status == "interview"

    if lang == "es":
        subject = "Seguimiento: %s en %s" % (a.role, a.company)
        lines = ["Hola %s," % name if name else "Hola,", ""]
        if interview:
            lines.append("Gracias de nuevo por la entrevista para el puesto de %s en %s. "
                         "Quería saber si hay novedades sobre los próximos pasos." % (a.role, a.company))
        elif number == 1:
            lines.append("Me postulé al puesto de %s en %s%s y me sigue interesando mucho. "
                         "Quería saber si hay novedades sobre el proceso." % (a.role, a.company, when))
        else:
            lines.append("Vuelvo a escribir por mi postulación al puesto de %s en %s. "
                         "Si el proceso ya avanzó con otra persona, les agradezco que me avisen "
                         "así actualizo mi seguimiento." % (a.role, a.company))
        lines += ["", "Saludos,", signature]
    else:
        subject = "Following up: %s at %s" % (a.role, a.company)
        lines = ["Hi %s," % name if name else "Hi,", ""]
        if interview:
            lines.append("Thanks again for the interview for the %s role at %s. "
                         "I wanted to check whether there's any update on next steps." % (a.role, a.company))
        elif number == 1:
            lines.append("I applied for the %s role at %s%s and I'm still very interested. "
                         "I wanted to check whether there's any update on the process." % (a.role, a.company, when))
        else:
            lines.append("I'm writing once more about my application for the %s role at %s. "
                         "If the process has moved on, I'd appreciate a quick note so I can "
                         "update my records." % (a.role, a.company))
        lines += ["", "Thanks,", signature]
    return {"to": a.contact, "subject": subject, "body": "\n".join(lines).rstrip() + "\n"}
