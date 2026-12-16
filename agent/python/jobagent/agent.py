"""One call to Claude with structured output, then the code checks."""
from dataclasses import dataclass, field
from typing import List, Optional

import anthropic

from .checks import check
from .prompt import system_prompt, user_message
from .schema import FitAnalysis

MODEL = "claude-opus-5-5"


class Refused(Exception):
    """Claude declined the request (stop_reason 'refusal')."""


@dataclass
class AnalysisResult:
    analysis: FitAnalysis
    issues: List[str] = field(default_factory=list)
    model: str = MODEL
    input_tokens: int = 0
    output_tokens: int = 0

    @property
    def ok(self):
        return not self.issues


def analyze(post_text: str, client: Optional[anthropic.Anthropic] = None, effort: str = "high") -> AnalysisResult:
    """Analyze one job post. Raises Refused if Claude declines; API errors propagate."""
    if not post_text.strip():
        raise ValueError("empty job post")
    client = client or anthropic.Anthropic()
    response = client.beta.messages.parse(
        model=MODEL,
        max_tokens=16000,
        system=system_prompt(),
        messages=[{"role": "user", "content": user_message(post_text)}],
        output_format=FitAnalysis,
        output_config={"effort": effort},
        # If a safety classifier declines, the API retries on a fallback model in the same call.
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )
    if response.stop_reason == "refusal":
        raise Refused(getattr(response.stop_details, "explanation", None) or "request declined")
    if response.stop_reason == "max_tokens" or response.parsed_output is None:
        raise RuntimeError("the answer was cut off or could not be parsed (stop_reason=%s)" % response.stop_reason)
    a = response.parsed_output
    return AnalysisResult(analysis=a, issues=check(a), model=response.model,
                          input_tokens=response.usage.input_tokens, output_tokens=response.usage.output_tokens)
