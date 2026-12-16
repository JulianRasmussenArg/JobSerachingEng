using System.Text.Json.Nodes;

namespace JobAgent.Tests;

public class PyJsonTests
{
    private static JsonObject Tricky() => new()
    {
        ["text"] = "quote \" backslash \\ tab \t newline \n bell \u0007 ñ — 😀",
        ["empty"] = new JsonArray(),
        ["none"] = new JsonObject(),
        ["nested"] = new JsonArray(1, true, null, new JsonArray("x")),
        ["n"] = -1,
    };

    [Fact]
    public void MatchesPythonJsonDumps()
    {
        const string expected = "{\n  \"text\": \"quote \\\" backslash \\\\ tab \\t newline \\n bell \\u0007 ñ — 😀\",\n"
            + "  \"empty\": [],\n  \"none\": {},\n  \"nested\": [\n    1,\n    true,\n    null,\n    [\n      \"x\"\n    ]\n  ],\n"
            + "  \"n\": -1\n}";
        Assert.Equal(expected, PyJson.Write(Tricky()));
    }

    [Fact]
    public void IsByteForByteWhatPythonWrites()
    {
        using var dir = new Helpers.TempDir();
        string input = Path.Combine(dir.Path, "in.json");
        File.WriteAllText(input, Tricky().ToJsonString());
        string? python = Helpers.Python(
            "import json, sys; d = json.load(open(sys.argv[1], encoding='utf-8')); "
            + "sys.stdout.buffer.write(json.dumps(d, indent=2, ensure_ascii=False).encode())", input);
        Assert.SkipWhen(python is null, "python3 not available");
        Assert.Equal(python, PyJson.Write(Tricky()));
    }
}
