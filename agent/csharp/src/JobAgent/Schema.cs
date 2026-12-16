using System.Text.Json.Serialization;

namespace JobAgent;

// The structured output the model must return. The JSON Schema sent to the API is
// agent/shared/fit_analysis.schema.json itself (see OutputSchema); these classes are what the
// answer is parsed into. SchemaTests checks that both describe the same shape.

[JsonConverter(typeof(JsonStringEnumConverter<Fit>))]
public enum Fit
{
    [JsonStringEnumMemberName("yes")] Yes,
    [JsonStringEnumMemberName("partial")] Partial,
    [JsonStringEnumMemberName("no")] No,
}

[JsonConverter(typeof(JsonStringEnumConverter<Language>))]
public enum Language
{
    [JsonStringEnumMemberName("en")] En,
    [JsonStringEnumMemberName("es")] Es,
}

public static class FitExtensions
{
    /// <summary>The value as written in JSON and in the other versions: "yes", "partial" or "no".</summary>
    public static string Value(this Fit fit) => fit switch
    {
        Fit.Yes => "yes",
        Fit.Partial => "partial",
        _ => "no",
    };
}

public sealed record Match
{
    /// <summary>Requirement as written in the post.</summary>
    [JsonPropertyName("requirement")] public required string Requirement { get; init; }
    /// <summary>What in the profile proves it.</summary>
    [JsonPropertyName("evidence")] public required string Evidence { get; init; }
    /// <summary>Role key the evidence comes from, or "skills".</summary>
    [JsonPropertyName("source")] public required string Source { get; init; }
}

public sealed record Gap
{
    [JsonPropertyName("requirement")] public required string Requirement { get; init; }
    /// <summary>True if the post lists it as a must-have.</summary>
    [JsonPropertyName("mandatory")] public required bool Mandatory { get; init; }
    /// <summary>Plain explanation of what is missing.</summary>
    [JsonPropertyName("note")] public required string Note { get; init; }
}

public sealed record Item
{
    [JsonPropertyName("name")] public required string Name { get; init; }
    [JsonPropertyName("detail")] public required string Detail { get; init; }
}

public sealed record RoleBullets
{
    /// <summary>Role key from the profile.</summary>
    [JsonPropertyName("role")] public required string Role { get; init; }
    /// <summary>Reworded from that role only, most relevant first.</summary>
    [JsonPropertyName("bullets")] public required List<string> Bullets { get; init; }
}

public sealed record Letter
{
    [JsonPropertyName("language")] public required Language Language { get; init; }
    [JsonPropertyName("company")] public required string Company { get; init; }
    [JsonPropertyName("role")] public required string Role { get; init; }
    [JsonPropertyName("paragraphs")] public required List<string> Paragraphs { get; init; }
    /// <summary>Index of the paragraph that names the gaps, or -1 if there are none.</summary>
    [JsonPropertyName("gaps_paragraph")] public required int GapsParagraph { get; init; }
}

public sealed record Draft
{
    [JsonPropertyName("headline")] public required string Headline { get; init; }
    /// <summary>1-2 sentences.</summary>
    [JsonPropertyName("summary")] public required List<string> Summary { get; init; }
    /// <summary>3-5 items.</summary>
    [JsonPropertyName("competencies")] public required List<Item> Competencies { get; init; }
    [JsonPropertyName("bullets")] public required List<RoleBullets> Bullets { get; init; }
    /// <summary>Skill categories, only skills from the profile.</summary>
    [JsonPropertyName("skills")] public required List<Item> Skills { get; init; }
    [JsonPropertyName("letter")] public required Letter Letter { get; init; }
}

public sealed record FitAnalysis
{
    [JsonPropertyName("company")] public required string Company { get; init; }
    [JsonPropertyName("role")] public required string Role { get; init; }
    /// <summary>Work model and location as the post states them.</summary>
    [JsonPropertyName("location")] public required string Location { get; init; }
    /// <summary>Salary if published, else empty.</summary>
    [JsonPropertyName("salary")] public required string Salary { get; init; }
    [JsonPropertyName("fit")] public required Fit Fit { get; init; }
    /// <summary>1-2 sentences, names what is missing.</summary>
    [JsonPropertyName("reason")] public required string Reason { get; init; }
    [JsonPropertyName("hard_filters_failed")] public required List<string> HardFiltersFailed { get; init; }
    [JsonPropertyName("matches")] public required List<Match> Matches { get; init; }
    [JsonPropertyName("gaps")] public required List<Gap> Gaps { get; init; }
    /// <summary>Null when fit is "no".</summary>
    [JsonPropertyName("draft")] public required Draft? Draft { get; init; }
}
