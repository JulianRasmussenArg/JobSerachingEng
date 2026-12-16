using System.Text.Json;
using System.Text.Json.Nodes;

namespace JobAgent;

/// <summary>
/// The structured-output schema sent to the API: agent/shared/fit_analysis.schema.json, the
/// contract every implementation shares, made strict the way the Python SDK does it. Every
/// object gets <c>additionalProperties: false</c>, and titles (documentation only) are dropped.
/// The C# SDK takes the schema as JSON, so the contract file is sent as is rather than
/// re-described in code.
/// </summary>
public static class OutputSchema
{
    public static readonly JsonObject FitAnalysis = Strict(Read("fit_analysis.schema.json"));

    public static JsonObject Read(string name) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(Locations.Shared, name)))!.AsObject();

    /// <summary>A copy of <paramref name="schema"/> with additionalProperties false on objects and no titles.</summary>
    public static JsonObject Strict(JsonObject schema)
    {
        var copy = schema.DeepClone().AsObject();
        Walk(copy);
        return copy;
    }

    private static void Walk(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject o:
                o.Remove("title");
                if (o["type"] is JsonValue t && t.GetValueKind() == JsonValueKind.String && t.GetValue<string>() == "object")
                    o["additionalProperties"] = false;
                foreach (var (key, value) in o.ToList())
                {
                    // Inside "properties" and "$defs" the keys are names, not keywords: recurse into each value.
                    if (key is "properties" or "$defs" && value is JsonObject named)
                        foreach (var (_, v) in named) Walk(v);
                    else
                        Walk(value);
                }
                break;
            case JsonArray a:
                foreach (var v in a) Walk(v);
                break;
        }
    }

    /// <summary>The schema as the SDK takes it: top-level keys mapped to JSON values.</summary>
    public static Dictionary<string, JsonElement> ForSdk(JsonObject schema) =>
        schema.ToDictionary(kv => kv.Key, kv => JsonSerializer.SerializeToElement(kv.Value));
}
