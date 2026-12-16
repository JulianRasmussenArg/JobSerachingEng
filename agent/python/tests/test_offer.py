import unittest

from jobagent.candidate import PROFILE, import_cv_generator
from jobagent.offer import to_offer

from .helpers import GOOD, good, parse


class ToOffer(unittest.TestCase):
    def test_maps_the_draft_to_the_generator_format(self):
        o = to_offer(parse(GOOD), number=3)
        self.assertEqual(o["folder"], "03 Northwind Freight")
        self.assertEqual(o["bullets"]["em"][0], "Hiring, 1:1s, feedback and career growth.")
        self.assertEqual(o["comp"][0], ("People leadership", "hiring, 1:1s, feedback and career growth"))
        self.assertFalse(o["letter"]["es"])
        self.assertEqual(len(o["letter"]["paras"]), 4)

    def test_spanish_letter(self):
        d = good()
        d["draft"]["letter"]["language"] = "es"
        self.assertTrue(to_offer(parse(d))["letter"]["es"])

    def test_no_draft(self):
        with self.assertRaises(ValueError):
            to_offer(parse(good(fit="no", hard_filters_failed=["Hybrid"], draft=None)))

    def test_generator_renders_the_offer(self):
        import_cv_generator()
        import base
        o = to_offer(parse(GOOD))
        html = base.cv(PROFILE, o)
        self.assertIn("Engineering Manager · Backend Platforms &amp; Remote Teams", html)
        self.assertIn("Defined roadmaps, KPIs and delivery metrics.", html)
        letter = base.letter(PROFILE, o)
        self.assertIn("I haven&#x27;t used Terraform", letter)


if __name__ == "__main__":
    unittest.main()
