package dev.jobagent;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonSchemaLocalValidation;
import com.anthropic.errors.AnthropicInvalidDataException;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRefusalStopDetails;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.anthropic.models.beta.messages.StructuredMessage;
import com.anthropic.models.beta.messages.StructuredMessageCreateParams;
import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Schema.FitAnalysis;
import java.util.List;
import java.util.Optional;

/** One call to Claude with structured output, then the code checks. */
public final class Agent {
    private Agent() {}

    public static final String MODEL = "claude-opus-5-5";
    public static final List<String> EFFORTS = List.of("low", "medium", "high", "xhigh");

    /** Claude declined the request (stop_reason "refusal"). */
    public static class Refused extends RuntimeException {
        public Refused(String message) {
            super(message);
        }
    }

    /** The analysis, the issues the checks found, and what the call used. */
    public record AnalysisResult(FitAnalysis analysis, List<String> issues, String model, long inputTokens, long outputTokens) {
        /** True when every rule held. */
        public boolean ok() {
            return issues.isEmpty();
        }
    }

    /** Sends one request. The real one calls the API; tests pass a fake. */
    @FunctionalInterface
    public interface Caller {
        StructuredMessage<FitAnalysis> create(StructuredMessageCreateParams<FitAnalysis> params);
    }

    /** A Caller backed by the official SDK client. */
    public static Caller caller(AnthropicClient client) {
        return params -> client.beta().messages().create(params);
    }

    /** Reads credentials from `ant auth login` or ANTHROPIC_API_KEY, like the other SDKs. */
    public static Caller defaultCaller() {
        return caller(AnthropicOkHttpClient.fromEnv());
    }

    /** The request, built in one place so tests can check it without calling the API. */
    public static StructuredMessageCreateParams<FitAnalysis> request(String postText, CandidateFile c, String effort) {
        return MessageCreateParams.builder()
                .model(MODEL)
                .maxTokens(16000L)
                .system(Prompt.systemPrompt(c))
                .addUserMessage(Prompt.userMessage(postText))
                // The SDK derives the JSON schema from the Schema records and parses the answer into them.
                .outputConfig(FitAnalysis.class, BetaOutputConfig.Effort.of(effort), JsonSchemaLocalValidation.YES)
                // If a safety classifier declines, the API retries on a fallback model in the same call.
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01)
                .fallbacksDefault()
                .build();
    }

    /** Analyzes one post. Throws Refused if Claude declines; API errors propagate. */
    public static AnalysisResult analyze(String postText, CandidateFile c, String effort, Caller caller) {
        if (postText.isBlank()) throw new IllegalArgumentException("empty job post");
        if (!EFFORTS.contains(effort)) throw new IllegalArgumentException("invalid effort '" + effort + "'");
        StructuredMessage<FitAnalysis> response = caller.create(request(postText, c, effort));

        String stop = response.stopReason().map(BetaStopReason::asString).orElse("none");
        if (stop.equals("refusal")) {
            throw new Refused(response.stopDetails().flatMap(BetaRefusalStopDetails::explanation).orElse("request declined"));
        }
        Optional<FitAnalysis> parsed = Optional.empty();
        if (!stop.equals("max_tokens")) {
            try {
                parsed = response.content().stream().flatMap(b -> b.text().stream()).map(t -> t.text()).findFirst();
            } catch (AnthropicInvalidDataException e) {
                parsed = Optional.empty();
            }
        }
        FitAnalysis a = parsed.orElseThrow(() -> new IllegalStateException(
                "the answer was cut off or could not be parsed (stop_reason=" + stop + ")"));
        return new AnalysisResult(a, Checks.check(a, c), response.model().asString(),
                response.usage().inputTokens(), response.usage().outputTokens());
    }

    /** Analyzes one post for the default candidate file, at effort "high", with the real API. */
    public static AnalysisResult analyze(String postText) {
        return analyze(postText, Profiles.load(), "high", defaultCaller());
    }
}
