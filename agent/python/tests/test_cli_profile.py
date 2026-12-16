import contextlib
import io
import os
import shutil
import tempfile
import unittest

from jobagent import __main__ as cli
from jobagent import profile as P

from .helpers import HERE

EXPORT = os.path.join(HERE, "fixtures", "linkedin_export")


class ProfileCli(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "me.json")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main(["profile", "--file", self.path] + list(args))
        return code, out.getvalue() + err.getvalue()

    def test_build_a_profile_from_scratch(self):
        self.assertEqual(self.run_cli("init", "Alex Sample")[0], 0)
        self.run_cli("set", "hire_from", "Argentina")
        code, out = self.run_cli("add-job", "Engineering Manager — Globex", "2021 – 2024", "--key", "em")
        self.assertIn("added job 'em'", out)
        self.run_cli("add-bullet", "em", "Hiring and 1:1s.")
        self.run_cli("skill", "Backend", "Node.js, Java")
        self.run_cli("lack", "Go", "Kafka")
        self.run_cli("limit", "React", "maintenance only")
        c = P.load(self.path)
        self.assertEqual(c.profile.jobs[0].bullets, ["Hiring and 1:1s."])
        self.assertEqual(c.not_in_profile, ["Go", "Kafka"])
        self.assertEqual(P.warnings(c), [])
        code, out = self.run_cli("show")
        self.assertIn("[em] Engineering Manager — Globex (2021 – 2024)", out)
        self.assertIn("Not in profile: Go, Kafka", out)

    def test_init_does_not_overwrite(self):
        self.run_cli("init", "A")
        code, out = self.run_cli("init", "B")
        self.assertEqual(code, 1)
        self.assertIn("already exists", out)
        self.assertEqual(self.run_cli("init", "B", "--force")[0], 0)

    def test_import_linkedin_export(self):
        code, out = self.run_cli("import-linkedin", EXPORT)
        self.assertEqual(code, 0)
        self.assertIn("Imported 3 jobs", out)
        self.assertIn("not_in_profile is empty", out)  # the warning that asks for gaps
        self.assertEqual(P.load(self.path).profile.name, "Alex Sample")

    def test_dry_run_saves_nothing(self):
        code, out = self.run_cli("import-linkedin", EXPORT, "--dry-run")
        self.assertIn("(dry run: nothing saved)", out)
        self.assertFalse(os.path.exists(self.path))

    def test_errors_are_reported_with_exit_code_2(self):
        self.run_cli("init", "A")
        code, out = self.run_cli("remove-job", "nope")
        self.assertEqual(code, 2)
        self.assertIn("error: no job with key 'nope'", out)
        code, out = self.run_cli("add-job", "X", "2020", "--key", "Bad Key")
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
