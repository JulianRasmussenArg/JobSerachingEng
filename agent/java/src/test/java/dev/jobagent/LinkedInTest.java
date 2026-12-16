package dev.jobagent;

import static dev.jobagent.Helpers.LINKEDIN_EXPORT;
import static dev.jobagent.Helpers.M;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.anthropic.models.beta.messages.StructuredMessage;
import com.anthropic.models.beta.messages.StructuredMessageCreateParams;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Candidate.Job;
import dev.jobagent.Candidate.Profile;
import dev.jobagent.LinkedIn.Extracted;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LinkedInTest {
    @TempDir Path dir;

    static void check(LinkedIn.Imported imp) {
        Profile p = imp.profile();
        assertEquals("Alex Sample", p.name);
        assertEquals("Springfield, Example Country", p.location);
        assertEquals("alex.sample@example.com", p.email);
        assertEquals("https://example.com/alex", p.linkedin);
        assertEquals(List.of("acme-consulting-solution", "globex-software-engineer", "initech-senior-software"),
                p.jobs.stream().map(j -> j.key).toList());
        Job acme = p.jobs.get(0);
        assertEquals("Solution Lead — Acme Consulting", acme.title);
        assertEquals("Jan 2024 – Present", acme.dates);
        assertEquals("Own the technical strategy and delivery of client solutions.", acme.intro);
        assertEquals(List.of("Lead a team of 10 from planning through release.", "Set standards for code review, CI/CD and automated testing."),
                acme.bullets);
        assertNull(p.jobs.get(1).intro);
        assertEquals("Hiring, 1:1s, feedback and career growth.", p.jobs.get(1).bullets.get(0));
        assertEquals(List.of(), p.jobs.get(2).bullets);
        assertEquals(List.of("B.Sc. in Computer Science, Example University — 2014"), p.education);
        assertEquals(List.of("Example Cloud Practitioner — Example Vendor, Mar 2022"), p.certifications);
        assertEquals(List.of("English", "Native or bilingual proficiency"), p.languages.get(0));
        assertEquals(Map.of("From LinkedIn", "Node.js, TypeScript, Engineering Management"), imp.skills());
    }

    @Nested
    class DataExport {
        @Test
        void fromTheUnzippedFolder() {
            check(LinkedIn.fromExport(LINKEDIN_EXPORT));
        }

        @Test
        void fromAZipWithASubfolder() throws Exception {
            Path zip = dir.resolve("Basic_LinkedInDataExport.zip");
            try (OutputStream out = Files.newOutputStream(zip); ZipOutputStream z = new ZipOutputStream(out);
                    Stream<Path> files = Files.list(LINKEDIN_EXPORT)) {
                for (Path f : files.sorted().toList()) {
                    z.putNextEntry(new ZipEntry("export/" + f.getFileName()));
                    z.write(Files.readAllBytes(f));
                    z.closeEntry();
                }
            }
            check(LinkedIn.fromExport(zip));
        }

        @Test
        void missingFilesGiveAnEmptyProfile() {
            var r = LinkedIn.fromExport(dir);
            assertEquals("Unnamed", r.profile().name);
            assertEquals(List.of(), r.profile().jobs);
            assertEquals(Map.of(), r.skills());
        }

        @Test
        void notAZipOrAFolder() {
            var e = assertThrows(IllegalArgumentException.class, () -> LinkedIn.fromExport(LINKEDIN_EXPORT.resolve("Skills.csv")));
            assertTrue(e.getMessage().contains("expected the LinkedIn export"));
        }
    }

    @Nested
    class Parsing {
        @Test
        void aDescriptionWithMixedLines() {
            var d = LinkedIn.splitDescription("Led the platform team.\n1) Cut deploy time.\n* Hired 4 engineers.\nPlain line.");
            assertEquals("Led the platform team.", d.intro());
            assertEquals(List.of("Cut deploy time.", "Hired 4 engineers.", "Plain line."), d.bullets());
        }

        @Test
        void csvWithQuotesDoubledQuotesAndLineBreaks() {
            assertEquals(List.of(List.of("a", "b, c", "say \"hi\"\nthere"), List.of("1", "2", "3")),
                    LinkedIn.parseCsv("a,\"b, c\",\"say \"\"hi\"\"\nthere\"\r\n1,2,3"));
        }
    }

    @Nested
    class ProfilePdf {
        static JsonNode out() throws Exception {
            return M.readTree("""
                    {"name": "Alex Sample", "location": "Springfield", "email": "", "linkedin": "https://www.linkedin.com/in/example",
                     "jobs": [{"key": "Bad Key!", "title": "Solution Lead — Acme", "dates": "2024 – Present", "intro": "", "bullets": ["A."]},
                              {"key": "bad-key", "title": "EM — Globex", "dates": "2021 – 2023", "intro": "Managed teams.", "bullets": []}],
                     "education": ["B.Sc."], "certifications": [], "languages": [{"name": "English", "level": "Native"}],
                     "skills": "Node.js, TypeScript"}""");
        }

        @Test
        void sendsThePdfAndReKeysTheJobs() throws Exception {
            Path pdf = dir.resolve("Profile.pdf");
            Files.writeString(pdf, "%PDF-1.4 fake");
            JsonNode answer = out();
            List<StructuredMessageCreateParams<Extracted>> calls = new ArrayList<>();
            var r = LinkedIn.fromPdf(pdf, p -> {
                calls.add(p);
                return Helpers.message(Extracted.class, answer, "end_turn");
            });
            JsonNode body = M.valueToTree(calls.get(0).rawParams()._body());
            assertEquals("claude-opus-5-5", body.get("model").asText());
            JsonNode doc = body.get("messages").get(0).get("content").get(0);
            assertEquals("application/pdf", doc.get("source").get("media_type").asText());
            assertEquals("low", body.get("output_config").get("effort").asText());
            assertEquals(List.of("bad-key", "bad-key-2"), r.profile().jobs.stream().map(j -> j.key).toList());
            assertNull(r.profile().jobs.get(0).intro);
            assertEquals(List.of(List.of("English", "Native")), r.profile().languages);
            assertEquals(Map.of("From LinkedIn", "Node.js, TypeScript"), r.skills());
        }

        @Test
        void aFailureThrows() throws Exception {
            Path pdf = dir.resolve("Profile.pdf");
            Files.writeString(pdf, "%PDF-1.4 fake");
            StructuredMessage<Extracted> refused = Helpers.message(Extracted.class, null, "refusal");
            var e = assertThrows(IllegalStateException.class, () -> LinkedIn.fromPdf(pdf, p -> refused));
            assertTrue(e.getMessage().contains("could not read the profile PDF"));
        }
    }

    @Test
    void anExportWithANotesBlock() throws Exception {
        Files.writeString(dir.resolve("Skills.csv"), "Notes:\n\"Some text\"\n\nName\nJava\nSQL\n");
        assertEquals(Map.of("From LinkedIn", "Java, SQL"), LinkedIn.fromExport(dir).skills());
        ObjectNode unused = M.createObjectNode();
        assertTrue(unused.isEmpty());
    }
}
