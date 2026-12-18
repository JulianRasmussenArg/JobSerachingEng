"""Command line.

    python -m jobagent analyze POST.txt [--pdf OUT_DIR] [--json] [--effort LEVEL]
    python -m jobagent profile COMMAND ...      (run 'profile -h' for the list)
    python -m jobagent track COMMAND ...        (run 'track -h' for the list)

'python -m jobagent POST.txt' still works as a shortcut for 'analyze'.
The candidate file is agent/shared/candidate.json, or the one in JOBAGENT_PROFILE.
The applications tracker is agent/shared/applications.json, or the one in JOBAGENT_TRACKER.
Analyzing posts and reading a profile PDF need Claude API credentials
(`ant auth login` or ANTHROPIC_API_KEY); every other profile command works offline.
"""
import argparse
import datetime
import json
import os
import sys


# ---------- analyze ----------

def cmd_analyze(args):
    from . import analyze
    from .candidate import PROFILE

    if args.post == "-":
        text = sys.stdin.read()
    else:
        with open(args.post, encoding="utf-8") as f:
            text = f.read()
    r = analyze(text, effort=args.effort)
    a = r.analysis

    if args.json:
        print(json.dumps({"analysis": a.model_dump(), "issues": r.issues, "model": r.model,
                          "usage": {"input_tokens": r.input_tokens, "output_tokens": r.output_tokens}}, indent=2))
    else:
        print("%s at %s: fit %s" % (a.role, a.company, a.fit.upper()))
        print("  %s" % a.reason)
        for f in a.hard_filters_failed:
            print("  FAILS  %s" % f)
        for m in a.matches:
            print("  MATCH  %s  [%s]" % (m.requirement, m.source))
        for g in a.gaps:
            print("  GAP    %s%s: %s" % (g.requirement, " (must-have)" if g.mandatory else "", g.note))
        print("Checks: %s" % ("all rules held" if r.ok else "%d issue(s)" % len(r.issues)))
        for i in r.issues:
            print("  ! " + i)
        print("Tokens: %d in, %d out (%s)" % (r.input_tokens, r.output_tokens, r.model))

    if args.track:
        from . import tracker as T
        t = T.load(args.tracker)
        app = T.add(t, a.company, a.role, _today(), note="fit %s: %s" % (a.fit, a.reason))
        if a.fit == "no":
            T.set_status(app, "discarded", _today(), note="failed a hard filter")
        T.save(t, args.tracker)
        print("tracked as '%s' (%s)" % (app.id, app.status))

    if args.pdf:
        if a.draft is None:
            print("No PDFs: the post failed a hard filter.")
        elif not r.ok:
            print("No PDFs: fix the issues above first (or review the JSON with --json).")
            return 1
        else:
            from .candidate import import_cv_generator
            from .offer import to_offer
            build = import_cv_generator()
            for path in build(PROFILE, to_offer(a), args.pdf):
                print("wrote", path)
    return 0 if r.ok else 1


# ---------- profile ----------

def _show(c):
    p = c.profile
    print("%s · %s" % (p.name, p.location or "no location"))
    print("Contact: %s" % (" · ".join(x for x in (p.email, p.phone, p.linkedin) if x) or "none"))
    print("Jobs:")
    for j in p.jobs:
        print("  [%s] %s (%s)" % (j.key, j.title, j.dates))
        if j.intro:
            print("      %s" % j.intro)
        for i, b in enumerate(j.bullets, 1):
            print("      %d. %s" % (i, b))
    for label, items in (("Education", p.education), ("Certifications", p.certifications)):
        print("%s: %s" % (label, "; ".join(items) or "none"))
    print("Languages: %s" % ("; ".join("%s (%s)" % l for l in p.languages) or "none"))
    print("Skills:")
    for k, v in c.skills.items():
        print("  %s: %s" % (k, v))
    print("Not in profile: %s" % (", ".join(c.not_in_profile) or "none"))
    print("Limited: %s" % ("; ".join("%s (%s)" % kv for kv in c.limited.items()) or "none"))
    cr = c.criteria
    print("Criteria: %s, hiring from %s; roles: %s" % (cr.work_model, cr.hire_from or "?", ", ".join(cr.target_roles) or "any"))


def _report(c):
    from .profile import warnings
    for w in warnings(c):
        print("  warning: " + w)


