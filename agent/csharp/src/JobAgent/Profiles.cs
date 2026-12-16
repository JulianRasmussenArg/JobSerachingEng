using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace JobAgent;

/// <summary>
/// Create, validate and edit the candidate file. Same format and rules as
/// agent/python/jobagent/profile.py. Every function except Load/Save is data in, data out,
/// so a web API can reuse them.
/// </summary>
public static partial class Profiles
{
    [GeneratedRegex("^[a-z0-9][a-z0-9-]{0,30}$")]
    public static partial Regex KeyPattern();

    public static readonly IReadOnlyList<string> ProfileFields = ["name", "location", "email", "phone", "linkedin"];
    public static readonly IReadOnlyList<string> CriteriaFields = ["work_model", "hire_from", "salary_rule"];

    private const string BadKey = "job key must be lowercase letters, digits or '-', up to 31 chars";

    // ---------- load / save ----------

    /// <summary>Parses and validates a candidate file. Unknown fields are ignored, as in the Python version.</summary>
    public static CandidateFile Parse(string json)
    {
        CandidateFile? c;
        try
        {
            c = JsonSerializer.Deserialize<CandidateFile>(json);
        }
        catch (JsonException e)
        {
            throw new ProfileException("not a valid candidate file: " + e.Message, e);
        }
        if (c is null) throw new ProfileException("not a valid candidate file: empty");
        return Validate(c);
    }

    public static CandidateFile Load(string? path = null) => Parse(File.ReadAllText(path ?? Locations.DefaultProfile));

    /// <summary>The file as Python writes it: 2-space JSON, no null fields, trailing newline.</summary>
    public static string ToJson(CandidateFile c)
    {
        Validate(c); // never write an invalid file
        var data = ToTree(c);
        if (string.IsNullOrEmpty(c.Comment)) data.Remove("_comment");
        return PyJson.Write(data) + "\n";
    }

    /// <summary>The file as a JSON tree (for 'profile show --json').</summary>
    public static JsonObject ToTree(CandidateFile c) => JsonSerializer.SerializeToNode(c)!.AsObject();

    /// <summary>Validates, then writes atomically (a temporary file renamed over the old one).</summary>
    public static void Save(CandidateFile c, string? path = null)
    {
        path ??= Locations.DefaultProfile;
        string text = ToJson(c);
        string tmp = path + ".tmp";
        File.WriteAllText(tmp, text); // UTF-8 without BOM
        File.Move(tmp, path, overwrite: true);
    }

    public static CandidateFile New(string name) => Validate(new CandidateFile(new Profile(name)));

    /// <summary>Checks the rules a file must hold. Returns the same object, or throws ProfileException.</summary>
    public static CandidateFile Validate(CandidateFile c)
    {
        var errors = new List<string>();
        var p = c.Profile;
        if (p is null)
        {
            errors.Add("profile: field required");
        }
        else
        {
            if (p.Name is null) errors.Add("profile.name: field required");
            p.Location ??= "";
            p.Email ??= "";
            p.Phone ??= "";
            p.Linkedin ??= "";
            p.Jobs ??= [];
            p.Education ??= [];
            p.Certifications ??= [];
            p.Languages ??= [];
            for (int i = 0; i < p.Jobs.Count; i++)
            {
                var j = p.Jobs[i];
                string where = $"profile.jobs.{i}";
                if (j.Key is null) errors.Add(where + ".key: field required");
                else if (!KeyPattern().IsMatch(j.Key)) errors.Add(where + ".key: " + BadKey);
                if (j.Title is null) errors.Add(where + ".title: field required");
                if (j.Dates is null) errors.Add(where + ".dates: field required");
                j.Bullets ??= [];
            }
            var dup = p.Jobs.Where(j => j.Key is not null).GroupBy(j => j.Key).Where(g => g.Count() > 1)
                .Select(g => g.Key).Order(StringComparer.Ordinal).ToList();
            if (dup.Count > 0) errors.Add("profile: duplicate job keys: " + string.Join(", ", dup));
            for (int i = 0; i < p.Languages.Count; i++)
            {
                var l = p.Languages[i];
                if (l is null || l.Count != 2 || l.Any(x => x is null))
                    errors.Add($"profile.languages.{i}: expected [language, level]");
            }
        }
        c.Skills ??= new();
        c.NotInProfile ??= [];
        c.Limited ??= new();
        c.Criteria ??= new Criteria();
        if (errors.Count > 0) throw new ProfileException(string.Join("; ", errors));
        return c;
    }

