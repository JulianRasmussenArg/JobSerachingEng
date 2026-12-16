"""Turns the agent's draft into the offer dict that cv-generator/base.py prints to PDF."""
import re

from .schema import FitAnalysis


def to_offer(a: FitAnalysis, number: int = 1):
    d = a.draft
    if d is None:
        raise ValueError("no draft: the post failed a hard filter")
    L = d.letter
    folder = "%02d %s" % (number, re.sub(r"[^\w .-]", "", a.company)[:40].strip())
    return dict(
        folder=folder, company=a.company, role=a.role,
        headline=d.headline,
        summary=d.summary,
        comp=[(i.name, i.detail) for i in d.competencies],
        bullets={rb.role: rb.bullets for rb in d.bullets},
        skills=[(i.name, i.detail) for i in d.skills],
        letter=dict(es=L.language == "es", to=L.company, re=L.role, salut=L.company,
                    paras=L.paragraphs),
    )
