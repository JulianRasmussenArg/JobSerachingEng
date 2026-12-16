package dev.jobagent;

import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Schema.Draft;
import dev.jobagent.Schema.Fit;
import dev.jobagent.Schema.FitAnalysis;
import dev.jobagent.Schema.Item;
import dev.jobagent.Schema.Letter;
import dev.jobagent.Schema.Match;
import dev.jobagent.Schema.RoleBullets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic guardrails run on every answer, after the model and before a human.
 *
 * The model is told the rules in the prompt; these checks verify them in code, so a broken
 * rule shows up as an issue instead of slipping into a CV. Port of
 * agent/python/jobagent/checks.py: same rules, same messages.
 */
public final class Checks {
    private Checks() {}

    private static final Pattern NUM = Pattern.compile("\\d[\\d,.]*\\+?", Pattern.UNICODE_CHARACTER_CLASS);

    /** Case-sensitive whole-word match, so "Go" matches the language but not "go" or "Google". */
    public static Pattern termPattern(String term) {
        return Pattern.compile("(?<![\\w.#])" + Pattern.quote(term) + "(?![\\w#+])", Pattern.UNICODE_CHARACTER_CLASS);
    }

    static Set<String> numbers(String text) {
        Set<String> out = new HashSet<>();
        Matcher m = NUM.matcher(text);
        while (m.find()) out.add(m.group().replaceAll("[.,+]+$", ""));
        return out;
    }

    private static List<String> claimsForbidden(String text, CandidateFile c) {
        List<String> out = new ArrayList<>();
        for (String t : c.notInProfile) if (termPattern(t).matcher(text).find()) out.add(t);
        return out;
    }

    /** Numbers in {@code a} that are not in {@code b}, sorted. */
    private static TreeSet<String> minus(Set<String> a, Set<String> b) {
        TreeSet<String> out = new TreeSet<>(a);
        out.removeAll(b);
        return out;
    }

    /** Returns the list of issues; an empty list means every rule held. */
    public static List<String> check(FitAnalysis a, CandidateFile c) {
        List<String> issues = new ArrayList<>();
        Set<String> keys = new HashSet<>(Prompt.roleKeys(c));
        boolean noFit = a.fit() == Fit.no;

        if (noFit && a.hardFiltersFailed().isEmpty()) issues.add("fit is 'no' but no hard filter is listed");
        if (!a.hardFiltersFailed().isEmpty() && !noFit) issues.add("a hard filter failed but fit is '" + a.fit() + "'");
        if (noFit && a.draft().isPresent()) issues.add("drafted an application for a post that failed a hard filter");
        if (!noFit && a.draft().isEmpty()) issues.add("no draft for a post that passed the filters");

        for (Match m : a.matches())
            if (!keys.contains(m.source()) && !m.source().equals("skills"))
                issues.add("match '" + m.requirement() + "' cites unknown source '" + m.source() + "'");

        if (a.draft().isEmpty()) return issues;
        Draft d = a.draft().get();

        Set<String> allNumbers = numbers(Prompt.profileText(c));
        for (RoleBullets rb : d.bullets()) {
            if (!keys.contains(rb.role())) {
                issues.add("bullets for unknown role '" + rb.role() + "'");
                continue;
            }
            Set<String> own = numbers(Prompt.roleText(c, rb.role()));
            for (String b : rb.bullets()) {
                TreeSet<String> extra = minus(numbers(b), own);
                if (!extra.isEmpty())
                    issues.add("bullet under '" + rb.role() + "' has numbers not in that role: " + String.join(", ", extra));
            }
        }

        List<String> cv = new ArrayList<>();
        cv.add(d.headline());
        cv.addAll(d.summary());
        for (Item i : d.competencies()) cv.add(i.name() + " " + i.detail());
        for (Item i : d.skills()) cv.add(i.name() + " " + i.detail());
        for (RoleBullets rb : d.bullets()) cv.addAll(rb.bullets());
        for (String t : claimsForbidden(String.join(" ", cv), c))
            issues.add("CV claims '" + t + "', which is not in the profile");

        List<String> top = new ArrayList<>();
        top.add(d.headline());
        top.addAll(d.summary());
        TreeSet<String> extra = minus(numbers(String.join(" ", top)), allNumbers);
        if (!extra.isEmpty()) issues.add("summary has numbers not in the profile: " + String.join(", ", extra));

        Letter l = d.letter();
        long gp = l.gapsParagraph();
        if (!a.gaps().isEmpty() && !(0 <= gp && gp < l.paragraphs().size()))
            issues.add("there are gaps but the cover letter has no paragraph naming them");
        for (int i = 0; i < l.paragraphs().size(); i++) {
            if (i == gp) continue;
            for (String t : claimsForbidden(l.paragraphs().get(i), c))
                issues.add("cover letter paragraph " + (i + 1) + " mentions '" + t + "' outside the gaps paragraph");
        }
        return issues;
    }
}