def cmd_profile(args):
    from . import profile as P

    path = args.file
    if args.cmd == "init":
        if os.path.exists(path) and not args.force:
            print("%s already exists. Use --force to replace it." % path)
            return 1
        c = P.new(args.name)
        P.save(c, path)
        print("created", path)
        _report(c)
        return 0

    if args.cmd == "import-linkedin":
        from . import linkedin
        if args.source.lower().endswith(".pdf"):
            imported, skills = linkedin.from_pdf(args.source)
        else:
            imported, skills = linkedin.from_export(args.source)
        current = P.load(path) if os.path.exists(path) else None
        c = P.merge_imported(current, imported, skills)
        print("Imported %d jobs, %d education entries, %d certifications, %d languages, %d skill categories." % (
            len(imported.jobs), len(imported.education), len(imported.certifications), len(imported.languages), len(skills)))
        if args.dry_run:
            _show(c)
            print("(dry run: nothing saved)")
        else:
            P.save(c, path)
            print("saved", path)
            print("Review the bullets: they are your LinkedIn text as written. Then add what LinkedIn can't know:")
            print("  python -m jobagent profile lack Go Terraform ...   and   profile limit React \"maintenance only\"")
        _report(c)
        return 0

    c = P.load(path)
    if args.cmd == "show":
        if args.json:
            print(json.dumps(c.model_dump(by_alias=True), indent=2, ensure_ascii=False))
        else:
            _show(c)
            _report(c)
        return 0
    if args.cmd == "validate":
        ws = P.warnings(c)
        print("valid" + (", %d warning(s)" % len(ws) if ws else ", no warnings"))
        _report(c)
        return 0

    if args.cmd == "set":
        P.set_field(c, args.field, args.value)
    elif args.cmd == "add-job":
        key = P.add_job(c, args.title, args.dates, key=args.key, intro=args.intro, last=args.last)
        print("added job '%s'" % key)
    elif args.cmd == "edit-job":
        P.update_job(c, args.key, title=args.title, dates=args.dates, intro=args.intro, new_key=args.new_key)
    elif args.cmd == "remove-job":
        P.remove_job(c, args.key)
    elif args.cmd == "add-bullet":
        P.add_bullet(c, args.key, args.text)
    elif args.cmd == "remove-bullet":
        P.remove_bullet(c, args.key, args.number)
    elif args.cmd == "skill":
        P.set_skill(c, args.category, args.value)
    elif args.cmd == "lack":
        for t in args.tech:
            P.lack(c, t)
    elif args.cmd == "unlack":
        for t in args.tech:
            P.unlack(c, t)
    elif args.cmd == "limit":
        P.limit(c, args.tech, args.note)
    c = P.CandidateFile.model_validate(c.model_dump(by_alias=True))  # re-validate after the edit
    P.save(c, path)
    print("saved", path)
    _report(c)
    return 0


# ---------- track ----------

def _today():
    return datetime.date.today()


def _day(text):
    try:
        return datetime.date.fromisoformat(text)
    except ValueError:
        raise ValueError("dates are YYYY-MM-DD, got '%s'" % text)


def _line(a, today):
    from . import tracker as T
    nxt = a.next_action or "nothing"
    if a.next_action_on:
        nxt += " (%s)" % a.next_action_on
    flag = "  << follow-up due" if T.follow_up_due(a, today) else ""
    return "  [%s] %s at %s · %s · next: %s%s" % (a.id, a.role, a.company, a.status, nxt, flag)


def _sender(name):
    if name is not None:
        return name
    from . import profile as P
    try:
        return P.load(P.DEFAULT_PATH).profile.name
    except (OSError, ValueError):
        return ""


def _print_draft(d):
    print("To: %s" % (d["to"] or "(add the recruiter's email or name)"))
    print("Subject: %s" % d["subject"])
    print()
    print(d["body"])