    /// <summary>Things that are valid but will make the agent worse. Shown after every change.</summary>
    public static List<string> Warnings(CandidateFile c)
    {
        var w = new List<string>();
        if (c.Profile.Jobs.Count == 0) w.Add("no jobs yet: the agent has no experience to cite");
        foreach (var j in c.Profile.Jobs)
            if (j.Bullets.Count == 0 && string.IsNullOrEmpty(j.Intro))
                w.Add($"job '{j.Key}' has no intro or bullets: the agent can't cite anything from it");
        if (c.Skills.Count == 0) w.Add("no skills: add them with 'profile skill CATEGORY \"A, B, C\"'");
        if (c.NotInProfile.Count == 0)
            w.Add("not_in_profile is empty: list the technologies you lack so the agent never claims them");
        if (string.IsNullOrEmpty(c.Criteria.HireFrom)) w.Add("criteria.hire_from is empty: the remote filter needs your country");
        foreach (string t in c.NotInProfile)
        {
            var rx = Checks.TermPattern(t);
            if (c.Skills.Values.Any(v => rx.IsMatch(v))) w.Add($"'{t}' is both in skills and in not_in_profile");
        }
        return w;
    }

    // ---------- edits ----------

    /// <summary>A job key from free text: lowercase, dashes, up to 24 chars, made unique against <paramref name="taken"/>.</summary>
    public static string Slug(string text, ICollection<string>? taken = null)
    {
        string b = Regex.Replace(text.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        if (b.Length > 24) b = b[..24];
        b = b.Trim('-');
        if (b.Length == 0) b = "job";
        string key = b;
        for (int n = 2; taken is not null && taken.Contains(key); n++) key = $"{b}-{n}";
        return key;
    }

    internal static Job FindJob(CandidateFile c, string key)
    {
        var j = c.Profile.Jobs.FirstOrDefault(x => x.Key == key);
        if (j is not null) return j;
        string have = string.Join(", ", c.Profile.Jobs.Select(x => x.Key));
        throw new ProfileException($"no job with key '{key}' (have: {(have.Length == 0 ? "none" : have)})");
    }

    private static HashSet<string> Keys(CandidateFile c) => c.Profile.Jobs.Select(j => j.Key).ToHashSet();

    private static string GetProfileField(Profile p, string f) => f switch
    {
        "name" => p.Name,
        "location" => p.Location,
        "email" => p.Email,
        "phone" => p.Phone,
        "linkedin" => p.Linkedin,
        _ => throw new ArgumentException(f),
    };

    private static void SetProfileField(Profile p, string f, string v)
    {
        switch (f)
        {
            case "name": p.Name = v; break;
            case "location": p.Location = v; break;
            case "email": p.Email = v; break;
            case "phone": p.Phone = v; break;
            case "linkedin": p.Linkedin = v; break;
            default: throw new ArgumentException(f);
        }
    }

    /// <summary>Sets a profile field, a criteria field, or target_roles (comma-separated).</summary>
    public static CandidateFile SetField(CandidateFile c, string field, string value)
    {
        if (ProfileFields.Contains(field)) SetProfileField(c.Profile, field, value);
        else if (field == "work_model") c.Criteria.WorkModel = value;
        else if (field == "hire_from") c.Criteria.HireFrom = value;
        else if (field == "salary_rule") c.Criteria.SalaryRule = value;
        else if (field == "target_roles")
            c.Criteria.TargetRoles = value.Split(',').Select(r => r.Trim()).Where(r => r.Length > 0).ToList();
        else
            throw new ProfileException($"unknown field '{field}' (use one of: {string.Join(", ", ProfileFields.Concat(CriteriaFields))}, target_roles)");
        return c;
    }

    /// <summary>Adds a job at the top (or at the end with <paramref name="last"/>). Returns its key.</summary>
    public static string AddJob(CandidateFile c, string title, string dates, string? key = null, string? intro = null, bool last = false)
    {
        string k = key ?? Slug(title, Keys(c));
        if (!KeyPattern().IsMatch(k)) throw new ProfileException(BadKey);
        if (Keys(c).Contains(k)) throw new ProfileException($"job key '{k}' already exists");
        c.Profile.Jobs.Insert(last ? c.Profile.Jobs.Count : 0, new Job(k, title, dates, intro));
        return k;
    }

    /// <summary>Changes the given (non-null) fields of one job. newKey renames it; it must stay unique.</summary>
    public static CandidateFile UpdateJob(CandidateFile c, string jobKey, string? title = null, string? dates = null,
        string? intro = null, string? newKey = null)
    {
        var j = FindJob(c, jobKey);
        if (newKey is not null && newKey != jobKey)
        {
            if (!KeyPattern().IsMatch(newKey)) throw new ProfileException(BadKey);
            if (Keys(c).Contains(newKey)) throw new ProfileException($"job key '{newKey}' already exists");
            j.Key = newKey;
        }
        if (title is not null) j.Title = title;
        if (dates is not null) j.Dates = dates;
        if (intro is not null) j.Intro = intro.Length == 0 ? null : intro;
        return c;
    }

    public static CandidateFile RemoveJob(CandidateFile c, string key)
    {
        c.Profile.Jobs.Remove(FindJob(c, key));
        return c;
    }

    public static CandidateFile AddBullet(CandidateFile c, string key, string text)
    {
        FindJob(c, key).Bullets.Add(text);
        return c;
    }

    /// <summary>Removes bullet <paramref name="index"/>, counted from 1 as 'profile show' prints them.</summary>
    public static CandidateFile RemoveBullet(CandidateFile c, string key, int index)
    {
        var j = FindJob(c, key);
        if (index < 1 || index > j.Bullets.Count) throw new ProfileException($"job '{key}' has {j.Bullets.Count} bullets");
        j.Bullets.RemoveAt(index - 1);
        return c;
    }

    /// <summary>Sets a skill category; an empty value removes it.</summary>
    public static CandidateFile SetSkill(CandidateFile c, string category, string value)
    {
        if (value.Length == 0) c.Skills.Remove(category);
        else c.Skills[category] = value;
        return c;
    }

    /// <summary>Adds a technology the candidate lacks: never claimed, always a gap.</summary>
    public static CandidateFile Lack(CandidateFile c, string tech)
    {
        if (!c.NotInProfile.Contains(tech)) c.NotInProfile.Add(tech);
        return c;
    }

    public static CandidateFile Unlack(CandidateFile c, string tech)
    {
        c.NotInProfile.RemoveAll(t => t == tech);
        return c;
    }

    /// <summary>Marks a technology as limited; an empty note removes it.</summary>
    public static CandidateFile Limit(CandidateFile c, string tech, string note)
    {
        if (note.Length == 0) c.Limited.Remove(tech);
        else c.Limited[tech] = note;
        return c;
    }

    /// <summary>
    /// Replaces the CV part with an import and keeps what LinkedIn can't know. The work history,
    /// education, certifications and languages come from the import. Contact details fall back
    /// to the current file when the import has none. not_in_profile, limited and criteria are
    /// kept as they are. Imported skills are added to a separate category so nothing you wrote
    /// by hand is overwritten.
    /// </summary>
    public static CandidateFile MergeImported(CandidateFile? current, Profile imported, IDictionary<string, string> importedSkills)
    {
        if (current is null)
            return Validate(new CandidateFile(imported) { Skills = new OrderedDictionary<string, string>(importedSkills) });
        var p = imported.Copy();
        foreach (string f in new[] { "email", "phone", "linkedin", "location" })
            if (string.IsNullOrEmpty(GetProfileField(p, f))) SetProfileField(p, f, GetProfileField(current.Profile, f));
        var skills = new OrderedDictionary<string, string>(current.Skills);
        foreach (var (k, v) in importedSkills) skills.TryAdd(k, v);
        return Validate(new CandidateFile(p)
        {
            Comment = current.Comment,
            Skills = skills,
            NotInProfile = current.NotInProfile,
            Limited = current.Limited,
            Criteria = current.Criteria,
        });
    }
}
