using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Anthropic;
using Anthropic.Models.Beta.Messages;

namespace JobAgent;

/// <summary>
/// Builds a candidate profile from LinkedIn, using the two exports LinkedIn itself offers.
/// <list type="number">
/// <item>The data export (Settings &gt; Data privacy &gt; Get a copy of your data). LinkedIn emails a
/// ZIP with CSV files: Profile.csv, Positions.csv, Education.csv, Skills.csv, Languages.csv,
/// Certifications.csv and Email Addresses.csv. <see cref="FromExport"/> reads the ZIP (or the
/// unzipped folder) with no network and no model: it is deterministic.</item>
/// <item>The profile PDF (your profile &gt; More &gt; Save to PDF). <see cref="FromPdf"/> sends the PDF
/// to Claude and asks for the same structure.</item>
/// </list>
/// Neither path logs in to LinkedIn or scrapes it: both start from files LinkedIn gives you.
/// Column names are matched loosely (case and spacing ignored), because LinkedIn has changed
/// them over time. Port of agent/python/jobagent/linkedin.py.
/// </summary>
public static partial class LinkedIn
{
    /// <summary>What an import returns: the CV part of the profile, and the skills it found.</summary>
    public sealed record Imported(Profile Profile, OrderedDictionary<string, string> Skills);

    // ---------- reading the export ----------

    internal static string Norm(string? s) => Regex.Replace((s ?? "").ToLowerInvariant(), "[^a-z]", "");

