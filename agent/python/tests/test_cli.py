import contextlib
import io
import json
import os
import unittest
from unittest import mock

from jobagent import __main__ as cli
from jobagent.agent import AnalysisResult

from .helpers import EXAMPLES, GOOD, good, parse

POST = os.path.join(EXAMPLES, "01-engineering-manager.txt")


def run(args, result):
    out = io.StringIO()
    with mock.patch.object(cli, "analyze", return_value=result), contextlib.redirect_stdout(out):
        code = cli.main(args)
    return code, out.getvalue()


class Cli(unittest.TestCase):
    def test_text_report(self):
        code, out = run([POST], AnalysisResult(parse(GOOD)))
        self.assertEqual(code, 0)
        self.assertIn("Engineering Manager, Platform at Northwind Freight: fit PARTIAL", out)
        self.assertIn("GAP    Terraform", out)
        self.assertIn("Checks: all rules held", out)

    def test_json_report(self):
        code, out = run([POST, "--json"], AnalysisResult(parse(GOOD), issues=["x"]))
        self.assertEqual(code, 1)
        data = json.loads(out)
        self.assertEqual(data["analysis"]["fit"], "partial")
        self.assertEqual(data["issues"], ["x"])

    def test_no_pdfs_when_checks_fail(self):
        code, out = run([POST, "--pdf", "/tmp/never"], AnalysisResult(parse(GOOD), issues=["bad"]))
        self.assertEqual(code, 1)
        self.assertIn("No PDFs: fix the issues above first", out)

    def test_no_pdfs_for_rejected_posts(self):
        a = parse(good(fit="no", hard_filters_failed=["Hybrid"], draft=None))
        code, out = run([POST, "--pdf", "/tmp/never"], AnalysisResult(a))
        self.assertIn("No PDFs: the post failed a hard filter.", out)


if __name__ == "__main__":
    unittest.main()
