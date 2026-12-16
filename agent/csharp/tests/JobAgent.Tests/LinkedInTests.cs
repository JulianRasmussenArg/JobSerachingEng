using System.IO.Compression;
using System.Text.Json.Nodes;
using Anthropic.Models.Beta.Messages;
using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public sealed class LinkedInTests : IDisposable
{
    private readonly TempDir dir = new();

    public void Dispose() => dir.Dispose();

    private static void Check(LinkedIn.Imported imp)
    {
        var p = imp.Profile;
        Assert.Equal("Alex Sample", p.Name);
        Assert.Equal("Springfield, Example Country", p.Location);
        Assert.Equal("alex.sample@example.com", p.Email);
        Assert.Equal("https://example.com/alex", p.Linkedin);
        Assert.Equal(["acme-consulting-solution", "globex-software-engineer", "initech-senior-software"], p.Jobs.Select(j => j.Key));
        var acme = p.Jobs[0];
        Assert.Equal("Solution Lead — Acme Consulting", acme.Title);
        Assert.Equal("Jan 2024 – Present", acme.Dates);
        Assert.Equal("Own the technical strategy and delivery of client solutions.", acme.Intro);
        Assert.Equal(["Lead a team of 10 from planning through release.", "Set standards for code review, CI/CD and automated testing."], acme.Bullets);
        Assert.Null(p.Jobs[1].Intro);
        Assert.Equal("Hiring, 1:1s, feedback and career growth.", p.Jobs[1].Bullets[0]);
        Assert.Empty(p.Jobs[2].Bullets);
        Assert.Equal(["B.Sc. in Computer Science, Example University — 2014"], p.Education);
        Assert.Equal(["Example Cloud Practitioner — Example Vendor, Mar 2022"], p.Certifications);
        Assert.Equal(["English", "Native or bilingual proficiency"], p.Languages[0]);
        Assert.Equal(new OrderedDictionary<string, string> { ["From LinkedIn"] = "Node.js, TypeScript, Engineering Management" }, imp.Skills);
    }

    // ---------- data export ----------

    [Fact]
    public void FromTheUnzippedFolder() => Check(LinkedIn.FromExport(LinkedInExport));

    [Fact]
    public void FromAZipWithASubfolder()
    {
        string zip = Path.Combine(dir.Path, "Basic_LinkedInDataExport.zip");
        using (var z = ZipFile.Open(zip, ZipArchiveMode.Create))
            foreach (string f in Directory.GetFiles(LinkedInExport).Order())
                z.CreateEntryFromFile(f, "export/" + Path.GetFileName(f));
        Check(LinkedIn.FromExport(zip));
    }

    [Fact]
    public void MissingFilesGiveAnEmptyProfile()
    {
        var r = LinkedIn.FromExport(dir.Path);
        Assert.Equal("Unnamed", r.Profile.Name);
        Assert.Empty(r.Profile.Jobs);
        Assert.Empty(r.Skills);
    }

    [Fact]
    public void NotAZipOrAFolder() =>
        Assert.Contains("expected the LinkedIn export",
            Assert.Throws<ArgumentException>(() => LinkedIn.FromExport(Path.Combine(LinkedInExport, "Skills.csv"))).Message);

    [Fact]
    public void AnExportWithANotesBlock()
    {
        File.WriteAllText(Path.Combine(dir.Path, "Skills.csv"), "Notes:\n\"Some text\"\n\nName\nJava\nSQL\n");
        Assert.Equal("Java, SQL", LinkedIn.FromExport(dir.Path).Skills["From LinkedIn"]);
    }

    // ---------- parsing ----------

    [Fact]
    public void ADescriptionWithMixedLines()
    {
        var d = LinkedIn.SplitDescription("Led the platform team.\n1) Cut deploy time.\n* Hired 4 engineers.\nPlain line.");
        Assert.Equal("Led the platform team.", d.Intro);
        Assert.Equal(["Cut deploy time.", "Hired 4 engineers.", "Plain line."], d.Bullets);
    }

    [Fact]
    public void CsvWithQuotesDoubledQuotesAndLineBreaks()
    {
        var rows = LinkedIn.ParseCsv("a,\"b, c\",\"say \"\"hi\"\"\nthere\"\r\n1,2,3");
        Assert.Equal(2, rows.Count);
        Assert.Equal(["a", "b, c", "say \"hi\"\nthere"], rows[0]);
        Assert.Equal(["1", "2", "3"], rows[1]);
    }

    // ---------- profile PDF ----------

    private static readonly string Answer = """
        {"name": "Alex Sample", "location": "Springfield", "email": "", "linkedin": "https://www.linkedin.com/in/example",
         "jobs": [{"key": "Bad Key!", "title": "Solution Lead — Acme", "dates": "2024 – Present", "intro": "", "bullets": ["A."]},
                  {"key": "bad-key", "title": "EM — Globex", "dates": "2021 – 2023", "intro": "Managed teams.", "bullets": []}],
         "education": ["B.Sc."], "certifications": [], "languages": [{"name": "English", "level": "Native"}],
         "skills": "Node.js, TypeScript"}
        """;

    private string FakePdf()
    {
        string pdf = Path.Combine(dir.Path, "Profile.pdf");
        File.WriteAllText(pdf, "%PDF-1.4 fake");
        return pdf;
    }

    [Fact]
    public async Task SendsThePdfAndReKeysTheJobs()
    {
        var calls = new List<MessageCreateParams>();
        var r = await LinkedIn.FromPdf(FakePdf(), p =>
        {
            calls.Add(p);
            return Task.FromResult(Message(JsonNode.Parse(Answer), "end_turn"));
        });
        var body = Body(calls[0]);
        Assert.Equal("claude-opus-5-5", (string)body["model"]!);
        Assert.Equal("application/pdf", (string)body["messages"]![0]!["content"]![0]!["source"]!["media_type"]!);
        Assert.Equal("low", (string)body["output_config"]!["effort"]!);
        Assert.Equal(["bad-key", "bad-key-2"], r.Profile.Jobs.Select(j => j.Key));
        Assert.Null(r.Profile.Jobs[0].Intro);
        Assert.Equal(["English", "Native"], r.Profile.Languages[0]);
        Assert.Equal("Node.js, TypeScript", r.Skills["From LinkedIn"]);
    }

    [Fact]
    public async Task AFailureThrows()
    {
        var e = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            LinkedIn.FromPdf(FakePdf(), _ => Task.FromResult(Message(null, "refusal"))));
        Assert.Contains("could not read the profile PDF", e.Message);
    }
}
