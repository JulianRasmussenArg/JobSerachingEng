using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace JobAgent;

/// <summary>
/// Turns the agent's draft into the offer format cv-generator prints to PDF. The PDF builder is
/// Python: write the offer as JSON and print it with
/// <c>python cv-generator/print_offer.py offer.json OUT_DIR</c> (the CLI's --pdf does this).
/// </summary>
public static class Offer
{
    public static JsonObject ToOffer(FitAnalysis a, int number = 1)
    {
        var d = a.Draft ?? throw new ArgumentException("no draft: the post failed a hard filter");
        var l = d.Letter;
        string name = Regex.Replace(a.Company, @"[^\w .-]", "");
        name = name[..Math.Min(40, name.Length)].Trim();

        var bullets = new JsonObject();
        foreach (var rb in d.Bullets) bullets[rb.Role] = Strings(rb.Bullets);
        return new JsonObject
        {
            ["folder"] = $"{number:00} {name}",
            ["company"] = a.Company,
            ["role"] = a.Role,
            ["headline"] = d.Headline,
            ["summary"] = Strings(d.Summary),
            ["comp"] = Pairs(d.Competencies),
            ["bullets"] = bullets,
            ["skills"] = Pairs(d.Skills),
            ["letter"] = new JsonObject
            {
                ["es"] = l.Language == Language.Es,
                ["to"] = l.Company,
                ["re"] = l.Role,
                ["salut"] = l.Company,
                ["paras"] = Strings(l.Paragraphs),
            },
        };
    }

    private static JsonArray Strings(IEnumerable<string> xs) => new(xs.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray());

    private static JsonArray Pairs(IEnumerable<Item> items) =>
        new(items.Select(i => (JsonNode?)new JsonArray(JsonValue.Create(i.Name), JsonValue.Create(i.Detail))).ToArray());
}
