"""Writes agent/shared/fit_analysis.schema.json from the Pydantic model.

The schema is the contract every implementation (Python, TypeScript, Java, C#) returns.
Run after changing schema.py:  python -m jobagent.export_schema
"""
import json
import os

from .candidate import SHARED
from .schema import FitAnalysis

if __name__ == "__main__":
    path = os.path.join(SHARED, "fit_analysis.schema.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(FitAnalysis.model_json_schema(), f, indent=2)
        f.write("\n")
    print("wrote", os.path.normpath(path))
