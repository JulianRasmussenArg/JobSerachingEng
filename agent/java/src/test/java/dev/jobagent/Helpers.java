package dev.jobagent;

import com.anthropic.core.ObjectMappers;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.StructuredMessage;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Schema.FitAnalysis;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/** Shared test data. Fixtures are the Python ones, so every language passes the same cases. */
final class Helpers {
    private Helpers() {}

    static final Path SHARED = Locations.SHARED;
    static final Path PY_FIXTURES = SHARED.resolve("../python/tests/fixtures").normalize();
    static final Path EXAMPLES = SHARED.resolve("examples");
    static final Path LINKEDIN_EXPORT = PY_FIXTURES.resolve("linkedin_export");
    static final ObjectMapper M = ObjectMappers.jsonMapper();
    private static final JsonNode GOOD = readJson(PY_FIXTURES.resolve("good_analysis.json"));

    static JsonNode readJson(Path p) {
        try {
            return M.readTree(Files.readString(p, StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** A fresh, editable copy of the good analysis fixture. */
    static ObjectNode good() {
        return (ObjectNode) GOOD.deepCopy();
    }

    static FitAnalysis parse(JsonNode n) {
        try {
            return M.treeToValue(n, FitAnalysis.class);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The shared fictional candidate (never the one in JOBAGENT_PROFILE). */
    static CandidateFile sample() {
        return Profiles.load(SHARED.resolve("candidate.json"));
    }

    static String example(String name) {
        try {
            return Files.readString(EXAMPLES.resolve(name), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** A response as the API would send it: the answer as JSON text, or no content when null. */
    static <T> StructuredMessage<T> message(Class<T> type, JsonNode answer, String stopReason) {
        ObjectNode m = M.createObjectNode();
        m.put("id", "msg_test").put("type", "message").put("role", "assistant").put("model", Agent.MODEL);
        var content = m.putArray("content");
        if (answer != null) content.addObject().put("type", "text").put("text", answer.toString());
        m.put("stop_reason", stopReason);
        m.putNull("stop_sequence");
        if (stopReason.equals("refusal")) m.putObject("stop_details").put("type", "refusal").put("explanation", "declined in test");
        else m.putNull("stop_details");
        m.putNull("container");
        m.putNull("context_management");
        m.putObject("usage").put("input_tokens", 1200).put("output_tokens", 900);
        try {
            return new StructuredMessage<>(type, M.treeToValue(m, BetaMessage.class));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Runs python3 with the given code; returns stdout, or null when Python or pydantic is missing. */
    static String python(String code, String... args) {
        try {
            var cmd = new java.util.ArrayList<String>(java.util.List.of("python3", "-c", code));
            cmd.addAll(java.util.List.of(args));
            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.environment().put("JOBAGENT_PROFILE", SHARED.resolve("candidate.json").toString());
            Process p = pb.start();
            String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            p.getErrorStream().readAllBytes();
            return p.waitFor() == 0 ? out : null;
        } catch (IOException e) {
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }
}
