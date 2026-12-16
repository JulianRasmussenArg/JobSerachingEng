using System.Text.Json.Serialization;

namespace JobAgent;

// The candidate file (agent/shared/candidate.json), described by agent/shared/candidate.schema.json.
// Mutable on purpose: Profiles edits it in place and validates it before every save.
//
// - profile: what goes on the CV (name, contact, jobs with bullets, education...).
// - skills: what the candidate can claim, by category.
// - not_in_profile / limited: what the candidate lacks or only knows a little. LinkedIn can't
//   tell you this; you fill it in yourself, and it is what keeps the drafts honest.
// - criteria: what the search is for (work model, country, target roles, salary rule).
// Properties are declared in file order, which is the order they are written in. Skills and
// limited are ordered dictionaries, so a removed and re-added entry goes last, as in Python.

public sealed class Job
{
    /// <summary>Short id the model cites, e.g. "current" or "acme-em".</summary>
    [JsonPropertyName("key")] public string Key { get; set; } = null!;
    /// <summary>"Role — Company", as printed on the CV.</summary>
    [JsonPropertyName("title")] public string Title { get; set; } = null!;
    [JsonPropertyName("dates")] public string Dates { get; set; } = null!;
    [JsonPropertyName("intro"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Intro { get; set; }
    [JsonPropertyName("bullets")] public List<string> Bullets { get; set; } = [];

    public Job() { }

    public Job(string key, string title, string dates, string? intro = null, IEnumerable<string>? bullets = null)
    {
        Key = key;
        Title = title;
        Dates = dates;
        Intro = intro;
        Bullets = bullets?.ToList() ?? [];
    }
}

public sealed class Profile
{
    [JsonPropertyName("name")] public string Name { get; set; } = null!;
    [JsonPropertyName("location")] public string Location { get; set; } = "";
    [JsonPropertyName("email")] public string Email { get; set; } = "";
    [JsonPropertyName("phone")] public string Phone { get; set; } = "";
    [JsonPropertyName("linkedin")] public string Linkedin { get; set; } = "";
    [JsonPropertyName("jobs")] public List<Job> Jobs { get; set; } = [];
    [JsonPropertyName("education")] public List<string> Education { get; set; } = [];
    [JsonPropertyName("certifications")] public List<string> Certifications { get; set; } = [];
    /// <summary>Pairs of [language, level].</summary>
    [JsonPropertyName("languages")] public List<List<string>> Languages { get; set; } = [];

    public Profile() { }

    public Profile(string name) => Name = name;

    /// <summary>A shallow copy, like Pydantic's model_copy().</summary>
    public Profile Copy() => (Profile)MemberwiseClone();
}

public sealed class Criteria
{
    [JsonPropertyName("work_model")] public string WorkModel { get; set; } = "100% remote";
    [JsonPropertyName("hire_from")] public string HireFrom { get; set; } = "";
    [JsonPropertyName("target_roles")] public List<string> TargetRoles { get; set; } = [];
    [JsonPropertyName("salary_rule")]
    public string SalaryRule { get; set; } = "Record the salary when published; never discard a post for salary alone.";
}

public sealed class CandidateFile
{
    [JsonPropertyName("_comment"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Comment { get; set; }
    [JsonPropertyName("profile")] public Profile Profile { get; set; } = null!;
    [JsonPropertyName("skills")] public OrderedDictionary<string, string> Skills { get; set; } = new();
    [JsonPropertyName("not_in_profile")] public List<string> NotInProfile { get; set; } = [];
    [JsonPropertyName("limited")] public OrderedDictionary<string, string> Limited { get; set; } = new();
    [JsonPropertyName("criteria")] public Criteria Criteria { get; set; } = new();

    public CandidateFile() { }

    public CandidateFile(Profile profile) => Profile = profile;
}

/// <summary>An edit refers to something that isn't there, or the file would break a rule.</summary>
public sealed class ProfileException(string message, Exception? inner = null) : Exception(message, inner);
