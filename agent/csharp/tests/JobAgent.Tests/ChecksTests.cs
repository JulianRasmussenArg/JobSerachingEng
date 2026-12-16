using System.Text.Json.Nodes;
using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public class ChecksTests
{
    private static readonly CandidateFile C = Sample();

    private static List<string> Run(JsonObject d) => Checks.Check(Parse(d), C);

    private static List<string> WithDraft(Action<JsonObject> mutate)
    {
        var d = Good();
        mutate(d["draft"]!.AsObject());
        return Run(d);
    }

    private static JsonObject Rejected()
    {
        var d = Good();
        d["fit"] = "no";
        d["hard_filters_failed"] = new JsonArray("Hybrid");
        return d;
    }

    private static JsonArray Arr(JsonNode n) => n.AsArray();

    [Fact]
    public void TheFixturePassesEveryRule() => Assert.Empty(Run(Good()));

    // ---------- hard filters ----------

    [Fact]
    public void FitNoNeedsAFailedFilter()
    {
        var d = Good();
        d["fit"] = "no";
        d["draft"] = null;
        Assert.Contains("fit is 'no' but no hard filter is listed", Run(d));
    }

    [Fact]
    public void AFailedFilterForcesFitNo()
    {
        var d = Good();
        d["hard_filters_failed"] = new JsonArray("Hybrid in Austin");
        Assert.Contains("a hard filter failed but fit is 'partial'", Run(d));
    }

    [Fact]
    public void NoDraftForARejectedPost() =>
        Assert.Contains("drafted an application for a post that failed a hard filter", Run(Rejected()));

    [Fact]
    public void ARejectedPostWithoutADraftIsClean()
    {
        var d = Rejected();
        d["draft"] = null;
        Assert.Empty(Run(d));
    }

    [Fact]
    public void APassingPostNeedsADraft()
    {
        var d = Good();
        d["draft"] = null;
        Assert.Contains("no draft for a post that passed the filters", Run(d));
    }

    // ---------- citations ----------

    [Fact]
    public void UnknownMatchSource()
    {
        var d = Good();
        d["matches"]![0]!["source"] = "google";
        Assert.Contains(Run(d), i => i.Contains("unknown source 'google'"));
    }

    [Fact]
    public void BulletsForAnUnknownRole() =>
        Assert.Contains("bullets for unknown role 'startup'",
            WithDraft(d => Arr(d["bullets"]!).Add(new JsonObject { ["role"] = "startup", ["bullets"] = new JsonArray("Founded a startup.") })));

    // ---------- invented numbers ----------

    [Fact]
    public void ANumberFromAnotherRoleIsFlagged() =>
        Assert.Contains(WithDraft(d => Arr(d["bullets"]![1]!["bullets"]!).Add("Managed a team of 10.")),
            i => i.Contains("numbers not in that role: 10"));

    [Fact]
    public void AnInventedMetricInTheSummary() =>
        Assert.Contains(WithDraft(d => Arr(d["summary"]!).Add("Cut costs by 40%.")),
            i => i.Contains("summary has numbers not in the profile: 40"));

    [Fact]
    public void NumbersFromTheSameRoleAreFine() =>
        Assert.Empty(WithDraft(d => Arr(d["bullets"]![0]!["bullets"]!).Add("Grew the team to 10 engineers.")));

    // ---------- forbidden technologies ----------

    [Fact]
    public void ASkillNotInTheProfile() =>
        Assert.Contains("CV claims 'Terraform', which is not in the profile",
            WithDraft(d => Arr(d["skills"]!).Add(new JsonObject { ["name"] = "IaC", ["detail"] = "Terraform" })));

    [Fact]
    public void GoMatchesTheLanguageOnly()
    {
        Assert.Empty(WithDraft(d => Arr(d["summary"]!).Add("I like to go deep on Google-scale problems.")));
        Assert.Contains("CV claims 'Go', which is not in the profile", WithDraft(d => Arr(d["summary"]!).Add("Backend services in Go.")));
    }

    [Fact]
    public void CSharpAndDotNet()
    {
        var issues = WithDraft(d => Arr(d["competencies"]!).Add(new JsonObject { ["name"] = "Backend", ["detail"] = "C# and .NET" }));
        Assert.Contains("CV claims 'C#', which is not in the profile", issues);
        Assert.Contains("CV claims '.NET', which is not in the profile", issues);
    }

    // ---------- cover letter ----------

    [Fact]
    public void GapsNeedAGapsParagraph() =>
        Assert.Contains("there are gaps but the cover letter has no paragraph naming them",
            WithDraft(d => d["letter"]!["gaps_paragraph"] = -1));

    [Fact]
    public void GapsParagraphOutOfRange() =>
        Assert.Contains("there are gaps but the cover letter has no paragraph naming them",
            WithDraft(d => d["letter"]!["gaps_paragraph"] = 9));

    [Fact]
    public void NoGapsNoParagraphNeeded()
    {
        var d = Good();
        d["gaps"] = new JsonArray();
        var letter = d["draft"]!["letter"]!;
        letter["gaps_paragraph"] = -1;
        letter["paragraphs"]!.AsArray().RemoveAt(2);
        Assert.Empty(Run(d));
    }

    [Fact]
    public void AMissingTechnologyOutsideTheGapsParagraph() =>
        Assert.Contains("cover letter paragraph 2 mentions 'Terraform' outside the gaps paragraph",
            WithDraft(d => d["letter"]!["paragraphs"]![1] = "I automate infrastructure with Terraform."));

    [Fact]
    public void AMissingTechnologyInsideTheGapsParagraphIsFine()
    {
        Assert.Contains("Terraform", (string)Good()["draft"]!["letter"]!["paragraphs"]![2]!);
        Assert.Empty(Run(Good()));
    }
}
