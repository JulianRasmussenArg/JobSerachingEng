package dev.jobagent;

import static dev.jobagent.Helpers.good;
import static dev.jobagent.Helpers.parse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Candidate.CandidateFile;
import java.util.List;
import java.util.function.Consumer;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class ChecksTest {
    static final CandidateFile C = Helpers.sample();

    static List<String> run(ObjectNode d) {
        return Checks.check(parse(d), C);
    }

    static List<String> withDraft(Consumer<ObjectNode> mutate) {
        ObjectNode d = good();
        mutate.accept((ObjectNode) d.get("draft"));
        return run(d);
    }

    static ObjectNode rejected() {
        ObjectNode d = good().put("fit", "no");
        d.putArray("hard_filters_failed").add("Hybrid");
        return d;
    }

    static ArrayNode arr(ObjectNode d, String... path) {
        var n = d;
        for (int i = 0; i < path.length - 1; i++) n = (ObjectNode) n.get(path[i]);
        return (ArrayNode) n.get(path[path.length - 1]);
    }

    @Test
    void theFixturePassesEveryRule() {
        assertEquals(List.of(), run(good()));
    }

    @Nested
    class HardFilters {
        @Test
        void fitNoNeedsAFailedFilter() {
            ObjectNode d = good().put("fit", "no");
            d.putNull("draft");
            assertTrue(run(d).contains("fit is 'no' but no hard filter is listed"));
        }

        @Test
        void aFailedFilterForcesFitNo() {
            ObjectNode d = good();
            d.putArray("hard_filters_failed").add("Hybrid in Austin");
            assertTrue(run(d).contains("a hard filter failed but fit is 'partial'"));
        }

        @Test
        void noDraftForARejectedPost() {
            assertTrue(run(rejected()).contains("drafted an application for a post that failed a hard filter"));
        }

        @Test
        void aRejectedPostWithoutADraftIsClean() {
            ObjectNode d = rejected();
            d.putNull("draft");
            assertEquals(List.of(), run(d));
        }

        @Test
        void aPassingPostNeedsADraft() {
            ObjectNode d = good();
            d.putNull("draft");
            assertTrue(run(d).contains("no draft for a post that passed the filters"));
        }
    }

    @Nested
    class Citations {
        @Test
        void unknownMatchSource() {
            ObjectNode d = good();
            ((ObjectNode) d.get("matches").get(0)).put("source", "google");
            assertTrue(run(d).stream().anyMatch(i -> i.contains("unknown source 'google'")));
        }

        @Test
        void bulletsForAnUnknownRole() {
            var issues = withDraft(d -> {
                ObjectNode rb = ((ArrayNode) d.get("bullets")).addObject().put("role", "startup");
                rb.putArray("bullets").add("Founded a startup.");
            });
            assertTrue(issues.contains("bullets for unknown role 'startup'"));
        }
    }

    @Nested
    class InventedNumbers {
        @Test
        void aNumberFromAnotherRoleIsFlagged() {
            var issues = withDraft(d -> ((ArrayNode) d.get("bullets").get(1).get("bullets")).add("Managed a team of 10."));
            assertTrue(issues.stream().anyMatch(i -> i.contains("numbers not in that role: 10")));
        }

        @Test
        void anInventedMetricInTheSummary() {
            var issues = withDraft(d -> ((ArrayNode) d.get("summary")).add("Cut costs by 40%."));
            assertTrue(issues.stream().anyMatch(i -> i.contains("summary has numbers not in the profile: 40")));
        }

        @Test
        void numbersFromTheSameRoleAreFine() {
            assertEquals(List.of(), withDraft(d -> ((ArrayNode) d.get("bullets").get(0).get("bullets")).add("Grew the team to 10 engineers.")));
        }
    }

    @Nested
    class ForbiddenTechnologies {
        @Test
        void aSkillNotInTheProfile() {
            var issues = withDraft(d -> ((ArrayNode) d.get("skills")).addObject().put("name", "IaC").put("detail", "Terraform"));
            assertTrue(issues.contains("CV claims 'Terraform', which is not in the profile"));
        }

        @Test
        void goMatchesTheLanguageOnly() {
            assertEquals(List.of(), withDraft(d -> ((ArrayNode) d.get("summary")).add("I like to go deep on Google-scale problems.")));
            assertTrue(withDraft(d -> ((ArrayNode) d.get("summary")).add("Backend services in Go."))
                    .contains("CV claims 'Go', which is not in the profile"));
        }

        @Test
        void cSharpAndDotNet() {
            var issues = withDraft(d -> ((ArrayNode) d.get("competencies")).addObject().put("name", "Backend").put("detail", "C# and .NET"));
            assertTrue(issues.contains("CV claims 'C#', which is not in the profile"));
            assertTrue(issues.contains("CV claims '.NET', which is not in the profile"));
        }
    }

    @Nested
    class CoverLetter {
        @Test
        void gapsNeedAGapsParagraph() {
            assertTrue(withDraft(d -> ((ObjectNode) d.get("letter")).put("gaps_paragraph", -1))
                    .contains("there are gaps but the cover letter has no paragraph naming them"));
        }

        @Test
        void gapsParagraphOutOfRange() {
            assertTrue(withDraft(d -> ((ObjectNode) d.get("letter")).put("gaps_paragraph", 9))
                    .contains("there are gaps but the cover letter has no paragraph naming them"));
        }

        @Test
        void noGapsNoParagraphNeeded() {
            ObjectNode d = good();
            d.putArray("gaps");
            ObjectNode letter = (ObjectNode) d.get("draft").get("letter");
            letter.put("gaps_paragraph", -1);
            ((ArrayNode) letter.get("paragraphs")).remove(2);
            assertEquals(List.of(), run(d));
        }

        @Test
        void aMissingTechnologyOutsideTheGapsParagraph() {
            var issues = withDraft(d -> ((ArrayNode) d.get("letter").get("paragraphs")).set(1, "I automate infrastructure with Terraform."));
            assertTrue(issues.contains("cover letter paragraph 2 mentions 'Terraform' outside the gaps paragraph"));
        }

        @Test
        void aMissingTechnologyInsideTheGapsParagraphIsFine() {
            assertTrue(good().get("draft").get("letter").get("paragraphs").get(2).asText().contains("Terraform"));
            assertEquals(List.of(), run(good()));
        }
    }
}
