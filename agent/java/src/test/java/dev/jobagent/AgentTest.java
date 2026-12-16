package dev.jobagent;

import static dev.jobagent.Helpers.M;
import static dev.jobagent.Helpers.good;
import static dev.jobagent.Helpers.message;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.anthropic.models.beta.messages.StructuredMessageCreateParams;
import com.fasterxml.jackson.databind.JsonNode;
import dev.jobagent.Agent.AnalysisResult;
import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Schema.FitAnalysis;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class AgentTest {
    static final CandidateFile C = Helpers.sample();

    /** Stands in for the API: records each request, returns a canned answer. */
    static final class Fake implements Agent.Caller {
        final List<StructuredMessageCreateParams<FitAnalysis>> calls = new ArrayList<>();
        final JsonNode answer;
        final String stop;

        Fake(JsonNode answer, String stop) {
            this.answer = answer;
            this.stop = stop;
        }

        @Override
        public com.anthropic.models.beta.messages.StructuredMessage<FitAnalysis> create(StructuredMessageCreateParams<FitAnalysis> p) {
            calls.add(p);
            return message(FitAnalysis.class, answer, stop);
        }
    }

    @Test
    void returnsTheAnalysisTheIssuesAndTokenUsage() {
        AnalysisResult r = Agent.analyze(Helpers.example("01-engineering-manager.txt"), C, "high", new Fake(good(), "end_turn"));
        assertTrue(r.ok());
        assertEquals("Northwind Freight", r.analysis().company());
        assertEquals(List.of(1200L, 900L), List.of(r.inputTokens(), r.outputTokens()));
        assertEquals("claude-opus-5-5", r.model());
    }

    @Test
    void requestShape() throws Exception {
        Fake fake = new Fake(good(), "end_turn");
        Agent.analyze("A post long enough to analyze.", C, "medium", fake);
        var raw = fake.calls.get(0).rawParams();
        JsonNode body = M.valueToTree(raw._body());
        assertEquals("claude-opus-5-5", body.get("model").asText());
        assertEquals(16000, body.get("max_tokens").asInt());
        assertEquals("medium", body.get("output_config").get("effort").asText());
        assertEquals("json_schema", body.get("output_config").get("format").get("type").asText());
        assertEquals("default", body.get("fallbacks").asText());
        assertTrue(body.get("system").asText().contains("Never invent"));
        assertTrue(body.get("messages").get(0).get("content").asText().contains("A post long enough"));
        // The SDK adds its own structured-outputs beta next to ours.
        assertTrue(String.join(",", raw._headers().values("anthropic-beta")).contains("server-side-fallback-2026-07-01"));
    }

    @Test
    void issuesAreReportedNotThrown() {
        var answer = good();
        answer.putArray("hard_filters_failed").add("Hybrid");
        AnalysisResult r = Agent.analyze("post", C, "high", new Fake(answer, "end_turn"));
        assertFalse(r.ok());
        assertFalse(r.issues().isEmpty());
    }

    @Test
    void aRefusalThrowsRefused() {
        var e = assertThrows(Agent.Refused.class, () -> Agent.analyze("post", C, "high", new Fake(null, "refusal")));
        assertEquals("declined in test", e.getMessage());
    }

    @Test
    void aTruncatedAnswerThrows() {
        var e = assertThrows(IllegalStateException.class, () -> Agent.analyze("post", C, "high", new Fake(good(), "max_tokens")));
        assertTrue(e.getMessage().contains("cut off"));
    }

    @Test
    void anAnswerThatIsNotTheSchemaThrows() {
        var bad = M.createObjectNode().put("company", "only this");
        assertThrows(RuntimeException.class, () -> Agent.analyze("post", C, "high", new Fake(bad, "end_turn")));
    }

    @Test
    void anEmptyPostThrows() {
        var e = assertThrows(IllegalArgumentException.class, () -> Agent.analyze("   ", C, "high", new Fake(good(), "end_turn")));
        assertTrue(e.getMessage().contains("empty job post"));
    }

    @Test
    void anUnknownEffortThrows() {
        assertThrows(IllegalArgumentException.class, () -> Agent.analyze("post", C, "turbo", new Fake(good(), "end_turn")));
    }
}
