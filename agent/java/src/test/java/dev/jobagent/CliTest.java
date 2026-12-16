package dev.jobagent;

import static dev.jobagent.Helpers.EXAMPLES;
import static dev.jobagent.Helpers.LINKEDIN_EXPORT;
import static dev.jobagent.Helpers.M;
import static dev.jobagent.Helpers.good;
import static dev.jobagent.Helpers.parse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Agent.AnalysisResult;
import dev.jobagent.Candidate.CandidateFile;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CliTest {
    static final String POST = EXAMPLES.resolve("01-engineering-manager.txt").toString();

    record Run(int code, String out) {}

    static AnalysisResult result(JsonNode a, String... issues) {
        return new AnalysisResult(parse(a), List.of(issues), "claude-opus-5-5", 4100, 2300);
    }

    /** Runs the CLI with output captured; the analyzer returns {@code r} without calling the API. */
    static Run run(AnalysisResult r, String... args) {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        PrintStream ps = new PrintStream(buf, true, StandardCharsets.UTF_8);
        int code = new Cli(new Cli.Io(ps, ps, (text, effort) -> r)).run(args);
        return new Run(code, buf.toString(StandardCharsets.UTF_8).replace("\r\n", "\n").stripTrailing());
    }

    @Nested
    class Analyze {
        @Test
        void textReportSameFormatAsPython() {
            Run r = run(result(good()), POST);
            assertEquals(0, r.code());
            assertEquals(String.join("\n",
                    "Engineering Manager, Platform at Northwind Freight: fit PARTIAL",
                    "  Management, delivery and backend stack match. Gaps: React only for maintenance and no Terraform, both nice to have.",
                    "  MATCH  3+ years managing software engineers  [em]",
                    "  MATCH  Node.js / TypeScript backend  [dev]",
                    "  MATCH  AWS (Lambda, API Gateway, RDS)  [skills]",
                    "  GAP    React: Only minor features and maintenance.",
                    "  GAP    Terraform: Not in my experience.",
                    "Checks: all rules held",
                    "Tokens: 4100 in, 2300 out (claude-opus-5-5)"), r.out());
        }

        @Test
        void jsonReport() throws Exception {
            Run r = run(result(good(), "x"), "analyze", POST, "--json");
            assertEquals(1, r.code());
            JsonNode data = M.readTree(r.out());
            assertEquals("partial", data.get("analysis").get("fit").asText());
            assertEquals(1, data.get("analysis").get("draft").get("letter").get("gaps_paragraph").asInt() - 1);
            assertEquals("x", data.get("issues").get(0).asText());
            assertEquals(4100, data.get("usage").get("input_tokens").asInt());
            // The analysis reads back into the same record.
            assertEquals(parse(good()), parse(data.get("analysis")));
        }

        @Test
        void writesTheOfferJsonForCvGenerator(@TempDir Path dir) throws Exception {
            Path file = dir.resolve("offer.json");
            Run r = run(result(good()), POST, "--offer", file.toString());
            assertTrue(r.out().contains("wrote " + file));
            assertEquals(2, M.readTree(Files.readString(file)).get("bullets").get("em").size());
        }

        @Test
        void noPdfsWhenChecksFail() {
            Run r = run(result(good(), "bad"), POST, "--pdf", "/tmp/never");
            assertEquals(1, r.code());
            assertTrue(r.out().contains("No PDFs: fix the issues above first"));
        }

        @Test
        void noPdfsForRejectedPosts() {
            ObjectNode d = good().put("fit", "no");
            d.putArray("hard_filters_failed").add("Hybrid");
            d.putNull("draft");
            assertTrue(run(result(d), POST, "--pdf", "/tmp/never").out().contains("No PDFs: the post failed a hard filter."));
        }

        @Test
        void badUsageExitsWith2() {
            assertEquals(2, run(null, "analyze").code());
            assertEquals(2, run(null, POST, "--effort", "max").code());
            assertEquals(2, run(null, POST, "--colour").code());
            assertEquals(2, run(null).code());
            assertEquals(0, run(null, "--help").code());
        }
    }

    @Nested
    class ProfileCommands {
        @TempDir Path dir;
        Path path;

        @BeforeEach
        void setUp() {
            path = dir.resolve("me.json");
        }

        Run prof(String... args) {
            List<String> all = new ArrayList<>(List.of("profile", "--file", path.toString()));
            all.addAll(List.of(args));
            return run(null, all.toArray(String[]::new));
        }

        @Test
        void buildAProfileFromScratch() {
            assertEquals(0, prof("init", "Alex Sample").code());
            prof("set", "hire_from", "Argentina");
            assertTrue(prof("add-job", "Engineering Manager — Globex", "2021 – 2024", "--key", "em").out().contains("added job 'em'"));
            prof("add-bullet", "em", "Hiring and 1:1s.");
            prof("skill", "Backend", "Node.js, Java");
            prof("lack", "Go", "Kafka");
            prof("limit", "React", "maintenance only");
            CandidateFile c = Profiles.load(path);
            assertEquals(List.of("Hiring and 1:1s."), c.profile.jobs.get(0).bullets);
            assertEquals(List.of("Go", "Kafka"), c.notInProfile);
            assertEquals(List.of(), Profiles.warnings(c));
            String out = prof("show").out();
            assertTrue(out.contains("[em] Engineering Manager — Globex (2021 – 2024)"));
            assertTrue(out.contains("Not in profile: Go, Kafka"));
            assertTrue(prof("show", "--json").out().contains("\"hire_from\": \"Argentina\""));
            assertEquals("valid, no warnings", prof("validate").out());
        }

        @Test
        void editAndRemove() {
            prof("init", "A");
            prof("add-job", "Dev — X", "2020", "--key", "dev", "--intro", "Built things.");
            prof("add-bullet", "dev", "One.");
            prof("add-bullet", "dev", "Two.");
            assertEquals(0, prof("remove-bullet", "dev", "1").code());
            assertEquals(0, prof("edit-job", "dev", "--new-key", "x-dev", "--dates", "2019 – 2020").code());
            CandidateFile c = Profiles.load(path);
            assertEquals("x-dev", c.profile.jobs.get(0).key);
            assertEquals(List.of("Two."), c.profile.jobs.get(0).bullets);
            prof("unlack", "Nothing");
            assertEquals(0, prof("remove-job", "x-dev").code());
            assertTrue(Profiles.load(path).profile.jobs.isEmpty());
        }

        @Test
        void initDoesNotOverwrite() {
            prof("init", "A");
            Run r = prof("init", "B");
            assertEquals(1, r.code());
            assertTrue(r.out().contains("already exists"));
            assertEquals(0, prof("init", "B", "--force").code());
        }

        @Test
        void importTheLinkedInExport() {
            Run r = prof("import-linkedin", LINKEDIN_EXPORT.toString());
            assertEquals(0, r.code());
            assertTrue(r.out().contains("Imported 3 jobs"));
            assertTrue(r.out().contains("not_in_profile is empty"));
            assertEquals("Alex Sample", Profiles.load(path).profile.name);
        }

        @Test
        void dryRunSavesNothing() {
            Run r = prof("import-linkedin", LINKEDIN_EXPORT.toString(), "--dry-run");
            assertTrue(r.out().contains("(dry run: nothing saved)"));
            assertFalse(Files.exists(path));
        }

        @Test
        void errorsExitWith2() {
            prof("init", "A");
            Run r = prof("remove-job", "nope");
            assertEquals(2, r.code());
            assertTrue(r.out().contains("error: no job with key 'nope'"));
            assertEquals(2, prof("add-job", "X", "2020", "--key", "Bad Key").code());
            assertEquals(2, prof("remove-bullet", "x", "first").code());
            assertEquals(2, prof("fly").code());
        }
    }
}
