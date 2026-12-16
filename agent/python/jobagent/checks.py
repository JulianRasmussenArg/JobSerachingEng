"""Deterministic guardrails run on every answer, after the model and before a human.

The model is told the rules in the prompt; these checks verify them in code, so a
broken rule shows up as an issue instead of slipping into a CV.
"""
import re

from .candidate import NOT_IN_PROFILE, profile_text, role_keys, role_text
from .schema import FitAnalysis

NUM = re.compile(r"\d[\d,.]*\+?")


def _term(t):
    # Case-sensitive whole-word match, so "Go" matches the language but not "go" or "Google".
    return re.compile(r"(?<![\w.#])%s(?![\w#+])" % re.escape(t))


TERMS = {t: _term(t) for t in NOT_IN_PROFILE}


def _numbers(text):
    return {n.rstrip(".,+") for n in NUM.findall(text)}


def _claims_forbidden(text):
    return [t for t, rx in TERMS.items() if rx.search(text)]


def check(a: FitAnalysis):
    """Returns a list of issues (empty list = every rule held)."""
    issues = []
    keys = set(role_keys())

    if a.fit == "no" and not a.hard_filters_failed:
        issues.append("fit is 'no' but no hard filter is listed")
    if a.hard_filters_failed and a.fit != "no":
        issues.append("a hard filter failed but fit is '%s'" % a.fit)
    if a.fit == "no" and a.draft is not None:
        issues.append("drafted an application for a post that failed a hard filter")
    if a.fit != "no" and a.draft is None:
        issues.append("no draft for a post that passed the filters")

    for m in a.matches:
        if m.source not in keys | {"skills"}:
            issues.append("match '%s' cites unknown source '%s'" % (m.requirement, m.source))

    d = a.draft
    if d is None:
        return issues

    all_numbers = _numbers(profile_text())
    for rb in d.bullets:
        if rb.role not in keys:
            issues.append("bullets for unknown role '%s'" % rb.role)
            continue
        own = _numbers(role_text(rb.role))
        for b in rb.bullets:
            extra = _numbers(b) - own
            if extra:
                issues.append("bullet under '%s' has numbers not in that role: %s" % (rb.role, ", ".join(sorted(extra))))

    cv_text = " ".join([d.headline] + d.summary + ["%s %s" % (i.name, i.detail) for i in d.competencies + d.skills]
                       + [b for rb in d.bullets for b in rb.bullets])
    for t in _claims_forbidden(cv_text):
        issues.append("CV claims '%s', which is not in the profile" % t)
    extra = _numbers(" ".join([d.headline] + d.summary)) - all_numbers
    if extra:
        issues.append("summary has numbers not in the profile: %s" % ", ".join(sorted(extra)))

    L = d.letter
    if a.gaps and not 0 <= L.gaps_paragraph < len(L.paragraphs):
        issues.append("there are gaps but the cover letter has no paragraph naming them")
    for i, p in enumerate(L.paragraphs):
        if i != L.gaps_paragraph:
            for t in _claims_forbidden(p):
                issues.append("cover letter paragraph %d mentions '%s' outside the gaps paragraph" % (i + 1, t))
    return issues

