import os
import shutil
import tempfile
import unittest

from pydantic import ValidationError

from jobagent import profile as P
from jobagent.candidate import SHARED


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "candidate.json")
        shutil.copy(os.path.join(SHARED, "candidate.json"), self.path)
        self.c = P.load(self.path)

    def tearDown(self):
        shutil.rmtree(self.dir)


class LoadSave(Base):
    def test_shared_sample_is_valid_and_clean(self):
        self.assertEqual([j.key for j in self.c.profile.jobs], ["current", "em", "dev"])
        self.assertEqual(P.warnings(self.c), [])

    def test_round_trip_keeps_the_file_identical(self):
        with open(self.path, encoding="utf-8") as f:
            before = f.read()
        P.save(self.c, self.path)
        with open(self.path, encoding="utf-8") as f:
            self.assertEqual(f.read(), before)

    def test_duplicate_keys_are_rejected(self):
        data = self.c.model_dump(by_alias=True)
        data["profile"]["jobs"][1]["key"] = "current"
        with self.assertRaises(ValidationError):
            P.CandidateFile.model_validate(data)

    def test_bad_key_is_rejected(self):
        with self.assertRaises(ValidationError):
            P.Job(key="Has Spaces", title="x", dates="x")


class Edits(Base):
    def test_set_profile_and_criteria_fields(self):
        P.set_field(self.c, "location", "Tandil, Argentina")
        P.set_field(self.c, "hire_from", "Uruguay")
        P.set_field(self.c, "target_roles", "EM, Tech Lead , ")
        self.assertEqual(self.c.profile.location, "Tandil, Argentina")
        self.assertEqual(self.c.criteria.hire_from, "Uruguay")
        self.assertEqual(self.c.criteria.target_roles, ["EM", "Tech Lead"])
        with self.assertRaises(KeyError):
            P.set_field(self.c, "salary", "1")

    def test_add_job_generates_a_unique_key_at_the_top(self):
        k1 = P.add_job(self.c, "Staff Engineer — Hooli", "2025 – Present")
        k2 = P.add_job(self.c, "Staff Engineer — Hooli", "2019")
        self.assertEqual((k1, k2), ("staff-engineer-hooli", "staff-engineer-hooli-2"))
        self.assertEqual(self.c.profile.jobs[0].key, k2)
        P.add_job(self.c, "Intern — X", "2010", key="intern", last=True)
        self.assertEqual(self.c.profile.jobs[-1].key, "intern")
        with self.assertRaises(KeyError):
            P.add_job(self.c, "Again", "2010", key="intern")

    def test_edit_and_rename_job(self):
        P.update_job(self.c, "dev", dates="2014 – 2021", new_key="initech")
        self.assertEqual(self.c.profile.jobs[2].key, "initech")
        self.assertEqual(self.c.profile.jobs[2].dates, "2014 – 2021")
        with self.assertRaises(KeyError):
            P.update_job(self.c, "initech", new_key="em")
        with self.assertRaises(KeyError):
            P.update_job(self.c, "nope", title="x")

    def test_bullets(self):
        P.add_bullet(self.c, "dev", "Wrote the payments API.")
        self.assertEqual(self.c.profile.jobs[2].bullets[-1], "Wrote the payments API.")
        P.remove_bullet(self.c, "dev", 1)
        self.assertNotIn("Built REST APIs and integrations in Node.js and Java.", self.c.profile.jobs[2].bullets)
        with self.assertRaises(IndexError):
            P.remove_bullet(self.c, "dev", 99)

    def test_remove_job(self):
        P.remove_job(self.c, "dev")
        self.assertEqual([j.key for j in self.c.profile.jobs], ["current", "em"])

    def test_skills_lacks_and_limits(self):
        P.set_skill(self.c, "Mobile", "Flutter")
        P.lack(self.c, "Elixir")
        P.lack(self.c, "Elixir")
        P.limit(self.c, "Vue", "read-only")
        self.assertEqual(self.c.skills["Mobile"], "Flutter")
        self.assertEqual(self.c.not_in_profile.count("Elixir"), 1)
        self.assertEqual(self.c.limited["Vue"], "read-only")
        P.set_skill(self.c, "Mobile", "")
        P.unlack(self.c, "Elixir")
        P.limit(self.c, "Vue", "")
        self.assertNotIn("Mobile", self.c.skills)
        self.assertNotIn("Elixir", self.c.not_in_profile)
        self.assertNotIn("Vue", self.c.limited)


class Warnings(Base):
    def test_empty_profile_warns_about_everything_missing(self):
        w = P.warnings(P.new("Someone"))
        self.assertTrue(any("no jobs" in x for x in w))
        self.assertTrue(any("not_in_profile is empty" in x for x in w))
        self.assertTrue(any("hire_from is empty" in x for x in w))

    def test_contradiction_between_skills_and_lacks(self):
        P.set_skill(self.c, "IaC", "Terraform")
        self.assertIn("'Terraform' is both in skills and in not_in_profile", P.warnings(self.c))

    def test_job_with_nothing_to_cite(self):
        P.add_job(self.c, "Advisor — Y", "2025", key="advisor")
        self.assertIn("job 'advisor' has no intro or bullets: the agent can't cite anything from it", P.warnings(self.c))


class Merge(Base):
    def test_import_replaces_history_and_keeps_what_linkedin_cant_know(self):
        imported = P.Profile(name="Alex Sample", jobs=[P.Job(key="new", title="T — C", dates="2025")])
        c = P.merge_imported(self.c, imported, {"From LinkedIn": "Node.js", "Backend": "ignored"})
        self.assertEqual([j.key for j in c.profile.jobs], ["new"])
        self.assertEqual(c.profile.email, self.c.profile.email)      # kept: import had none
        self.assertEqual(c.not_in_profile, self.c.not_in_profile)
        self.assertEqual(c.limited, self.c.limited)
        self.assertEqual(c.criteria, self.c.criteria)
        self.assertEqual(c.skills["Backend"], self.c.skills["Backend"])  # hand-written wins
        self.assertEqual(c.skills["From LinkedIn"], "Node.js")

    def test_first_import_without_a_file(self):
        c = P.merge_imported(None, P.Profile(name="A"), {"From LinkedIn": "X"})
        self.assertEqual(c.skills, {"From LinkedIn": "X"})


if __name__ == "__main__":
    unittest.main()
