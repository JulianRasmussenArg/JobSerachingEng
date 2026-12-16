"""Job application agent: reads a job post, checks fit against a candidate profile,
and drafts a tailored CV and cover letter that only use real experience.

The core entry point is `analyze(post_text)`; it has no CLI or web dependencies so it can
be wrapped later by a web API (for example a FastAPI `/analyze` endpoint).
"""
from .agent import Refused, analyze, AnalysisResult  # noqa: F401
