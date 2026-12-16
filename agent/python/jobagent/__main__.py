"""Usage:
    python -m jobagent POST.txt [--pdf OUT_DIR] [--json] [--effort low|medium|high]

Reads a job post from a file (or '-' for stdin), prints the fit analysis and the result of
the guardrail checks, and optionally prints the CV and cover letter to PDF with
cv-generator. Needs Claude API credentials: `ant auth login` or ANTHROPIC_API_KEY.
"""
import argparse
import json
import sys

from . import analyze
from .candidate import PROFILE


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python -m jobagent", description="Analyze a job post and draft an application.")
    ap.add_argument("post", help="job post text file, or - for stdin")
    ap.add_argument("--pdf", metavar="DIR", help="also print the CV and cover letter to PDF in DIR")
    ap.add_argument("--json", action="store_true", help="print the full analysis as JSON")
    ap.add_argument("--effort", default="high", choices=["low", "medium", "high", "xhigh"])
    args = ap.parse_args(argv)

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


if __name__ == "__main__":
    sys.exit(main())