    /// <summary>Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, line breaks inside quotes.</summary>
    public static List<List<string>> ParseCsv(string text)
    {
        var rows = new List<List<string>>();
        var row = new List<string>();
        var field = new StringBuilder();
        bool quoted = false;
        for (int i = 0; i < text.Length; i++)
        {
            char ch = text[i];
            if (quoted)
            {
                if (ch == '"' && i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                else if (ch == '"') quoted = false;
                else field.Append(ch);
            }
            else if (ch == '"') quoted = true;
            else if (ch == ',') { row.Add(field.ToString()); field.Clear(); }
            else if (ch is '\n' or '\r')
            {
                if (ch == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                row.Add(field.ToString());
                rows.Add(row);
                row = [];
                field.Clear();
            }
            else field.Append(ch);
        }
        if (field.Length > 0 || row.Count > 0)
        {
            row.Add(field.ToString());
            rows.Add(row);
        }
        return rows;
    }

    private static string StripBom(string s) => s.StartsWith('﻿') ? s[1..] : s;

    /// <summary>{normalized file name: text} for every CSV in a ZIP or a folder (searched recursively).</summary>
    internal static Dictionary<string, string> ReadFiles(string path)
    {
        var output = new Dictionary<string, string>();
        if (Directory.Exists(path))
        {
            foreach (string f in Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories))
                if (f.EndsWith(".csv", StringComparison.OrdinalIgnoreCase))
                    output[Norm(Path.GetFileNameWithoutExtension(f))] = StripBom(File.ReadAllText(f, Encoding.UTF8));
            return output;
        }
        var head = new byte[2];
        using (var fs = File.OpenRead(path))
        {
            if (fs.Read(head, 0, 2) != 2 || head[0] != 'P' || head[1] != 'K')
                throw new ArgumentException($"expected the LinkedIn export ZIP or its unzipped folder: {path}");
        }
        using var zip = ZipFile.OpenRead(path);
        foreach (var e in zip.Entries)
        {
            if (!e.FullName.EndsWith(".csv", StringComparison.OrdinalIgnoreCase)) continue;
            using var reader = new StreamReader(e.Open(), Encoding.UTF8);
            output[Norm(Path.GetFileNameWithoutExtension(e.Name))] = StripBom(reader.ReadToEnd());
        }
        return output;
    }

    internal static List<Dictionary<string, string>> Rows(Dictionary<string, string> files, string name)
    {
        if (!files.TryGetValue(Norm(name), out string? text) || text.Length == 0) return [];
        var lines = Regex.Split(text, "\r?\n").ToList();
        // Some LinkedIn CSVs start with a "Notes:" block (quoted text, then a blank line).
        if (lines.Count > 0 && lines[0].Trim().ToLowerInvariant().StartsWith("notes"))
        {
            lines.RemoveAt(0);
            while (lines.Count > 0 && (string.IsNullOrWhiteSpace(lines[0]) || lines[0].TrimStart().StartsWith('"'))) lines.RemoveAt(0);
        }
        var table = ParseCsv(string.Join("\n", lines)).Where(r => r.Any(c => !string.IsNullOrWhiteSpace(c))).ToList();
        if (table.Count == 0) return [];
        var header = table[0].Select(Norm).ToList();
        return table.Skip(1).Select(r =>
        {
            var row = new Dictionary<string, string>();
            for (int i = 0; i < header.Count; i++) row[header[i]] = i < r.Count ? r[i].Trim() : "";
            return row;
        }).ToList();
    }

    internal static string Get(Dictionary<string, string> row, params string[] names)
    {
        foreach (string n in names)
            if (row.TryGetValue(Norm(n), out string? v) && v.Length > 0) return v;
        return "";
    }

    private static string JoinNonEmpty(string sep, params string[] parts) => string.Join(sep, parts.Where(p => !string.IsNullOrEmpty(p)));

    [GeneratedRegex(@"^\s*(?:[-•*·▪●–]|\d+[.)])\s*(.+)")]
    private static partial Regex Bullet();

    /// <summary>A LinkedIn position description split into an intro line and bullets.</summary>
    public sealed record Description(string? Intro, List<string> Bullets);

    /// <summary>Splits a LinkedIn position description into an intro line and bullets.</summary>
    public static Description SplitDescription(string? description)
    {
        string? intro = null;
        var bullets = new List<string>();
        foreach (string raw in Regex.Split(description ?? "", "[\r\n]+"))
        {
            string l = raw.Trim();
            if (l.Length == 0) continue;
            var m = Bullet().Match(l);
            if (m.Success) bullets.Add(m.Groups[1].Value.Trim());
            else if (intro is null && bullets.Count == 0) intro = l;
            else bullets.Add(l);
        }
        return new Description(intro, bullets);
    }

    internal static string FirstUrl(string? text)
    {
        var m = Regex.Match(text ?? "", @"https?://\S+");
        return m.Success ? m.Value.TrimEnd(']', ',') : "";
    }

    /// <summary>Returns the profile and skills from a LinkedIn data export ZIP or folder.</summary>
    public static Imported FromExport(string path)
    {
        var files = ReadFiles(path);
        var prof = Rows(files, "Profile").FirstOrDefault() ?? [];
        string name = JoinNonEmpty(" ", Get(prof, "First Name"), Get(prof, "Last Name"));
        var p = new Profile(name.Length == 0 ? "Unnamed" : name);

        var taken = new HashSet<string>();
        foreach (var r in Rows(files, "Positions"))
        {
            string company = Get(r, "Company Name", "Company"), title = Get(r, "Title");
            if (company.Length == 0 && title.Length == 0) continue;
            var d = SplitDescription(Get(r, "Description"));
            string key = Profiles.Slug($"{company} {title}", taken);
            taken.Add(key);
            string start = Get(r, "Started On", "Start Date"), end = Get(r, "Finished On", "End Date");
            string dates = $"{(start.Length == 0 ? "?" : start)} – {(end.Length == 0 ? "Present" : end)}";
            p.Jobs.Add(new Job(key, JoinNonEmpty(" — ", title, company), dates, d.Intro, d.Bullets));
        }
        foreach (var r in Rows(files, "Education"))
        {
            string end = Get(r, "End Date", "Finished On");
            p.Education.Add(JoinNonEmpty(", ", Get(r, "Degree Name", "Degree"), Get(r, "School Name", "School"))
                + (end.Length == 0 ? "" : " — " + end));
        }
        foreach (var r in Rows(files, "Certifications"))
        {
            string n = Get(r, "Name");
            if (n.Length > 0) p.Certifications.Add(JoinNonEmpty(" — ", n, JoinNonEmpty(", ", Get(r, "Authority"), Get(r, "Started On"))));
        }
        foreach (var r in Rows(files, "Languages"))
        {
            string n = Get(r, "Name");
            if (n.Length == 0) continue;
            string level = Get(r, "Proficiency");
            p.Languages.Add([n, level.Length == 0 ? "—" : level]);
        }
        var emails = Rows(files, "Email Addresses");
        var primary = emails.FirstOrDefault(e => Get(e, "Primary").Equals("yes", StringComparison.OrdinalIgnoreCase))
            ?? emails.FirstOrDefault() ?? [];
        p.Location = Get(prof, "Geo Location", "Location");
        p.Email = Get(primary, "Email Address");
        p.Linkedin = FirstUrl(Get(prof, "Websites"));

        var skillList = Rows(files, "Skills").Select(r => Get(r, "Name")).Where(s => s.Length > 0).ToList();
        var skills = new OrderedDictionary<string, string>();
        if (skillList.Count > 0) skills["From LinkedIn"] = string.Join(", ", skillList);
        Profiles.Validate(new CandidateFile(p));
        return new Imported(p, skills);
    }

    // ---------- the profile PDF, read by Claude ----------

    public sealed record ExtractedJob(
        [property: JsonPropertyName("key")] string Key,
        [property: JsonPropertyName("title")] string Title,
        [property: JsonPropertyName("dates")] string Dates,
        [property: JsonPropertyName("intro")] string Intro,
        [property: JsonPropertyName("bullets")] List<string> Bullets);

    public sealed record ExtractedLanguage(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("level")] string Level);

