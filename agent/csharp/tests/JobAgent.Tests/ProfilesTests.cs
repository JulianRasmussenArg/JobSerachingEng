using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public sealed class ProfilesTests : IDisposable
{
    private readonly TempDir dir = new();
    private readonly string path;
    private readonly CandidateFile c;

    public ProfilesTests()
    {
        path = Path.Combine(dir.Path, "candidate.json");
        File.Copy(Path.Combine(Shared, "candidate.json"), path);
        c = Profiles.Load(path);
    }

    public void Dispose() => dir.Dispose();

    private static List<string> Keys(CandidateFile c) => c.Profile.Jobs.Select(j => j.Key).ToList();

    // ---------- load and save ----------

    [Fact]
    public void TheSharedSampleIsValidAndHasNoWarnings()
    {
        Assert.Equal(["current", "em", "dev"], Keys(c));
        Assert.Empty(Profiles.Warnings(c));
    }

    [Fact]
    public void ARoundTripWritesExactlyTheSameFileAsPython()
    {
        byte[] before = File.ReadAllBytes(path);
        Profiles.Save(c, path);
        Assert.Equal(before, File.ReadAllBytes(path));
        Assert.False(File.Exists(path + ".tmp"));
    }

    [Fact]
    public void DuplicateKeysAreRejected()
    {
        c.Profile.Jobs[1].Key = "current";
        Assert.Contains("duplicate job keys: current", Assert.Throws<ProfileException>(() => Profiles.Validate(c)).Message);
    }

    [Fact]
    public void ABadKeyIsRejected()
    {
        c.Profile.Jobs[0].Key = "Has Spaces";
        Assert.Throws<ProfileException>(() => Profiles.Save(c, path));
    }

    [Fact]
    public void MissingFieldsGetDefaultsAndUnknownOnesAreIgnored()
    {
        var m = Profiles.Parse("""{"profile": {"name": "A"}, "extra": 1}""");
        Assert.Equal("", m.Profile.Email);
        Assert.Equal("100% remote", m.Criteria.WorkModel);
        Assert.StartsWith("{\n  \"profile\": {\n    \"name\": \"A\",", Profiles.ToJson(m));
    }

    [Fact]
    public void AFileWithoutNameIsRejected() =>
        Assert.Contains("profile.name: field required", Assert.Throws<ProfileException>(() => Profiles.Parse("""{"profile": {}}""")).Message);

    [Fact]
    public void BrokenJsonIsAProfileError() =>
        Assert.Throws<ProfileException>(() => Profiles.Parse("{not json"));

    // ---------- edits ----------

    [Fact]
    public void SetProfileAndCriteriaFields()
    {
        Profiles.SetField(c, "location", "Tandil, Argentina");
        Profiles.SetField(c, "hire_from", "Uruguay");
        Profiles.SetField(c, "target_roles", "EM, Tech Lead , ");
        Assert.Equal("Tandil, Argentina", c.Profile.Location);
        Assert.Equal("Uruguay", c.Criteria.HireFrom);
        Assert.Equal(["EM", "Tech Lead"], c.Criteria.TargetRoles);
        Assert.Throws<ProfileException>(() => Profiles.SetField(c, "salary", "1"));
    }

    [Fact]
    public void AddJobGeneratesAUniqueKeyAndGoesOnTop()
    {
        string k1 = Profiles.AddJob(c, "Staff Engineer — Hooli", "2025 – Present");
        string k2 = Profiles.AddJob(c, "Staff Engineer — Hooli", "2019");
        Assert.Equal(("staff-engineer-hooli", "staff-engineer-hooli-2"), (k1, k2));
        Assert.Equal(k2, c.Profile.Jobs[0].Key);
        Profiles.AddJob(c, "Intern — X", "2010", key: "intern", last: true);
        Assert.Equal("intern", c.Profile.Jobs[^1].Key);
        Assert.Contains("already exists", Assert.Throws<ProfileException>(() => Profiles.AddJob(c, "Again", "2010", key: "intern")).Message);
    }

    [Fact]
    public void EditAndRenameAJob()
    {
        Profiles.UpdateJob(c, "dev", dates: "2014 – 2021", newKey: "initech");
        var j = c.Profile.Jobs[2];
        Assert.Equal("initech", j.Key);
        Assert.Equal("2014 – 2021", j.Dates);
        Assert.Contains("already exists", Assert.Throws<ProfileException>(() => Profiles.UpdateJob(c, "initech", newKey: "em")).Message);
        Assert.Contains("no job with key 'nope'", Assert.Throws<ProfileException>(() => Profiles.UpdateJob(c, "nope", title: "x")).Message);
        Profiles.UpdateJob(c, "initech", intro: "");
        Assert.Null(j.Intro);
    }

    [Fact]
    public void Bullets()
    {
        Profiles.AddBullet(c, "dev", "Wrote the payments API.");
        var b = c.Profile.Jobs[2].Bullets;
        Assert.Equal("Wrote the payments API.", b[^1]);
        Profiles.RemoveBullet(c, "dev", 1);
        Assert.DoesNotContain("Built REST APIs and integrations in Node.js and Java.", b);
        Assert.Contains("has 2 bullets", Assert.Throws<ProfileException>(() => Profiles.RemoveBullet(c, "dev", 99)).Message);
    }

    [Fact]
    public void RemoveAJob()
    {
        Profiles.RemoveJob(c, "dev");
        Assert.Equal(["current", "em"], Keys(c));
    }

    [Fact]
    public void SkillsLacksAndLimits()
    {
        Profiles.SetSkill(c, "Mobile", "Flutter");
        Profiles.Lack(c, "Elixir");
        Profiles.Lack(c, "Elixir");
        Profiles.Limit(c, "Vue", "read-only");
        Assert.Equal("Flutter", c.Skills["Mobile"]);
        Assert.Single(c.NotInProfile, t => t == "Elixir");
        Assert.Equal("read-only", c.Limited["Vue"]);
        Profiles.SetSkill(c, "Mobile", "");
        Profiles.Unlack(c, "Elixir");
        Profiles.Limit(c, "Vue", "");
        Assert.False(c.Skills.ContainsKey("Mobile") || c.NotInProfile.Contains("Elixir") || c.Limited.ContainsKey("Vue"));
    }

    [Fact]
    public void AReAddedSkillGoesLastAsInPython()
    {
        string first = c.Skills.Keys.First();
        string value = c.Skills[first];
        Profiles.SetSkill(c, first, "");
        Profiles.SetSkill(c, first, value);
        Assert.Equal(first, c.Skills.Keys.Last());
    }

    [Fact]
    public void Slugs()
    {
        Assert.Equal("acme-consulting-solution", Profiles.Slug("Acme Consulting Solution Lead"));
        Assert.Equal("job", Profiles.Slug("—"));
        Assert.Equal("x-2", Profiles.Slug("X", ["x"]));
    }

    // ---------- warnings ----------

    [Theory]
    [InlineData("no jobs")]
    [InlineData("not_in_profile is empty")]
    [InlineData("hire_from is empty")]
    public void AnEmptyProfileWarnsAboutEverythingMissing(string expected) =>
        Assert.Contains(Profiles.Warnings(Profiles.New("Someone")), w => w.Contains(expected));

    [Fact]
    public void AContradictionBetweenSkillsAndLacks()
    {
        Profiles.SetSkill(c, "IaC", "Terraform");
        Assert.Contains("'Terraform' is both in skills and in not_in_profile", Profiles.Warnings(c));
    }

    [Fact]
    public void AJobWithNothingToCite()
    {
        Profiles.AddJob(c, "Advisor — Y", "2025", key: "advisor");
        Assert.Contains("job 'advisor' has no intro or bullets: the agent can't cite anything from it", Profiles.Warnings(c));
    }

    // ---------- merge an import ----------

    [Fact]
    public void ReplacesTheHistoryAndKeepsWhatLinkedInCantKnow()
    {
        var imported = new Profile("Alex Sample") { Jobs = [new Job("new", "T — C", "2025")] };
        var skills = new OrderedDictionary<string, string> { ["From LinkedIn"] = "Node.js", ["Backend"] = "ignored" };
        var m = Profiles.MergeImported(c, imported, skills);
        Assert.Equal(["new"], Keys(m));
        Assert.Equal(c.Profile.Email, m.Profile.Email);
        Assert.Equal(c.NotInProfile, m.NotInProfile);
        Assert.Equal(c.Limited, m.Limited);
        Assert.Same(c.Criteria, m.Criteria);
        Assert.Equal(c.Skills["Backend"], m.Skills["Backend"]);
        Assert.Equal("Node.js", m.Skills["From LinkedIn"]);
    }

    [Fact]
    public void AFirstImportWithoutAFile()
    {
        var m = Profiles.MergeImported(null, new Profile("A"), new OrderedDictionary<string, string> { ["From LinkedIn"] = "X" });
        Assert.Equal(new OrderedDictionary<string, string> { ["From LinkedIn"] = "X" }, m.Skills);
    }
}
