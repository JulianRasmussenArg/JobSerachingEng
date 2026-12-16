"""Loads the candidate and the search criteria from agent/shared/candidate.json
(or the file named by the JOBAGENT_PROFILE environment variable).

The same file feeds cv-generator, so the drafted CV and the printed PDF use the same
work history. Replace it with your own data to use the agent for real.
"""
import json
import os
import sys

SHARED = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "shared"))
CV_GENERATOR = os.path.normpath(os.path.join(SHARED, "..", "..", "cv-generator"))

# Set JOBAGENT_PROFILE to use another candidate file (for example your real one, kept out of git).
PATH = os.environ.get("JOBAGENT_PROFILE") or os.path.join(SHARED, "candidate.json")

with open(PATH, encoding="utf-8") as f:
    _DATA = json.load(f)

PROFILE = _DATA["profile"]
PROFILE["languages"] = [tuple(x) for x in PROFILE["languages"]]
SKILLS = _DATA["skills"]
NOT_IN_PROFILE = _DATA["not_in_profile"]
LIMITED = _DATA["limited"]
CRITERIA = _DATA["criteria"]


def role_keys():
    return [j["key"] for j in PROFILE["jobs"]]


def profile_text():
    """The candidate profile as plain text for the prompt. Contact details are left out."""
    lines = ["Name: %s" % PROFILE["name"], "Work history (role key in brackets):"]
    for j in PROFILE["jobs"]:
        lines.append("[%s] %s (%s)" % (j["key"], j["title"], j["dates"]))
        if j.get("intro"):
            lines.append("  - " + j["intro"])
        lines += ["  - " + b for b in j.get("bullets", [])]
    lines.append("Education: " + "; ".join(PROFILE["education"]))
    lines.append("Certifications: " + "; ".join(PROFILE["certifications"]))
    lines.append("Languages: " + "; ".join("%s (%s)" % l for l in PROFILE["languages"]))
    lines.append("Skills: " + "; ".join("%s: %s" % kv for kv in SKILLS.items()))
    lines.append("Not in profile (always a gap, never claim): " + ", ".join(NOT_IN_PROFILE))
    lines.append("Limited: " + "; ".join("%s (%s)" % kv for kv in LIMITED.items()))
    return "\n".join(lines)


def role_text(key):
    j = next(j for j in PROFILE["jobs"] if j["key"] == key)
    return " ".join([j["title"], j.get("intro", "")] + j.get("bullets", []))


def import_cv_generator():
    """Makes cv-generator/base.py importable and returns its build() function."""
    if CV_GENERATOR not in sys.path:
        sys.path.insert(0, CV_GENERATOR)
    from base import build
    return build
