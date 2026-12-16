using System.Text.Json;
using Anthropic;
using Anthropic.Models.Beta.Messages;

namespace JobAgent;

/// <summary>Claude declined the request (stop_reason "refusal").</summary>
public sealed class RefusedException(string message) : Exception(message);

/// <summary>The analysis, the issues the checks found, and what the call used.</summary>
public sealed record AnalysisResult(FitAnalysis Analysis, List<string> Issues, string Model, long InputTokens, long OutputTokens)
{
    /// <summary>True when every rule held.</summary>
    public bool Ok => Issues.Count == 0;
}

/// <summary>One call to Claude with structured output, then the code checks.</summary>
public static class Agent
{
    public const string Model = "claude-opus-5-5";
    public static readonly IReadOnlyList<string> Efforts = ["low", "medium", "high", "xhigh"];

    /// <summary>Sends one request. The real one calls the API; tests pass a fake.</summary>
    public delegate Task<BetaMessage> Caller(MessageCreateParams request);

    /// <summary>A Caller backed by the official SDK client.</summary>
    public static Caller ForClient(AnthropicClient client) => request => client.Beta.Messages.Create(request);

    /// <summary>Reads credentials from `ant auth login` or ANTHROPIC_API_KEY, like the other SDKs.</summary>
    public static Caller DefaultCaller() => ForClient(new AnthropicClient());

    /// <summary>Strict parsing: required fields must be there and non-nullable ones can't be null.</summary>
    internal static readonly JsonSerializerOptions Json = new() { RespectNullableAnnotations = true };

    /// <summary>The request, built in one place so tests can check it without calling the API.</summary>
    public static MessageCreateParams Request(string postText, CandidateFile c, string effort) => new()
    {
        Model = Model,
        MaxTokens = 16000,
        System = Prompt.SystemPrompt(c),
        Messages = [new BetaUserMessageParam { Content = Prompt.UserMessage(postText) }],
        OutputConfig = new BetaOutputConfig
        {
            Effort = ParseEffort(effort),
            Format = new BetaJsonOutputFormat { Schema = OutputSchema.ForSdk(OutputSchema.FitAnalysis) },
        },
        // If a safety classifier declines, the API retries on a fallback model in the same call.
        Betas = ["server-side-fallback-2026-07-01"],
        Fallbacks = new Default(),
    };

    private static Effort ParseEffort(string effort) => effort switch
    {
        "low" => Effort.Low,
        "medium" => Effort.Medium,
        "high" => Effort.High,
        "xhigh" => Effort.Xhigh,
        _ => throw new ArgumentException($"invalid effort '{effort}'"),
    };

    /// <summary>The JSON text of the first text block, or null.</summary>
    internal static string? AnswerText(BetaMessage m)
    {
        foreach (var block in m.Content)
            if (block.TryPickText(out var text)) return text.Text;
        return null;
    }

    /// <summary>Analyzes one post. Throws RefusedException if Claude declines; API errors propagate.</summary>
    public static async Task<AnalysisResult> Analyze(string postText, CandidateFile? candidate = null, string effort = "high",
        Caller? caller = null)
    {
        if (string.IsNullOrWhiteSpace(postText)) throw new ArgumentException("empty job post");
        if (!Efforts.Contains(effort)) throw new ArgumentException($"invalid effort '{effort}'");
        var c = candidate ?? Profiles.Load();
        var response = await (caller ?? DefaultCaller())(Request(postText, c, effort));

        string stop = response.StopReason?.Raw() ?? "none";
        if (stop == "refusal") throw new RefusedException(response.StopDetails?.Explanation ?? "request declined");
        FitAnalysis? a = null;
        if (stop != "max_tokens" && AnswerText(response) is { } json)
        {
            try
            {
                a = JsonSerializer.Deserialize<FitAnalysis>(json, Json);
            }
            catch (JsonException)
            {
                a = null;
            }
        }
        if (a is null) throw new InvalidOperationException($"the answer was cut off or could not be parsed (stop_reason={stop})");
        return new AnalysisResult(a, Checks.Check(a, c), response.Model.Raw(), response.Usage.InputTokens, response.Usage.OutputTokens);
    }
}
