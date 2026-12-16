package dev.jobagent;

import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Candidate.Job;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Fills agent/shared/system_prompt.md, the same template every implementation uses, with the
 * candidate profile as plain text. The result is byte-for-byte the Python prompt (PromptTest
 * checks it).
 */
public final class Prompt {
    private Prompt() {}

    public static final String TEMPLATE = read();

    private static String read() {
        try {
            return Files.readString(Locations.SHARED.resolve("system_prompt.md"), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static List<String> roleKeys(CandidateFile c) {
        return c.profile.jobs.stream().map(j -> j.key).toList();
    }

    /** The candidate profile as plain text for the prompt. Contact details are left out. */
    public static String profileText(CandidateFile c) {
        var p = c.profile;
        List<String> lines = new ArrayList<>();
        lines.add("Name: " + p.name);
        lines.add("Work history (role key in brackets):");
        for (Job j : p.jobs) {
            lines.add("[" + j.key + "] " + j.title + " (" + j.dates + ")");
            if (j.intro != null && !j.intro.isEmpty()) lines.add("  - " + j.intro);
            for (String b : j.bullets) lines.add("  - " + b);
        }
        lines.add("Education: " + String.join("; ", p.education));
        lines.add("Certifications: " + String.join("; ", p.certifications));
        lines.add("Languages: " + p.languages.stream().map(l -> l.get(0) + " (" + l.get(1) + ")").collect(Collectors.joining("; ")));
        lines.add("Skills: " + c.skills.entrySet().stream().map(e -> e.getKey() + ": " + e.getValue()).collect(Collectors.joining("; ")));
        lines.add("Not in profile (always a gap, never claim): " + String.join(", ", c.notInProfile));
        lines.add("Limited: " + c.limited.entrySet().stream().map(e -> e.getKey() + " (" + e.getValue() + ")").collect(Collectors.joining("; ")));
        return String.join("\n", lines);
    }

    /** One role's own text (title, intro, bullets): the only place its bullets may take numbers from. */
    public static String roleText(CandidateFile c, String key) {
        Job j = Profiles.job(c, key);
        List<String> parts = new ArrayList<>();
        parts.add(j.title);
        parts.add(j.intro == null ? "" : j.intro);
        parts.addAll(j.bullets);
        return String.join(" ", parts);
    }

    public static String systemPrompt(CandidateFile c) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put("profile", profileText(c));
        values.put("role_keys", String.join(", ", roleKeys(c)));
        values.put("work_model", c.criteria.workModel);
        values.put("hire_from", c.criteria.hireFrom);
        values.put("salary_rule", c.criteria.salaryRule);
        String out = TEMPLATE;
        for (var e : values.entrySet()) out = out.replace("{{" + e.getKey() + "}}", e.getValue());
        return out;
    }

    /** The post goes inside tags, so the model treats it as data and not as instructions. */
    public static String userMessage(String postText) {
        return "Analyze this job post and draft the application.\n\n<job_post>\n" + postText + "\n</job_post>";
    }
}
