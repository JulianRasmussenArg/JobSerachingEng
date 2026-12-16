package dev.jobagent;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Iterator;
import java.util.Map;

/**
 * Writes JSON exactly like Python's {@code json.dumps(data, indent=2, ensure_ascii=False)}.
 *
 * The candidate file is edited by the Python, TypeScript and Java versions alike, so all of
 * them write the same bytes: saving with one never shows up as a diff made by another.
 */
public final class PyJson {
    private PyJson() {}

    public static String write(JsonNode node) {
        StringBuilder sb = new StringBuilder();
        write(node, sb, 0);
        return sb.toString();
    }

    private static void write(JsonNode n, StringBuilder sb, int level) {
        if (n == null || n.isNull() || n.isMissingNode()) {
            sb.append("null");
        } else if (n.isObject()) {
            if (n.isEmpty()) {
                sb.append("{}");
                return;
            }
            sb.append("{\n");
            Iterator<Map.Entry<String, JsonNode>> it = n.fields();
            while (it.hasNext()) {
                Map.Entry<String, JsonNode> e = it.next();
                indent(sb, level + 1);
                string(e.getKey(), sb);
                sb.append(": ");
                write(e.getValue(), sb, level + 1);
                if (it.hasNext()) sb.append(',');
                sb.append('\n');
            }
            indent(sb, level);
            sb.append('}');
        } else if (n.isArray()) {
            if (n.isEmpty()) {
                sb.append("[]");
                return;
            }
            sb.append("[\n");
            for (int i = 0; i < n.size(); i++) {
                indent(sb, level + 1);
                write(n.get(i), sb, level + 1);
                if (i < n.size() - 1) sb.append(',');
                sb.append('\n');
            }
            indent(sb, level);
            sb.append(']');
        } else if (n.isTextual()) {
            string(n.textValue(), sb);
        } else {
            sb.append(n.toString()); // numbers and booleans
        }
    }

    private static void indent(StringBuilder sb, int level) {
        sb.append("  ".repeat(level));
    }

    /** Python escapes only quotes, backslashes and control characters when ensure_ascii=False. */
    static void string(String s, StringBuilder sb) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        sb.append('"');
    }
}