    /// <summary>What Claude returns for a profile PDF. Plain fields, so it maps cleanly to a schema.</summary>
    public sealed record Extracted(
        [property: JsonPropertyName("name")] string Name,
        [property: JsonPropertyName("location")] string Location,
        [property: JsonPropertyName("email")] string Email,
        [property: JsonPropertyName("linkedin")] string Linkedin,
        [property: JsonPropertyName("jobs")] List<ExtractedJob> Jobs,
        [property: JsonPropertyName("education")] List<string> Education,
        [property: JsonPropertyName("certifications")] List<string> Certifications,
        [property: JsonPropertyName("languages")] List<ExtractedLanguage> Languages,
        [property: JsonPropertyName("skills")] string Skills);

    /// <summary>The schema of <see cref="Extracted"/>, as the Python SDK derives it from the same model.</summary>
    public static readonly JsonObject ExtractedSchema = OutputSchema.Strict(JsonNode.Parse("""
        {
          "type": "object",
          "properties": {
            "name": {"type": "string"},
            "location": {"type": "string"},
            "email": {"type": "string"},
            "linkedin": {"type": "string"},
            "jobs": {"type": "array", "items": {
              "type": "object",
              "properties": {
                "key": {"type": "string"}, "title": {"type": "string"}, "dates": {"type": "string"},
                "intro": {"type": "string"}, "bullets": {"type": "array", "items": {"type": "string"}}
              },
              "required": ["key", "title", "dates", "intro", "bullets"]
            }},
            "education": {"type": "array", "items": {"type": "string"}},
            "certifications": {"type": "array", "items": {"type": "string"}},
            "languages": {"type": "array", "items": {
              "type": "object",
              "properties": {"name": {"type": "string"}, "level": {"type": "string"}},
              "required": ["name", "level"]
            }},
            "skills": {"type": "string", "description": "Comma-separated"}
          },
          "required": ["name", "location", "email", "linkedin", "jobs", "education", "certifications", "languages", "skills"]
        }
        """)!.AsObject());

    public const string PdfPrompt = """
        This is a LinkedIn profile saved as PDF. Extract the candidate's CV data.
        Copy facts exactly as written: do not reword, summarize away, merge or invent anything.
        - jobs: one per position, most recent first. title is "Role — Company". dates as written
          (e.g. "Jan 2021 – Present"). intro is the first sentence of the description if it is not a
          list item; every other line or list item is a bullet. key: a short lowercase slug of
          company and role, unique.
        - education: "Degree, School — years". certifications and languages as written.
        - skills: the "Top Skills" or skills section, comma-separated.
        Leave a field empty when the PDF doesn't show it.
        """;

    public static MessageCreateParams PdfRequest(byte[] pdf) => new()
    {
        Model = Agent.Model,
        MaxTokens = 16000,
        Messages =
        [
            new BetaUserMessageParam
            {
                Content = new List<BetaContentBlockParam>
                {
                    new BetaRequestDocumentBlock { Source = new BetaBase64PdfSource { Data = Convert.ToBase64String(pdf) } },
                    new BetaTextBlockParam { Text = PdfPrompt },
                },
            },
        ],
        OutputConfig = new BetaOutputConfig
        {
            Effort = Effort.Low,
            Format = new BetaJsonOutputFormat { Schema = OutputSchema.ForSdk(ExtractedSchema) },
        },
    };

    /// <summary>Returns the profile and skills from a LinkedIn profile PDF, read by Claude.</summary>
    public static async Task<Imported> FromPdf(string path, Agent.Caller? caller = null)
    {
        var response = await (caller ?? Agent.DefaultCaller())(PdfRequest(await File.ReadAllBytesAsync(path)));
        string stop = response.StopReason?.Raw() ?? "none";
        Extracted? output = null;
        if (stop == "end_turn" && Agent.AnswerText(response) is { } json)
        {
            try
            {
                output = JsonSerializer.Deserialize<Extracted>(json, Agent.Json);
            }
            catch (JsonException)
            {
                output = null;
            }
        }
        if (output is null) throw new InvalidOperationException($"could not read the profile PDF (stop_reason={stop})");

        // Re-key defensively: keys must be valid and unique whatever the model returned.
        var p = new Profile(output.Name) { Location = output.Location, Email = output.Email, Linkedin = output.Linkedin };
        var taken = new HashSet<string>();
        foreach (var j in output.Jobs)
        {
            string key = Profiles.Slug(string.IsNullOrEmpty(j.Key) ? j.Title : j.Key, taken);
            taken.Add(key);
            p.Jobs.Add(new Job(key, j.Title, j.Dates, string.IsNullOrEmpty(j.Intro) ? null : j.Intro, j.Bullets));
        }
        p.Education = [.. output.Education];
        p.Certifications = [.. output.Certifications];
        p.Languages = output.Languages.Select(l => new List<string> { l.Name, l.Level }).ToList();
        Profiles.Validate(new CandidateFile(p));
        var skills = new OrderedDictionary<string, string>();
        if (output.Skills.Length > 0) skills["From LinkedIn"] = output.Skills;
        return new Imported(p, skills);
    }
}