def cmd_track(args):
    from . import tracker as T

    path = args.file
    t = T.load(path)
    today = _day(args.today) if getattr(args, "today", None) else _today()
    day = _day(args.date) if getattr(args, "date", None) else today

    if args.cmd == "list":
        apps = T.agenda(t, include_closed=args.all)
        if not apps:
            print("No applications yet. Add one with: track add COMPANY ROLE")
            return 0
        for a in apps:
            print(_line(a, today))
        n = len(T.due(t, today))
        if n:
            print("%d follow-up(s) due: run 'track follow-up' to draft them." % n)
        return 0
    if args.cmd == "show":
        a = T.get(t, args.id)
        if args.json:
            print(json.dumps(a.model_dump(mode="json"), indent=2, ensure_ascii=False))
            return 0
        print(_line(a, today).strip())
        for k in ("url", "contact"):
            if getattr(a, k):
                print("  %s: %s" % (k, getattr(a, k)))
        print("  follow-ups sent: %d of %d" % (a.follow_ups, T.MAX_FOLLOW_UPS))
        on = T.follow_up_on(a)
        if on:
            print("  follow-up due on: %s" % on)
        for e in a.history:
            print("  %s  %s" % (e.date, e.text))
        return 0
    if args.cmd == "follow-up":
        if args.id:
            a = T.get(t, args.id)
            if not T.follow_up_due(a, today) and not args.force:
                on = T.follow_up_on(a)
                print("No follow-up due for '%s'%s. Use --force to draft one anyway." % (
                    a.id, " until %s" % on if on else ""))
                return 1
            apps = [a]
        else:
            apps = T.due(t, today)
            if not apps:
                print("No follow-ups due.")
                return 0
        sender = _sender(args.name)
        for i, a in enumerate(apps):
            if i:
                print("-" * 60)
            print("[%s] follow-up %d of %d, last contact %s" % (a.id, a.follow_ups + 1, T.MAX_FOLLOW_UPS, a.last_contact))
            _print_draft(T.draft_follow_up(a, sender, args.lang))
        print("Drafts only: nothing was sent. After you send one, run: track sent ID")
        return 0

    if args.cmd == "add":
        a = T.add(t, args.company, args.role, day, status=args.status, url=args.url, contact=args.contact,
                  app_id=args.id, note=args.note)
        print("added '%s'" % a.id)
    else:
        a = T.get(t, args.id)
        if args.cmd == "status":
            T.set_status(a, args.status, day, note=args.note)
        elif args.cmd == "reply":
            T.reply(a, day, note=args.note)
        elif args.cmd == "wrote":
            T.wrote(a, day, note=args.note)
        elif args.cmd == "sent":
            T.follow_up_sent(a, day)
        elif args.cmd == "note":
            T.add_note(a, day, args.text)
        elif args.cmd == "remove":
            T.remove(t, a.id)
            T.save(t, path)
            print("removed '%s'" % a.id)
            return 0
        if getattr(args, "next", None) is not None:
            T.set_next(a, args.next, _day(args.on) if args.on else None)
        elif getattr(args, "on", None):
            raise ValueError("--on needs --next")
    t = T.Tracker.model_validate(t.model_dump())  # re-validate after the edit
    T.save(t, path)
    print(_line(a, today))
    return 0


# ---------- parser ----------

