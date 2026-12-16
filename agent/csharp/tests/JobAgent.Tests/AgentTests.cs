using System.Text.Json.Nodes;
using Anthropic.Models.Beta.Messages;
using static JobAgent.Tests.Helpers;

namespace JobAgent.Tests;

public class AgentTests
{
    private static readonly CandidateFile C = Sample();

    /// <summary>Stands in for the API: records each request, returns a canned answer.</summary>
    private sealed class Fake(JsonNode? answer, string stop)
    {
        public List<MessageCreateParams> Calls { get; } = [];

        public Task<BetaMessage> Create(MessageCreateParams p)
        {
            Calls.Add(p);
            return Task.FromResult(Message(answer, stop));
        }
    }

    [Fact]
    public async Task ReturnsTheAnalysisTheIssuesAndTokenUsage()
    {
        var r = await Agent.Analyze(Example("01-engineering-manager.txt"), C, "high", new Fake(Good(), "end_turn").Create);
        Assert.True(r.Ok);
        Assert.Equal("Northwind Freight", r.Analysis.Company);
        Assert.Equal((1200L, 900L), (r.InputTokens, r.OutputTokens));
        Assert.Equal("claude-opus-5-5", r.Model);
    }

    [Fact]
    public async Task RequestShape()
    {
        var fake = new Fake(Good(), "end_turn");
        await Agent.Analyze("A post long enough to analyze.", C, "medium", fake.Create);
        var p = fake.Calls[0];
        var body = Body(p);
        Assert.Equal("claude-opus-5-5", (string)body["model"]!);
        Assert.Equal(16000, (int)body["max_tokens"]!);
        Assert.Equal("medium", (string)body["output_config"]!["effort"]!);
        Assert.Equal("json_schema", (string)body["output_config"]!["format"]!["type"]!);
        Assert.Equal("default", (string)body["fallbacks"]!);
        Assert.Contains("Never invent", (string)body["system"]!);
        Assert.Contains("A post long enough", (string)body["messages"]![0]!["content"]!);
        Assert.Equal(["server-side-fallback-2026-07-01"], p.Betas!.Select(b => b.Raw()));
    }

    [Fact]
    public async Task IssuesAreReportedNotThrown()
    {
        var answer = Good();
        answer["hard_filters_failed"] = new JsonArray("Hybrid");
        var r = await Agent.Analyze("post", C, "high", new Fake(answer, "end_turn").Create);
        Assert.False(r.Ok);
        Assert.NotEmpty(r.Issues);
    }

    [Fact]
    public async Task ARefusalThrowsRefused()
    {
        var e = await Assert.ThrowsAsync<RefusedException>(() => Agent.Analyze("post", C, "high", new Fake(null, "refusal").Create));
        Assert.Equal("declined in test", e.Message);
    }

    [Fact]
    public async Task ATruncatedAnswerThrows()
    {
        var e = await Assert.ThrowsAsync<InvalidOperationException>(() => Agent.Analyze("post", C, "high", new Fake(Good(), "max_tokens").Create));
        Assert.Contains("cut off", e.Message);
    }

    [Fact]
    public async Task AnAnswerThatIsNotTheSchemaThrows()
    {
        var bad = new JsonObject { ["company"] = "only this" };
        await Assert.ThrowsAsync<InvalidOperationException>(() => Agent.Analyze("post", C, "high", new Fake(bad, "end_turn").Create));
    }

    [Fact]
    public async Task ANullWhereTextIsRequiredThrows()
    {
        var bad = Good();
        bad["reason"] = null;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Agent.Analyze("post", C, "high", new Fake(bad, "end_turn").Create));
    }

    [Fact]
    public async Task AnEmptyPostThrows()
    {
        var e = await Assert.ThrowsAsync<ArgumentException>(() => Agent.Analyze("   ", C, "high", new Fake(Good(), "end_turn").Create));
        Assert.Contains("empty job post", e.Message);
    }

    [Fact]
    public async Task AnUnknownEffortThrows() =>
        await Assert.ThrowsAsync<ArgumentException>(() => Agent.Analyze("post", C, "turbo", new Fake(Good(), "end_turn").Create));
}
