package dev.jobagent;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import java.util.List;
import java.util.Optional;

/**
 * Structured output the model must return. The SDK derives the JSON schema from these
 * records and parses the answer into them. The shape matches
 * agent/shared/fit_analysis.schema.json (SchemaTest checks it).
 */
public final class Schema {
    private Schema() {}

    // Lowercase constants on purpose: the SDK's schema generator writes enum values from
    // the constant names, and the contract says "yes" / "partial" / "no" and "en" / "es".
    public enum Fit { yes, partial, no }

    public enum Language { en, es }

    public record Match(
            @JsonPropertyDescription("Requirement as written in the post") String requirement,
            @JsonPropertyDescription("What in the profile proves it") String evidence,
            @JsonPropertyDescription("Role key the evidence comes from, or 'skills'") String source) {}

    public record Gap(
            String requirement,
            @JsonPropertyDescription("True if the post lists it as a must-have") boolean mandatory,
            @JsonPropertyDescription("Plain explanation of what is missing") String note) {}

    public record Item(String name, String detail) {}

    public record RoleBullets(
            @JsonPropertyDescription("Role key from the profile") String role,
            @JsonPropertyDescription("Reworded from that role only, most relevant first") List<String> bullets) {}

    public record Letter(
            Language language,
            String company,
            String role,
            List<String> paragraphs,
            @JsonProperty("gaps_paragraph")
            @JsonPropertyDescription("Index of the paragraph that names the gaps, or -1 if there are none")
            long gapsParagraph) {}

    public record Draft(
            String headline,
            @JsonPropertyDescription("1-2 sentences") List<String> summary,
            @JsonPropertyDescription("3-5 items") List<Item> competencies,
            List<RoleBullets> bullets,
            @JsonPropertyDescription("Skill categories, only skills from the profile") List<Item> skills,
            Letter letter) {}

    public record FitAnalysis(
            String company,
            String role,
            @JsonPropertyDescription("Work model and location as the post states them") String location,
            @JsonPropertyDescription("Salary if published, else empty") String salary,
            Fit fit,
            @JsonPropertyDescription("1-2 sentences, names what is missing") String reason,
            @JsonProperty("hard_filters_failed") List<String> hardFiltersFailed,
            List<Match> matches,
            List<Gap> gaps,
            @JsonPropertyDescription("Null when fit is 'no'") Optional<Draft> draft) {}
}
