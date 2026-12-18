import contextlib
import io
import os
import shutil
import tempfile
import unittest
from unittest import mock

from jobagent import __main__ as cli
from jobagent import tracker as T
from jobagent.agent import AnalysisResult

from .helpers import EXAMPLES, GOOD, good, parse

ID = "northwind-freight-engineering-manager"


class TrackCli(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "apps.json")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main(["track", "--file", self.path] + list(args))
        return code, out.getvalue() + err.getvalue()

    def test_empty_list(self):
        code, out = self.run_cli("list")
        self.assertEqual(code, 0)
        self.assertIn("No applications yet", out)

    def test_from_applying_to_the_last_follow_up(self):
        code, out = self.run_cli("add", "Northwind Freight", "Engineering Manager", "--status", "applied",
                                 "--date", "2026-12-01", "--contact", "Dana Lee")
        self.assertEqual(code, 0)
        self.assertIn("added '%s'" % ID, out)

        code, out = self.run_cli("list", "--today", "2026-12-10")
        self.assertIn("next: Follow up if there's no reply (2026-12-11)", out)
        self.assertNotIn("follow-up due", out)

        code, out = self.run_cli("list", "--today", "2026-12-11")
        self.assertIn("<< follow-up due", out)
        self.assertIn("1 follow-up(s) due", out)

        code, out = self.run_cli("follow-up", "--today", "2026-12-11", "--name", "Alex Sample")
        self.assertEqual(code, 0)
        self.assertIn("To: Dana Lee", out)
        self.assertIn("Subject: Following up: Engineering Manager at Northwind Freight", out)
        self.assertIn("Drafts only: nothing was sent", out)
        self.assertEqual(T.load(self.path).applications[0].follow_ups, 0)  # drafting changes nothing

        self.run_cli("sent", ID, "--date", "2026-12-11")
        self.run_cli("sent", ID, "--date", "2026-12-21")
        code, out = self.run_cli("sent", ID, "--date", "2026-12-31")
        self.assertEqual(code, 2)
        self.assertIn("already had 2 follow-ups", out)
        code, out = self.run_cli("follow-up", "--today", "2027-01-30")
        self.assertIn("No follow-ups due.", out)

        code, out = self.run_cli("show", ID)
        self.assertIn("follow-ups sent: 2 of 2", out)
        self.assertIn("2026-12-21  follow-up 2 sent", out)

    def test_follow_up_for_one_application_that_is_not_due(self):
        self.run_cli("add", "Globex", "Tech Lead", "--status", "applied", "--date", "2026-12-10")
        code, out = self.run_cli("follow-up", "globex-tech-lead", "--today", "2026-12-12")
        self.assertEqual(code, 1)
        self.assertIn("until 2026-12-20", out)
        code, out = self.run_cli("follow-up", "globex-tech-lead", "--today", "2026-12-12", "--force", "--lang", "es")
        self.assertEqual(code, 0)
        self.assertIn("Seguimiento: Tech Lead en Globex", out)

    def test_status_reply_next_note_and_remove(self):
        self.run_cli("add", "Globex", "Tech Lead")
        code, out = self.run_cli("status", "globex-tech-lead", "interview", "--date", "2026-12-20",
                                 "--next", "Prepare the system design round", "--on", "2026-12-19")
        self.assertEqual(code, 0)
        a = T.load(self.path).applications[0]
        self.assertEqual((a.status, a.next_action, str(a.next_action_on)),
                         ("interview", "Prepare the system design round", "2026-12-19"))
        self.run_cli("reply", "globex-tech-lead", "--date", "2026-12-22", "--note", "second round")
        self.run_cli("note", "globex-tech-lead", "Ask about the team size")
        a = T.load(self.path).applications[0]
        self.assertEqual(a.awaiting, "me")
        self.assertEqual(a.history[-1].text, "Ask about the team size")
        self.run_cli("status", "globex-tech-lead", "discarded")
        code, out = self.run_cli("list")
        self.assertIn("No applications yet", out)  # closed ones are hidden by default
        code, out = self.run_cli("list", "--all")
        self.assertIn("discarded", out)
        self.assertEqual(self.run_cli("remove", "globex-tech-lead")[0], 0)
        self.assertEqual(T.load(self.path).applications, [])

    def test_errors_exit_with_code_2(self):
        self.assertEqual(self.run_cli("sent", "nope")[0], 2)
        self.run_cli("add", "Globex", "Tech Lead")
        code, out = self.run_cli("status", "globex-tech-lead", "applied", "--date", "18/12/2026")
        self.assertEqual(code, 2)
        self.assertIn("dates are YYYY-MM-DD", out)
        code, out = self.run_cli("reply", "globex-tech-lead", "--on", "2026-12-20")
        self.assertEqual(code, 2)
        self.assertIn("--on needs --next", out)


class AnalyzeAndTrack(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "apps.json")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def analyze(self, analysis):
        out = io.StringIO()
        post = os.path.join(EXAMPLES, "01-engineering-manager.txt")
        with mock.patch("jobagent.analyze", return_value=AnalysisResult(analysis)), contextlib.redirect_stdout(out):
            code = cli.main([post, "--track", "--tracker", self.path])
        return code, out.getvalue()

    def test_an_analyzed_post_is_tracked_as_found(self):
        code, out = self.analyze(parse(GOOD))
        self.assertEqual(code, 0)
        a = T.load(self.path).applications[0]
        self.assertIn("tracked as '%s' (found)" % a.id, out)
        self.assertEqual((a.company, a.role, a.status), ("Northwind Freight", "Engineering Manager, Platform", "found"))
        self.assertTrue(a.history[-1].text.startswith("fit partial: "))

    def test_a_rejected_post_is_tracked_as_discarded(self):
        self.analyze(parse(good(fit="no", hard_filters_failed=["Hybrid"], draft=None)))
        self.assertEqual(T.load(self.path).applications[0].status, "discarded")


if __name__ == "__main__":
    unittest.main()
