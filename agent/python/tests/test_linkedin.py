import os
import shutil
import tempfile
import unittest
import zipfile
from types import SimpleNamespace

from jobagent import linkedin

from .helpers import HERE

EXPORT = os.path.join(HERE, "fixtures", "linkedin_export")


class FromExport(unittest.TestCase):
    def check(self, profile, skills):
        self.assertEqual(profile.name, "Alex Sample")
        self.assertEqual(profile.location, "Springfield, Example Country")
        self.assertEqual(profile.email, "alex.sample@example.com")      # the primary one
        self.assertEqual(profile.linkedin, "https://example.com/alex")
        keys = [j.key for j in profile.jobs]
        self.assertEqual(keys, ["acme-consulting-solution", "globex-software-engineer", "initech-senior-software"])
        acme = profile.jobs[0]
        self.assertEqual(acme.title, "Solution Lead — Acme Consulting")
        self.assertEqual(acme.dates, "Jan 2024 – Present")
        self.assertEqual(acme.intro, "Own the technical strategy and delivery of client solutions.")
        self.assertEqual(acme.bullets, ["Lead a team of 10 from planning through release.",
                                        "Set standards for code review, CI/CD and automated testing."])
        self.assertIsNone(profile.jobs[1].intro)
        self.assertEqual(profile.jobs[1].bullets[0], "Hiring, 1:1s, feedback and career growth.")
        self.assertEqual(profile.jobs[2].bullets, [])
        self.assertEqual(profile.education, ["B.Sc. in Computer Science, Example University — 2014"])
        self.assertEqual(profile.certifications, ["Example Cloud Practitioner — Example Vendor, Mar 2022"])
        self.assertEqual(profile.languages[0], ("English", "Native or bilingual proficiency"))
        self.assertEqual(skills, {"From LinkedIn": "Node.js, TypeScript, Engineering Management"})

    def test_folder(self):
        self.check(*linkedin.from_export(EXPORT))

    def test_zip_with_a_subfolder(self):
        tmp = tempfile.mkdtemp()
        try:
            z = os.path.join(tmp, "Basic_LinkedInDataExport.zip")
            with zipfile.ZipFile(z, "w") as f:
                for n in os.listdir(EXPORT):
                    f.write(os.path.join(EXPORT, n), "export/" + n)
            self.check(*linkedin.from_export(z))
        finally:
            shutil.rmtree(tmp)

    def test_missing_files_give_an_empty_profile(self):
        tmp = tempfile.mkdtemp()
        try:
            p, skills = linkedin.from_export(tmp)
            self.assertEqual((p.name, p.jobs, skills), ("Unnamed", [], {}))
        finally:
            shutil.rmtree(tmp)

    def test_not_a_zip_or_folder(self):
        with self.assertRaises(ValueError):
            linkedin.from_export(os.path.join(EXPORT, "Skills.csv"))


class Bullets(unittest.TestCase):
    def test_mixed_description(self):
        intro, bullets = linkedin._bullets("Led the platform team.\n1) Cut deploy time.\n* Hired 4 engineers.\nPlain line.")
        self.assertEqual(intro, "Led the platform team.")
        self.assertEqual(bullets, ["Cut deploy time.", "Hired 4 engineers.", "Plain line."])


class FromPdf(unittest.TestCase):
    def test_sends_the_pdf_and_rekeys_jobs(self):
        out = linkedin._Extracted(
            name="Alex Sample", location="Springfield", email="", linkedin="https://www.linkedin.com/in/example",
            jobs=[linkedin._Job(key="Bad Key!", title="Solution Lead — Acme", dates="2024 – Present", intro="", bullets=["A."]),
                  linkedin._Job(key="bad-key", title="EM — Globex", dates="2021 – 2023", intro="Managed teams.", bullets=[])],
            education=["B.Sc."], certifications=[], languages=[linkedin._Language(name="English", level="Native")],
            skills="Node.js, TypeScript")
        calls = []

        def parse(**kw):
            calls.append(kw)
            return SimpleNamespace(stop_reason="end_turn", parsed_output=out)

        client = SimpleNamespace(messages=SimpleNamespace(parse=parse))
        tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False)
        tmp.write(b"%PDF-1.4 fake")
        tmp.close()
        try:
            profile, skills = linkedin.from_pdf(tmp.name, client=client)
        finally:
            os.unlink(tmp.name)
        doc = calls[0]["messages"][0]["content"][0]
        self.assertEqual(doc["source"]["media_type"], "application/pdf")
        self.assertEqual(calls[0]["model"], "claude-opus-5-5")
        self.assertEqual([j.key for j in profile.jobs], ["bad-key", "bad-key-2"])
        self.assertIsNone(profile.jobs[0].intro)
        self.assertEqual(profile.languages, [("English", "Native")])
        self.assertEqual(skills, {"From LinkedIn": "Node.js, TypeScript"})

    def test_failure_raises(self):
        client = SimpleNamespace(messages=SimpleNamespace(parse=lambda **kw: SimpleNamespace(stop_reason="refusal", parsed_output=None)))
        tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False)
        tmp.close()
        try:
            with self.assertRaises(RuntimeError):
                linkedin.from_pdf(tmp.name, client=client)
        finally:
            os.unlink(tmp.name)


if __name__ == "__main__":
    unittest.main()
