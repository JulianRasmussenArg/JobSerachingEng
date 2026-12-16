import copy
import json
import os
from types import SimpleNamespace

from jobagent.schema import FitAnalysis

HERE = os.path.dirname(os.path.abspath(__file__))
EXAMPLES = os.path.join(HERE, "..", "..", "shared", "examples")

with open(os.path.join(HERE, "fixtures", "good_analysis.json"), encoding="utf-8") as f:
    GOOD = json.load(f)


def good(**changes):
    """A deep copy of the good fixture as a dict, with top-level fields replaced."""
    d = copy.deepcopy(GOOD)
    d.update(changes)
    return d


def parse(d):
    return FitAnalysis.model_validate(d)


def example(name):
    with open(os.path.join(EXAMPLES, name), encoding="utf-8") as f:
        return f.read()


class FakeClient:
    """Stands in for anthropic.Anthropic: records the request, returns a canned response."""

    def __init__(self, parsed=None, stop_reason="end_turn", stop_details=None):
        self.calls = []
        resp = SimpleNamespace(parsed_output=parsed, stop_reason=stop_reason, stop_details=stop_details,
                               model="claude-opus-5-5", usage=SimpleNamespace(input_tokens=1200, output_tokens=900))

        def parse_(**kwargs):
            self.calls.append(kwargs)
            return resp

        self.beta = SimpleNamespace(messages=SimpleNamespace(parse=parse_))
