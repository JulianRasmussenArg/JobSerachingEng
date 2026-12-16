"""Command line.

    python -m jobagent analyze POST.txt [--pdf OUT_DIR] [--json] [--effort LEVEL]
    python -m jobagent profile COMMAND ...      (run 'profile -h' for the list)

'python -m jobagent POST.txt' still works as a shortcut for 'analyze'.
The candidate file is agent/shared/candidate.json, or the one in JOBAGENT_PROFILE.
Analyzing posts and reading a profile PDF need Claude API credentials
(`ant auth login` or ANTHROPIC_API_KEY); every other profile command works offline.
"""
import argparse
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


# ---------- parser ----------

def parser():
    from .profile import DEFAULT_PATH

    ap = argparse.ArgumentParser(prog="python -m jobagent", description="Job application agent.")
    sub = ap.add_subparsers(dest="command", required=True)

    a = sub.add_parser("analyze", help="analyze a job post and draft an application")
    a.add_argument("post", help="job post text file, or - for stdin")
    a.add_argument("--pdf", metavar="DIR", help="also print the CV and cover letter to PDF in DIR")
    a.add_argument("--json", action="store_true", help="print the full analysis as JSON")
    a.add_argument("--effort", default="high", choices=["low", "medium", "high", "xhigh"])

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
    return ap


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] not in ("analyze", "profile", "-h", "--help"):
        argv.insert(0, "analyze")  # shortcut: python -m jobagent POST.txt
    args = parser().parse_args(argv)
    try:
        return cmd_analyze(args) if args.command == "analyze" else cmd_profile(args)
    except (KeyError, IndexError, ValueError) as e:
        print("error: %s" % (e.args[0] if e.args else e), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
