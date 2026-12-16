using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace JobAgent;

/// <summary>
/// Writes JSON exactly like Python's <c>json.dumps(data, indent=2, ensure_ascii=False)</c>.
/// The candidate file is edited by the Python, TypeScript, Java and C# versions alike, so all
/// of them write the same bytes: saving with one never shows up as a diff made by another.
/// </summary>
public static class PyJson
{
    public static string Write(JsonNode? node)
    {
        var sb = new StringBuilder();
        Write(node, sb, 0);
        return sb.ToString();
    }

    private static void Write(JsonNode? n, StringBuilder sb, int level)
    {
        switch (n)
        {
            case null:
                sb.Append("null");
                break;
            case JsonObject o:
                if (o.Count == 0) { sb.Append("{}"); return; }
                sb.Append("{\n");
                int i = 0;
                foreach (var (key, value) in o)
                {
                    Indent(sb, level + 1);
                    String(key, sb);
                    sb.Append(": ");
                    Write(value, sb, level + 1);
                    if (++i < o.Count) sb.Append(',');
                    sb.Append('\n');
                }
                Indent(sb, level);
                sb.Append('}');
                break;
            case JsonArray a:
                if (a.Count == 0) { sb.Append("[]"); return; }
                sb.Append("[\n");
                for (int k = 0; k < a.Count; k++)
                {
                    Indent(sb, level + 1);
                    Write(a[k], sb, level + 1);
                    if (k < a.Count - 1) sb.Append(',');
                    sb.Append('\n');
                }
                Indent(sb, level);
                sb.Append(']');
                break;
            case JsonValue v when v.GetValueKind() == JsonValueKind.String:
                String(v.GetValue<string>(), sb);
                break;
            default:
                sb.Append(n.ToJsonString()); // numbers, booleans, null
                break;
        }
    }

    private static void Indent(StringBuilder sb, int level) => sb.Append(' ', 2 * level);

    /// <summary>Python escapes only quotes, backslashes and control characters when ensure_ascii=False.</summary>
    internal static void String(string s, StringBuilder sb)
    {
        sb.Append('"');
        foreach (char c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
    }
}
