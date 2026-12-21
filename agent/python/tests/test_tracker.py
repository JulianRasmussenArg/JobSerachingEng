import datetime
import os
import shutil
import tempfile
import unittest

from jobagent import tracker as T

D = datetime.date


def day(n):
    """Day n of December 2026."""
    return D(2026, 12, n)


def applied(t=None, on=1, **kw):
    t = t or T.Tracker()
    return t, T.add(t, "Northwind Freight", "Engineering Manager", day(on), status="applied", **kw)


class Changes(unittest.TestCase):
    def test_new_application_starts_as_found_with_a_next_action(self):
        t = T.Tracker()
        a = T.add(t, "Globex", "Tech Lead", day(3))
        self.assertEqual((a.id, a.status, a.awaiting), ("globex-tech-lead", "found", "me"))
        self.assertEqual((a.next_action, a.next_action_on), ("Decide whether to apply", day(3)))
        self.assertIsNone(T.follow_up_on(a))

    def test_applied_waits_ten_days_for_a_reply(self):
        _, a = applied(on=1)
        self.assertEqual((a.awaiting, a.last_contact, a.applied_on), ("them", day(1), day(1)))
        self.assertEqual(a.next_action_on, day(11))
        self.assertEqual(T.follow_up_on(a), day(11))

    def test_ids_are_unique_and_valid(self):
        t = T.Tracker()
        a = T.add(t, "Ñandú & Co.", "Sr. Tech Lead (.NET)", day(1))
        b = T.add(t, "Ñandú & Co.", "Sr. Tech Lead (.NET)", day(1))
        self.assertEqual(a.id, "and-co-sr-tech-lead-net")
        self.assertEqual(b.id, "and-co-sr-tech-lead-net-2")
        with self.assertRaises(ValueError):
            T.add(t, "X", "Y", day(1), app_id=a.id)
        with self.assertRaises(ValueError):
            T.Tracker.model_validate({"applications": [a.model_dump(), a.model_dump()]})

    def test_new_applications_are_found_or_applied_only(self):
        with self.assertRaises(ValueError):
            T.add(T.Tracker(), "X", "Y", day(1), status="offer")
        with self.assertRaises(ValueError):
            T.add(T.Tracker(), " ", "Y", day(1))

    def test_status_moves_set_the_next_action(self):
        t = T.Tracker()
        a = T.add(t, "Globex", "Tech Lead", day(1))
        T.set_status(a, "applied", day(2))
        self.assertEqual((a.applied_on, a.next_action_on), (day(2), day(12)))
        T.set_status(a, "interview", day(20), note="with Sara")
        self.assertEqual((a.next_action_on, T.follow_up_on(a)), (day(20), day(30)))
        T.set_status(a, "offer", day(28))
        self.assertEqual((a.awaiting, a.next_action), ("me", "Answer the offer"))
        T.set_status(a, "rejected", day(29))
        self.assertEqual((a.next_action, a.next_action_on), ("", None))
        self.assertEqual(a.applied_on, day(2))  # kept from the first time
        self.assertEqual([e.text for e in a.history],
                         ["added as found", "found -> applied", "applied -> interview: with Sara",
                          "interview -> offer", "offer -> rejected"])

    def test_unknown_status(self):
        _, a = applied()
        with self.assertRaises(ValueError):
            T.set_status(a, "ghosted", day(2))

    def test_a_reply_puts_the_ball_with_me_until_i_write(self):
        _, a = applied(on=1)
        T.reply(a, day(5), note="asked for availability")
        self.assertEqual((a.awaiting, a.next_action_on), ("me", day(5)))
        self.assertIsNone(T.follow_up_on(a))
        T.wrote(a, day(6))
        self.assertEqual((a.awaiting, T.follow_up_on(a), a.follow_ups), ("them", day(16), 0))

    def test_closed_applications_take_no_messages(self):
        _, a = applied()
        T.set_status(a, "discarded", day(2))
        for f in (T.reply, T.wrote, T.follow_up_sent):
            with self.assertRaises(ValueError):
                f(a, day(3))

    def test_set_next_and_notes(self):
        _, a = applied()
        T.set_next(a, "Send the portfolio link", day(4))
        T.add_note(a, day(2), "Recruiter is Dana")
        self.assertEqual((a.next_action, a.next_action_on), ("Send the portfolio link", day(4)))
        self.assertEqual(a.history[-1].text, "Recruiter is Dana")

    def test_remove(self):
        t, a = applied()
        T.remove(t, a.id)
        self.assertEqual(t.applications, [])
        with self.assertRaises(KeyError):
            T.get(t, a.id)


