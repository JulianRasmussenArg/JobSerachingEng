using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Anthropic.Models.Beta.Messages;

namespace JobAgent.Tests;

/// <summary>Shared test data. Fixtures are the Python ones, so every language passes the same cases.</summary>
internal static class Helpers
{
    public static readonly string Shared = Locations.Shared;
    public static readonly string PyFixtures = Path.GetFullPath(Path.Combine(Shared, "..", "python", "tests", "fixtures"));
    public static readonly string Examples = Path.Combine(Shared, "examples");
    public static readonly string LinkedInExport = Path.Combine(PyFixtures, "linkedin_export");
    private static readonly string GoodText = File.ReadAllText(Path.Combine(PyFixtures, "good_analysis.json"));

    /// <summary>A fresh, editable copy of the good analysis fixture.</summary>
    public static JsonObject Good() => JsonNode.Parse(GoodText)!.AsObject();

    public static FitAnalysis Parse(JsonNode n) => n.Deserialize<FitAnalysis>(Agent.Json)!;

    /// <summary>The shared fictional candidate (never the one in JOBAGENT_PROFILE).</summary>
    public static CandidateFile Sample() => Profiles.Load(Path.Combine(Shared, "candidate.json"));

    public static string Example(string name) => File.ReadAllText(Path.Combine(Examples, name));

    /// <summary>A response as the API would send it: the answer as JSON text, or no content when null.</summary>
    public static BetaMessage Message(JsonNode? answer, string stopReason)
    {
        var content = new JsonArray();
        if (answer is not null) content.Add(new JsonObject { ["type"] = "text", ["text"] = answer.ToJsonString(), ["citations"] = null });
        var m = new JsonObject
        {
            ["id"] = "msg_test",
            ["type"] = "message",
            ["role"] = "assistant",
            ["model"] = Agent.Model,
            ["content"] = content,
            ["stop_reason"] = stopReason,
            ["stop_sequence"] = null,
            ["stop_details"] = stopReason == "refusal"
                ? new JsonObject { ["type"] = "refusal", ["category"] = null, ["explanation"] = "declined in test" }
                : null,
            ["container"] = null,
            ["context_management"] = null,
            ["usage"] = new JsonObject { ["input_tokens"] = 1200, ["output_tokens"] = 900 },
        };
        return m.Deserialize<BetaMessage>()!;
    }

    /// <summary>The request body as JSON, the way the SDK sends it.</summary>
    public static JsonObject Body(MessageCreateParams p) =>
        JsonNode.Parse(JsonSerializer.Serialize(p))!["RawBodyData"]!.AsObject();

    /// <summary>Runs python3 with the given code; returns stdout, or null when Python or pydantic is missing.</summary>
    public static string? Python(string code, params string[] args)
    {
        try
        {
            var psi = new ProcessStartInfo("python3") { RedirectStandardOutput = true, RedirectStandardError = true };
            psi.ArgumentList.Add("-c");
            psi.ArgumentList.Add(code);
            foreach (string a in args) psi.ArgumentList.Add(a);
            psi.Environment["JOBAGENT_PROFILE"] = Path.Combine(Shared, "candidate.json");
            psi.StandardOutputEncoding = System.Text.Encoding.UTF8;
            using var p = Process.Start(psi)!;
            string output = p.StandardOutput.ReadToEnd();
            p.StandardError.ReadToEnd();
            p.WaitForExit();
            return p.ExitCode == 0 ? output : null;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            return null;
        }
    }

    /// <summary>A temporary folder, deleted on dispose.</summary>
    public sealed class TempDir : IDisposable
    {
        public string Path { get; } = Directory.CreateTempSubdirectory("jobagent-").FullName;
        public void Dispose() => Directory.Delete(Path, recursive: true);
    }
}
