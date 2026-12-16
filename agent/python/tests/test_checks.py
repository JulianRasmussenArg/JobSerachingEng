import copy
import unittest

from jobagent.checks import check

from .helpers import GOOD, good, parse


def with_draft(mutate):
    d = copy.deepcopy(GOOD)
    mutate(d["draft"])
    return parse(d)


class GoodAnswer(unittest.TestCase):
    def test_fixture_passes_every_rule(self):
        self.assertEqual(check(parse(GOOD)), [])


class HardFilters(unittest.TestCase):
    def test_fit_no_needs_a_failed_filter(self):
        issues = check(parse(good(fit="no", draft=None)))
        self.assertIn("fit is 'no' but no hard filter is listed", issues)

    def test_failed_filter_forces_fit_no(self):
        issues = check(parse(good(hard_filters_failed=["Hybrid in Austin"])))
        self.assertIn("a hard filter failed but fit is 'partial'", issues)

    def test_no_draft_for_rejected_post(self):
        issues = check(parse(good(fit="no", hard_filters_failed=["Hybrid in Austin"])))
        self.assertIn("drafted an application for a post that failed a hard filter", issues)

    def test_rejected_post_without_draft_is_clean(self):
        self.assertEqual(check(parse(good(fit="no", hard_filters_failed=["Hybrid"], draft=None))), [])

    def test_passing_post_needs_a_draft(self):
        self.assertIn("no draft for a post that passed the filters", check(parse(good(draft=None))))


class Citations(unittest.TestCase):
    def test_unknown_match_source(self):
        d = good()
        d["matches"][0]["source"] = "google"
        self.assertTrue(any("unknown source 'google'" in i for i in check(parse(d))))

    def test_bullets_for_unknown_role(self):
        a = with_draft(lambda d: d["bullets"].append({"role": "startup", "bullets": ["Founded a startup."]}))
        self.assertIn("bullets for unknown role 'startup'", check(a))


class InventedNumbers(unittest.TestCase):
    def test_number_from_another_role_is_flagged(self):
        # "10" exists under 'current', not under 'em'.
        a = with_draft(lambda d: d["bullets"][1]["bullets"].append("Managed a team of 10."))
        self.assertTrue(any("numbers not in that role: 10" in i for i in check(a)))

    def test_invented_metric_in_summary(self):
        a = with_draft(lambda d: d["summary"].append("Cut costs by 40%."))
        self.assertTrue(any("summary has numbers not in the profile: 40" in i for i in check(a)))

    def test_numbers_from_the_same_role_are_fine(self):
        a = with_draft(lambda d: d["bullets"][0]["bullets"].append("Grew the team to 10 engineers."))
        self.assertEqual(check(a), [])


class ForbiddenTechnologies(unittest.TestCase):
    def test_skill_not_in_profile(self):
        a = with_draft(lambda d: d["skills"].append({"name": "IaC", "detail": "Terraform"}))
        self.assertIn("CV claims 'Terraform', which is not in the profile", check(a))

    def test_go_matches_the_language_only(self):
        a = with_draft(lambda d: d["summary"].append("I like to go deep on Google-scale problems."))
        self.assertEqual(check(a), [])
        a = with_draft(lambda d: d["summary"].append("Backend services in Go."))
        self.assertIn("CV claims 'Go', which is not in the profile", check(a))

    def test_dotnet_and_csharp(self):
        a = with_draft(lambda d: d["competencies"].append({"name": "Backend", "detail": "C# and .NET"}))
        issues = check(a)
        self.assertIn("CV claims 'C#', which is not in the profile", issues)
        self.assertIn("CV claims '.NET', which is not in the profile", issues)


class CoverLetter(unittest.TestCase):
    def test_gaps_need_a_gaps_paragraph(self):
        a = with_draft(lambda d: d["letter"].update(gaps_paragraph=-1))
        self.assertIn("there are gaps but the cover letter has no paragraph naming them", check(a))

    def test_gaps_paragraph_out_of_range(self):
        a = with_draft(lambda d: d["letter"].update(gaps_paragraph=9))
        self.assertIn("there are gaps but the cover letter has no paragraph naming them", check(a))

    def test_no_gaps_no_paragraph_needed(self):
        d = good(gaps=[])
        d["draft"]["letter"]["gaps_paragraph"] = -1
        del d["draft"]["letter"]["paragraphs"][2]
        self.assertEqual(check(parse(d)), [])

    def test_missing_tech_outside_gaps_paragraph(self):
        a = with_draft(lambda d: d["letter"]["paragraphs"].__setitem__(1, "I automate infrastructure with Terraform."))
        self.assertIn("cover letter paragraph 2 mentions 'Terraform' outside the gaps paragraph", check(a))

    def test_missing_tech_inside_gaps_paragraph_is_fine(self):
        # The fixture's gaps paragraph already names Terraform.
        self.assertIn("Terraform", GOOD["draft"]["letter"]["paragraphs"][2])
        self.assertEqual(check(parse(GOOD)), [])


if __name__ == "__main__":
    unittest.main()
