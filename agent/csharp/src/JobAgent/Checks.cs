using System.Text.RegularExpressions;

namespace JobAgent;

/// <summary>
/// Deterministic guardrails run on every answer, after the model and before a human. The model
/// is told the rules in the prompt; these checks verify them in code, so a broken rule shows up
/// as an issue instead of slipping into a CV. Port of agent/python/jobagent/checks.py: same
/// rules, same messages, same order.
/// </summary>
public static class Checks
{
    private static readonly Regex Num = new(@"\d[\d,.]*\+?");

    /// <summary>Case-sensitive whole-word match, so "Go" matches the language but not "go" or "Google".</summary>
    public static Regex TermPattern(string term) => new(@"(?<![\w.#])" + Regex.Escape(term) + @"(?![\w#+])");

    internal static HashSet<string> Numbers(string text) =>
        Num.Matches(text).Select(m => m.Value.TrimEnd('.', ',', '+')).ToHashSet();

    private static IEnumerable<string> ClaimsForbidden(string text, CandidateFile c) =>
        c.NotInProfile.Where(t => TermPattern(t).IsMatch(text));

    /// <summary>Numbers in <paramref name="a"/> that are not in <paramref name="b"/>, sorted like Python's sorted().</summary>
    private static List<string> Minus(HashSet<string> a, HashSet<string> b) =>
        a.Except(b).Order(StringComparer.Ordinal).ToList();

    /// <summary>Returns the list of issues; an empty list means every rule held.</summary>
    public static List<string> Check(FitAnalysis a, CandidateFile c)
    {
        var issues = new List<string>();
        var keys = Prompt.RoleKeys(c).ToHashSet();
        bool noFit = a.Fit == Fit.No;

        if (noFit && a.HardFiltersFailed.Count == 0) issues.Add("fit is 'no' but no hard filter is listed");
        if (a.HardFiltersFailed.Count > 0 && !noFit) issues.Add($"a hard filter failed but fit is '{a.Fit.Value()}'");
        if (noFit && a.Draft is not null) issues.Add("drafted an application for a post that failed a hard filter");
        if (!noFit && a.Draft is null) issues.Add("no draft for a post that passed the filters");

        foreach (var m in a.Matches)
            if (!keys.Contains(m.Source) && m.Source != "skills")
                issues.Add($"match '{m.Requirement}' cites unknown source '{m.Source}'");

        if (a.Draft is not { } d) return issues;

        var allNumbers = Numbers(Prompt.ProfileText(c));
        foreach (var rb in d.Bullets)
        {
            if (!keys.Contains(rb.Role))
            {
                issues.Add($"bullets for unknown role '{rb.Role}'");
                continue;
            }
            var own = Numbers(Prompt.RoleText(c, rb.Role));
            foreach (string b in rb.Bullets)
            {
                var extra = Minus(Numbers(b), own);
                if (extra.Count > 0)
                    issues.Add($"bullet under '{rb.Role}' has numbers not in that role: {string.Join(", ", extra)}");
            }
        }

        var cv = new List<string> { d.Headline };
        cv.AddRange(d.Summary);
        cv.AddRange(d.Competencies.Concat(d.Skills).Select(i => $"{i.Name} {i.Detail}"));
        cv.AddRange(d.Bullets.SelectMany(rb => rb.Bullets));
        foreach (string t in ClaimsForbidden(string.Join(" ", cv), c))
            issues.Add($"CV claims '{t}', which is not in the profile");

        var summaryExtra = Minus(Numbers(string.Join(" ", new[] { d.Headline }.Concat(d.Summary))), allNumbers);
        if (summaryExtra.Count > 0)
            issues.Add("summary has numbers not in the profile: " + string.Join(", ", summaryExtra));

        var l = d.Letter;
        if (a.Gaps.Count > 0 && !(0 <= l.GapsParagraph && l.GapsParagraph < l.Paragraphs.Count))
            issues.Add("there are gaps but the cover letter has no paragraph naming them");
        for (int i = 0; i < l.Paragraphs.Count; i++)
        {
            if (i == l.GapsParagraph) continue;
            foreach (string t in ClaimsForbidden(l.Paragraphs[i], c))
                issues.Add($"cover letter paragraph {i + 1} mentions '{t}' outside the gaps paragraph");
        }
        return issues;
    }
}
