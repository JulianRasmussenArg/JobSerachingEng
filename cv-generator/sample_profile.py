"""Fictional candidate used to show how the generator works. Replace with your own data.

The data lives in agent/shared/candidate.json so the agent (in every language) and this
generator use exactly the same work history.
"""
import json
import os

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agent", "shared", "candidate.json")
with open(_PATH, encoding="utf-8") as _f:
    _DATA = json.load(_f)

PROFILE = _DATA["profile"]
PROFILE["languages"] = [tuple(x) for x in PROFILE["languages"]]
