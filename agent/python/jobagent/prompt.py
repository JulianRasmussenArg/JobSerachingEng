"""Fills agent/shared/system_prompt.md, the same template every implementation uses."""
import os

from .candidate import CRITERIA, SHARED, profile_text, role_keys

with open(os.path.join(SHARED, "system_prompt.md"), encoding="utf-8") as f:
    TEMPLATE = f.read()


def system_prompt():
    values = dict(profile=profile_text(), role_keys=", ".join(role_keys()),
                  work_model=CRITERIA["work_model"], hire_from=CRITERIA["hire_from"],
                  salary_rule=CRITERIA["salary_rule"])
    out = TEMPLATE
    for k, v in values.items():
        out = out.replace("{{%s}}" % k, v)
    return out


def user_message(post_text):
    return "Analyze this job post and draft the application.\n\n<job_post>\n%s\n</job_post>" % post_text
