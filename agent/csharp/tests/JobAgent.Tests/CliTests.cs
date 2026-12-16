using System.Text.Json.Nodes;
using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public class CliTests
{
    private static readonly string Post = Path.Combine(Examples, "01-engineering-manager.txt");

    private static AnalysisResult Result(JsonNode a, params string[] issues) =>
        new(Parse(a), [.. issues], "claude-opus-5-5", 4100, 2300);

    /// <summary>Runs the CLI with output captured; the analyzer returns <paramref name="r"/> without calling the API.</summary>
    internal static async Task<(int Code, string Out)> Run(AnalysisResult? r, params string[] args)
    {
        var sw = new StringWriter { NewLine = "\n" };
        int code = await new Cli(new Cli.Io(sw, sw, (_, _) => Task.FromResult(r!))).Run(args);
        return (code, sw.ToString().TrimEnd());
    }

    [Fact]
    public async Task TextReportSameFormatAsPython()
    {
        var (code, output) = await Run(Result(Good()), Post);
        Assert.Equal(0, code);
        Assert.Equal(string.Join("\n",
            "Engineering Manager, Platform at Northwind Freight: fit PARTIAL",
            "  Management, delivery and backend stack match. Gaps: React only for maintenance and no Terraform, both nice to have.",
            "  MATCH  3+ years managing software engineers  [em]",
            "  MATCH  Node.js / TypeScript backend  [dev]",
            "  MATCH  AWS (Lambda, API Gateway, RDS)  [skills]",
            "  GAP    React: Only minor features and maintenance.",
            "  GAP    Terraform: Not in my experience.",
            "Checks: all rules held",
            "Tokens: 4100 in, 2300 out (claude-opus-5-5)"), output);
    }

    [Fact]
    public async Task JsonReport()
    {
        var (code, output) = await Run(Result(Good(), "x"), "analyze", Post, "--json");
        Assert.Equal(1, code);
        var data = JsonNode.Parse(output)!;
        Assert.Equal("partial", (string)data["analysis"]!["fit"]!);
        Assert.Equal("x", (string)data["issues"]![0]!);
        Assert.Equal(4100, (int)data["usage"]!["input_tokens"]!);
        Assert.True(JsonNode.DeepEquals(Good(), data["analysis"]));
    }

    [Fact]
    public async Task WritesTheOfferJsonForCvGenerator()
    {
        using var dir = new TempDir();
        string file = Path.Combine(dir.Path, "offer.json");
        var (_, output) = await Run(Result(Good()), Post, "--offer", file);
        Assert.Contains($"wrote {file}", output);
        Assert.Equal(2, JsonNode.Parse(File.ReadAllText(file))!["bullets"]!["em"]!.AsArray().Count);
    }

    [Fact]
    public async Task NoPdfsWhenChecksFail()
    {
        var (code, output) = await Run(Result(Good(), "bad"), Post, "--pdf", "/tmp/never");
        Assert.Equal(1, code);
        Assert.Contains("No PDFs: fix the issues above first", output);
    }

    [Fact]
    public async Task NoPdfsForRejectedPosts()
    {
        var d = Good();
        d["fit"] = "no";
        d["hard_filters_failed"] = new JsonArray("Hybrid");
        d["draft"] = null;
        Assert.Contains("No PDFs: the post failed a hard filter.", (await Run(Result(d), Post, "--pdf", "/tmp/never")).Out);
    }

    [Fact]
    public async Task BadUsageExitsWith2()
    {
        Assert.Equal(2, (await Run(null, "analyze")).Code);
        Assert.Equal(2, (await Run(null, Post, "--effort", "max")).Code);
        Assert.Equal(2, (await Run(null, Post, "--colour")).Code);
        Assert.Equal(2, (await Run(null)).Code);
        Assert.Equal(0, (await Run(null, "--help")).Code);
        Assert.Equal(2, (await Run(null, "/no/such/post.txt")).Code);
    }
}

public sealed class CliProfileTests : IDisposable
{
    private readonly TempDir dir = new();
    private readonly string path;