def parser():
    from .profile import DEFAULT_PATH
    from .tracker import DEFAULT_PATH as TRACKER_PATH, STATUSES

    ap = argparse.ArgumentParser(prog="python -m jobagent", description="Job application agent.")
    sub = ap.add_subparsers(dest="command", required=True)

    a = sub.add_parser("analyze", help="analyze a job post and draft an application")
    a.add_argument("post", help="job post text file, or - for stdin")
    a.add_argument("--pdf", metavar="DIR", help="also print the CV and cover letter to PDF in DIR")
    a.add_argument("--json", action="store_true", help="print the full analysis as JSON")
    a.add_argument("--effort", default="high", choices=["low", "medium", "high", "xhigh"])
    a.add_argument("--track", action="store_true", help="also add the post to the applications tracker")
    a.add_argument("--tracker", default=TRACKER_PATH, help="tracker file (default: %(default)s)")

    p = sub.add_parser("profile", help="create, import, show and edit the candidate profile")
    p.add_argument("--file", default=DEFAULT_PATH, help="candidate file (default: %(default)s)")
    ps = p.add_subparsers(dest="cmd", required=True)
    x = ps.add_parser("show", help="print the profile")
    x.add_argument("--json", action="store_true")
    ps.add_parser("validate", help="check the file and list warnings")
    x = ps.add_parser("init", help="start an empty profile")
    x.add_argument("name")
    x.add_argument("--force", action="store_true", help="replace an existing file")
    x = ps.add_parser("import-linkedin", help="import from the LinkedIn data export (ZIP or folder) or a profile PDF")
    x.add_argument("source")
    x.add_argument("--dry-run", action="store_true", help="show the result without saving")
    x = ps.add_parser("set", help="set name, location, email, phone, linkedin, work_model, hire_from, salary_rule or target_roles")
    x.add_argument("field")
    x.add_argument("value")
    x = ps.add_parser("add-job", help="add a job (at the top unless --last)")
    x.add_argument("title", help="'Role — Company'")
    x.add_argument("dates", help="e.g. '2021 – Present'")
    x.add_argument("--key")
    x.add_argument("--intro")
    x.add_argument("--last", action="store_true")
    x = ps.add_parser("edit-job", help="change a job's title, dates, intro or key")
    x.add_argument("key")
    x.add_argument("--title")
    x.add_argument("--dates")
    x.add_argument("--intro")
    x.add_argument("--new-key")
    x = ps.add_parser("remove-job")
    x.add_argument("key")
    x = ps.add_parser("add-bullet")
    x.add_argument("key")
    x.add_argument("text")
    x = ps.add_parser("remove-bullet", help="remove bullet NUMBER (as shown by 'show')")
    x.add_argument("key")
    x.add_argument("number", type=int)
    x = ps.add_parser("skill", help="set a skill category; an empty value removes it")
    x.add_argument("category")
    x.add_argument("value")
    x = ps.add_parser("lack", help="add technologies you don't have (never claimed, always a gap)")
    x.add_argument("tech", nargs="+")
    x = ps.add_parser("unlack")
    x.add_argument("tech", nargs="+")
    x = ps.add_parser("limit", help="mark a technology as limited; an empty note removes it")
    x.add_argument("tech")
    x.add_argument("note")

    tr = sub.add_parser("track", help="follow each application by status, next action and follow-ups")
    tr.add_argument("--file", default=TRACKER_PATH, help="tracker file (default: %(default)s)")
    ts = tr.add_subparsers(dest="cmd", required=True)

    def changes(x, date_help="when it happened (default: today)"):
        x.add_argument("--date", metavar="YYYY-MM-DD", help=date_help)
        x.add_argument("--note", default="")
        x.add_argument("--next", metavar="TEXT", help="replace the default next action")
        x.add_argument("--on", metavar="YYYY-MM-DD", help="date of the next action (with --next)")

    x = ts.add_parser("list", help="open applications, soonest next action first")
    x.add_argument("--all", action="store_true", help="include rejected and discarded")
    x.add_argument("--today", metavar="YYYY-MM-DD")
    x = ts.add_parser("show", help="one application with its history")
    x.add_argument("id")
    x.add_argument("--json", action="store_true")
    x.add_argument("--today", metavar="YYYY-MM-DD")
    x = ts.add_parser("add", help="add an application (status found unless --status applied)")
    x.add_argument("company")
    x.add_argument("role")
    x.add_argument("--status", default="found", choices=["found", "applied"])
    x.add_argument("--id", help="custom id (default: from company and role)")
    x.add_argument("--url", default="")
    x.add_argument("--contact", default="", help="recruiter's name or email")
    changes(x)
    x = ts.add_parser("status", help="move to %s" % ", ".join(STATUSES))
    x.add_argument("id")
    x.add_argument("status", choices=STATUSES)
    changes(x, "when it happened; for interview, the interview date (default: today)")
    x = ts.add_parser("reply", help="they answered: the next message is yours")
    x.add_argument("id")
    changes(x)
    x = ts.add_parser("wrote", help="you wrote to them (not a follow-up): now you wait")
    x.add_argument("id")
    changes(x)
    x = ts.add_parser("follow-up", help="draft the follow-ups that are due (drafts only, never sends)")
    x.add_argument("id", nargs="?")
    x.add_argument("--lang", default="en", choices=["en", "es"])
    x.add_argument("--name", help="your name for the signature (default: from the profile)")
    x.add_argument("--force", action="store_true", help="draft one for ID even if it isn't due")
    x.add_argument("--today", metavar="YYYY-MM-DD")
    x = ts.add_parser("sent", help="record that you sent the follow-up for ID")
    x.add_argument("id")
    x.add_argument("--date", metavar="YYYY-MM-DD")
    x = ts.add_parser("note", help="add a note to the history")
    x.add_argument("id")
    x.add_argument("text")
    x.add_argument("--date", metavar="YYYY-MM-DD")
    x = ts.add_parser("remove")
    x.add_argument("id")
    return ap


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] not in ("analyze", "profile", "track", "-h", "--help"):
        argv.insert(0, "analyze")  # shortcut: python -m jobagent POST.txt
    args = parser().parse_args(argv)
    try:
        return {"analyze": cmd_analyze, "profile": cmd_profile, "track": cmd_track}[args.command](args)
    except (KeyError, IndexError, ValueError) as e:
        print("error: %s" % (e.args[0] if e.args else e), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
