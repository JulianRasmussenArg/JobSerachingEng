"""Writes the shared JSON Schemas from the Pydantic models:

- agent/shared/fit_analysis.schema.json  what the agent returns (from schema.py)
- agent/shared/candidate.schema.json     the candidate file format (from profile.py)
- agent/shared/tracker.schema.json       the applications tracker format (from tracker.py)

Every implementation (Python, TypeScript, Java, C#) uses these as the contract.
Run after changing either model:  python -m jobagent.export_schema
"""
import json
import os

from .candidate import SHARED
from .profile import CandidateFile
from .schema import FitAnalysis
from .tracker import Tracker

SCHEMAS = {"fit_analysis.schema.json": FitAnalysis, "candidate.schema.json": CandidateFile,
           "tracker.schema.json": Tracker}

if __name__ == "__main__":
    for name, model in SCHEMAS.items():
        path = os.path.join(SHARED, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(model.model_json_schema(by_alias=True), f, indent=2)
            f.write("\n")
        print("wrote", os.path.normpath(path))
