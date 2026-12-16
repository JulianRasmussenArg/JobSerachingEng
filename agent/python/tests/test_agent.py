import unittest

from jobagent import Refused, analyze
from jobagent.schema import FitAnalysis

from .helpers import GOOD, FakeClient, example, parse


class Analyze(unittest.TestCase):
    def test_returns_analysis_issues_and_usage(self):
        client = FakeClient(parse(GOOD))
        r = analyze(example("01-engineering-manager.txt"), client=client)
        self.assertTrue(r.ok)
        self.assertEqual(r.analysis.company, "Northwind Freight")
        self.assertEqual((r.input_tokens, r.output_tokens), (1200, 900))

    def test_request_shape(self):
        client = FakeClient(parse(GOOD))
        analyze("A post long enough to analyze.", client=client, effort="medium")
        call = client.calls[0]
        self.assertEqual(call["model"], "claude-opus-5-5")
        self.assertIs(call["output_format"], FitAnalysis)
        self.assertEqual(call["output_config"], {"effort": "medium"})
        self.assertEqual(call["fallbacks"], "default")
        self.assertIn("Never invent", call["system"])
        self.assertIn("A post long enough", call["messages"][0]["content"])

    def test_issues_are_reported_not_raised(self):
        bad = dict(GOOD, hard_filters_failed=["Hybrid"])
        r = analyze("post", client=FakeClient(parse(bad)))
        self.assertFalse(r.ok)
        self.assertTrue(r.issues)

    def test_refusal_raises(self):
        with self.assertRaises(Refused):
            analyze("post", client=FakeClient(None, stop_reason="refusal"))

    def test_truncated_answer_raises(self):
        with self.assertRaises(RuntimeError):
            analyze("post", client=FakeClient(None, stop_reason="max_tokens"))

    def test_empty_post(self):
        with self.assertRaises(ValueError):
            analyze("   ", client=FakeClient(parse(GOOD)))


if __name__ == "__main__":
    unittest.main()