    public CliProfileTests() => path = Path.Combine(dir.Path, "me.json");

    public void Dispose() => dir.Dispose();

    private Task<(int Code, string Out)> Prof(params string[] args) =>
        CliTests.Run(null, ["profile", "--file", path, .. args]);

    [Fact]
    public async Task BuildAProfileFromScratch()
    {
        Assert.Equal(0, (await Prof("init", "Alex Sample")).Code);
        await Prof("set", "hire_from", "Argentina");
        Assert.Contains("added job 'em'", (await Prof("add-job", "Engineering Manager — Globex", "2021 – 2024", "--key", "em")).Out);
        await Prof("add-bullet", "em", "Hiring and 1:1s.");
        await Prof("skill", "Backend", "Node.js, Java");
        await Prof("lack", "Go", "Kafka");
        await Prof("limit", "React", "maintenance only");
        var c = Profiles.Load(path);
        Assert.Equal(["Hiring and 1:1s."], c.Profile.Jobs[0].Bullets);
        Assert.Equal(["Go", "Kafka"], c.NotInProfile);
        Assert.Empty(Profiles.Warnings(c));
        string shown = (await Prof("show")).Out;
        Assert.Contains("[em] Engineering Manager — Globex (2021 – 2024)", shown);
        Assert.Contains("Not in profile: Go, Kafka", shown);
        Assert.Contains("\"hire_from\": \"Argentina\"", (await Prof("show", "--json")).Out);
        Assert.Equal("valid, no warnings", (await Prof("validate")).Out);
    }

    [Fact]
    public async Task EditAndRemove()
    {
        await Prof("init", "A");
        await Prof("add-job", "Dev — X", "2020", "--key", "dev", "--intro", "Built things.");
        await Prof("add-bullet", "dev", "One.");
        await Prof("add-bullet", "dev", "Two.");
        Assert.Equal(0, (await Prof("remove-bullet", "dev", "1")).Code);
        Assert.Equal(0, (await Prof("edit-job", "dev", "--new-key", "x-dev", "--dates", "2019 – 2020")).Code);
        var c = Profiles.Load(path);
        Assert.Equal("x-dev", c.Profile.Jobs[0].Key);
        Assert.Equal(["Two."], c.Profile.Jobs[0].Bullets);
        Assert.Equal(0, (await Prof("remove-job", "x-dev")).Code);
        Assert.Empty(Profiles.Load(path).Profile.Jobs);
    }

    [Fact]
    public async Task InitDoesNotOverwrite()
    {
        await Prof("init", "A");
        var r = await Prof("init", "B");
        Assert.Equal(1, r.Code);
        Assert.Contains("already exists", r.Out);
        Assert.Equal(0, (await Prof("init", "B", "--force")).Code);
    }

    [Fact]
    public async Task ImportTheLinkedInExport()
    {
        var r = await Prof("import-linkedin", LinkedInExport);
        Assert.Equal(0, r.Code);
        Assert.Contains("Imported 3 jobs", r.Out);
        Assert.Contains("not_in_profile is empty", r.Out);
        Assert.Equal("Alex Sample", Profiles.Load(path).Profile.Name);
    }

    [Fact]
    public async Task DryRunSavesNothing()
    {
        var r = await Prof("import-linkedin", LinkedInExport, "--dry-run");
        Assert.Contains("(dry run: nothing saved)", r.Out);
        Assert.False(File.Exists(path));
    }

    [Fact]
    public async Task ErrorsExitWith2()
    {
        await Prof("init", "A");
        var r = await Prof("remove-job", "nope");
        Assert.Equal(2, r.Code);
        Assert.Contains("error: no job with key 'nope'", r.Out);
        Assert.Equal(2, (await Prof("add-job", "X", "2020", "--key", "Bad Key")).Code);
        Assert.Equal(2, (await Prof("remove-bullet", "x", "first")).Code);
        Assert.Equal(2, (await Prof("fly")).Code);
    }
}
