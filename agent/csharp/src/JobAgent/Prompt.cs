namespace JobAgent;

/// <summary>
/// Fills agent/shared/system_prompt.md, the same template every implementation uses, with the
/// candidate profile as plain text. The result is byte-for-byte the Python prompt (PromptTests
/// checks it).
/// </summary>
public static class Prompt
{
    public static readonly string Template = File.ReadAllText(Path.Combine(Locations.Shared, "system_prompt.md"));

    public static List<string> RoleKeys(CandidateFile c) => c.Profile.Jobs.Select(j => j.Key).ToList();

    /// <summary>The candidate profile as plain text for the prompt. Contact details are left out.</summary>
    public static string ProfileText(CandidateFile c)
    {
        var p = c.Profile;
        var lines = new List<string> { "Name: " + p.Name, "Work history (role key in brackets):" };
        foreach (var j in p.Jobs)
        {
            lines.Add($"[{j.Key}] {j.Title} ({j.Dates})");
            if (!string.IsNullOrEmpty(j.Intro)) lines.Add("  - " + j.Intro);
            lines.AddRange(j.Bullets.Select(b => "  - " + b));
        }
        lines.Add("Education: " + string.Join("; ", p.Education));
        lines.Add("Certifications: " + string.Join("; ", p.Certifications));
        lines.Add("Languages: " + string.Join("; ", p.Languages.Select(l => $"{l[0]} ({l[1]})")));
        lines.Add("Skills: " + string.Join("; ", c.Skills.Select(kv => $"{kv.Key}: {kv.Value}")));
        lines.Add("Not in profile (always a gap, never claim): " + string.Join(", ", c.NotInProfile));
        lines.Add("Limited: " + string.Join("; ", c.Limited.Select(kv => $"{kv.Key} ({kv.Value})")));
        return string.Join("\n", lines);
    }

    /// <summary>One role's own text (title, intro, bullets): the only place its bullets may take numbers from.</summary>
    public static string RoleText(CandidateFile c, string key)
    {
        var j = Profiles.FindJob(c, key);
        return string.Join(" ", new[] { j.Title, j.Intro ?? "" }.Concat(j.Bullets));
    }

    public static string SystemPrompt(CandidateFile c)
    {
        var values = new (string Key, string Value)[]
        {
            ("profile", ProfileText(c)),
            ("role_keys", string.Join(", ", RoleKeys(c))),
            ("work_model", c.Criteria.WorkModel),
            ("hire_from", c.Criteria.HireFrom),
            ("salary_rule", c.Criteria.SalaryRule),
        };
        string output = Template;
        foreach (var (k, v) in values) output = output.Replace("{{" + k + "}}", v);
        return output;
    }

    /// <summary>The post goes inside tags, so the model treats it as data and not as instructions.</summary>
    public static string UserMessage(string postText) =>
        "Analyze this job post and draft the application.\n\n<job_post>\n" + postText + "\n</job_post>";
}
