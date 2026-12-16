package dev.jobagent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PyJsonTest {
    static ObjectNode tricky() {
        ObjectNode o = JsonNodeFactory.instance.objectNode();
        o.put("text", "quote \" backslash \\ tab \t newline \n bell \u0007 ñ — 😀");
        o.putArray("empty");
        o.putObject("none");
        o.putArray("nested").add(1).add(true).addNull().addArray().add("x");
        o.put("n", -1);
        return o;
    }

    @Test
    void matchesPythonJsonDumps() {
        String expected = "{\n  \"text\": \"quote \\\" backslash \\\\ tab \\t newline \\n bell \\u0007 ñ — 😀\",\n"
                + "  \"empty\": [],\n  \"none\": {},\n  \"nested\": [\n    1,\n    true,\n    null,\n    [\n      \"x\"\n    ]\n  ],\n"
                + "  \"n\": -1\n}";
        assertEquals(expected, PyJson.write(tricky()));
    }

    @Test
    void isByteForByteWhatPythonWrites(@TempDir Path dir) throws Exception {
        // Through a file: command-line arguments may lose non-ASCII text on some locales.
        Path in = dir.resolve("in.json");
        Files.writeString(in, tricky().toString(), StandardCharsets.UTF_8);
        String python = Helpers.python(
                "import json, sys; d = json.load(open(sys.argv[1], encoding='utf-8')); "
                        + "sys.stdout.buffer.write(json.dumps(d, indent=2, ensure_ascii=False).encode())",
                in.toString());
        assumeTrue(python != null, "python3 not available");
        assertEquals(python, PyJson.write(tricky()));
    }
}