class FollowUps(unittest.TestCase):
    def test_due_after_ten_days_of_silence(self):
        _, a = applied(on=1)
        self.assertFalse(T.follow_up_due(a, day(10)))
        self.assertTrue(T.follow_up_due(a, day(11)))

    def test_at_most_two_per_application(self):
        _, a = applied(on=1)
        T.follow_up_sent(a, day(11))
        self.assertEqual((a.follow_ups, T.follow_up_on(a)), (1, day(21)))
        self.assertEqual(a.next_action, "Send a last follow-up if there's no reply")
        T.follow_up_sent(a, day(21))
        self.assertIsNone(T.follow_up_on(a))
        self.assertFalse(T.follow_up_due(a, day(31)))
        self.assertIn("No reply after 2 follow-ups", a.next_action)
        self.assertEqual(a.next_action_on, day(31))
        with self.assertRaises(ValueError):
            T.follow_up_sent(a, day(31))
        with self.assertRaises(ValueError):
            T.draft_follow_up(a, "Alex Sample")

    def test_the_cap_holds_across_statuses(self):
        _, a = applied(on=1)
        T.follow_up_sent(a, day(11))
        T.follow_up_sent(a, day(21))
        T.set_status(a, "interview", day(25))
        self.assertIsNone(T.follow_up_on(a))

    def test_no_follow_up_before_an_interview_or_for_other_statuses(self):
        t = T.Tracker()
        a = T.add(t, "Globex", "Tech Lead", day(1))
        self.assertFalse(T.follow_up_due(a, day(30)))  # found: nothing to follow up
        T.set_status(a, "interview", day(20))          # the interview is on the 20th
        self.assertFalse(T.follow_up_due(a, day(25)))
        self.assertTrue(T.follow_up_due(a, day(30)))
        T.set_status(a, "offer", day(31))
        self.assertFalse(T.follow_up_due(a, D(2027, 2, 1)))
        with self.assertRaises(ValueError):
            T.follow_up_sent(a, day(31))

    def test_due_list_and_agenda_order(self):
        t = T.Tracker()
        T.add(t, "Late", "Role", day(5), status="applied")
        T.add(t, "Early", "Role", day(1), status="applied")
        T.add(t, "Fresh", "Role", day(14), status="applied")
        gone = T.add(t, "Gone", "Role", day(1), status="applied")
        T.set_status(gone, "rejected", day(3))
        self.assertEqual([a.company for a in T.due(t, day(15))], ["Early", "Late"])
        self.assertEqual([a.company for a in T.agenda(t)], ["Early", "Late", "Fresh"])
        self.assertEqual(T.agenda(t, include_closed=True)[-1].company, "Gone")


class Drafts(unittest.TestCase):
    def test_first_follow_up_in_english(self):
        _, a = applied(on=1, contact="Dana Lee")
        d = T.draft_follow_up(a, "Alex Sample")
        self.assertEqual(d["to"], "Dana Lee")
        self.assertEqual(d["subject"], "Following up: Engineering Manager at Northwind Freight")
        self.assertTrue(d["body"].startswith("Hi Dana,\n\n"))
        self.assertIn("on December 1", d["body"])
        self.assertTrue(d["body"].endswith("Thanks,\nAlex\n"))

    def test_second_follow_up_asks_whether_the_process_moved_on(self):
        _, a = applied(on=1)
        T.follow_up_sent(a, day(11))
        d = T.draft_follow_up(a, "Alex Sample")
        self.assertTrue(d["body"].startswith("Hi,\n\n"))  # no contact: no name
        self.assertIn("If the process has moved on", d["body"])

    def test_after_an_interview_it_thanks_them(self):
        _, a = applied(on=1, contact="sara@example.com")
        T.set_status(a, "interview", day(10))
        d = T.draft_follow_up(a, "Alex Sample")
        self.assertTrue(d["body"].startswith("Hi,\n\n"))  # an email is not a name
        self.assertIn("Thanks again for the interview", d["body"])

    def test_spanish(self):
        _, a = applied(on=3, contact="Sara Saldarriaga")
        d = T.draft_follow_up(a, "Alex Sample", lang="es")
        self.assertEqual(d["subject"], "Seguimiento: Engineering Manager en Northwind Freight")
        self.assertIn("Hola Sara,", d["body"])
        self.assertIn("el 3 de diciembre", d["body"])
        self.assertTrue(d["body"].endswith("Saludos,\nAlex\n"))
        with self.assertRaises(ValueError):
            T.draft_follow_up(a, "Alex", lang="fr")

    def test_drafts_are_short(self):
        _, a = applied(on=1, contact="Dana Lee")
        for lang in ("en", "es"):
            self.assertLess(len(T.draft_follow_up(a, "Alex Sample", lang)["body"].split()), 60)


class Storage(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "apps.json")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_missing_file_is_an_empty_tracker(self):
        self.assertEqual(T.load(self.path).applications, [])

    def test_round_trip_keeps_everything(self):
        t, a = applied(on=1, contact="Dana")
        T.follow_up_sent(a, day(11))
        T.save(t, self.path)
        self.assertEqual(T.load(self.path), t)
        with open(self.path, encoding="utf-8") as f:
            text = f.read()
        self.assertIn('"last_contact": "2026-12-11"', text)
        T.save(T.load(self.path), self.path)
        with open(self.path, encoding="utf-8") as f:
            self.assertEqual(f.read(), text)  # saving again changes no byte


if __name__ == "__main__":
    unittest.main()
