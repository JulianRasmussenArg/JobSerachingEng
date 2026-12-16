package dev.jobagent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Candidate.Job;
import dev.jobagent.Candidate.Profile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProfilesTest {
    @TempDir Path dir;
    Path path;
    CandidateFile c;

    @BeforeEach
    void copySample() throws Exception {
        path = dir.resolve("candidate.json");
        Files.copy(Helpers.SHARED.resolve("candidate.json"), path);
        c = Profiles.load(path);
    }

    static List<String> keys(CandidateFile c) {
        return c.profile.jobs.stream().map(j -> j.key).toList();
    }

    @Nested
    class LoadAndSave {
        @Test
        void theSharedSampleIsValidAndHasNoWarnings() {
            assertEquals(List.of("current", "em", "dev"), keys(c));
            assertEquals(List.of(), Profiles.warnings(c));
        }

        @Test
        void aRoundTripWritesExactlyTheSameFileAsPython() throws Exception {
            String before = Files.readString(path, StandardCharsets.UTF_8);
            Profiles.save(c, path);
            assertEquals(before, Files.readString(path, StandardCharsets.UTF_8));
            assertFalse(Files.exists(dir.resolve("candidate.json.tmp")));
        }

        @Test
        void duplicateKeysAreRejected() {
            c.profile.jobs.get(1).key = "current";
            var e = assertThrows(ProfileException.class, () -> Profiles.validate(c));
            assertTrue(e.getMessage().contains("duplicate job keys: current"));
        }

        @Test
        void aBadKeyIsRejected() {
            c.profile.jobs.get(0).key = "Has Spaces";
            assertThrows(ProfileException.class, () -> Profiles.save(c, path));
        }

        @Test
        void missingFieldsGetDefaultsAndUnknownOnesAreIgnored() {
            CandidateFile m = Profiles.parse("{\"profile\": {\"name\": \"A\"}, \"extra\": 1}");
            assertEquals("", m.profile.email);
            assertEquals("100% remote", m.criteria.workModel);
            assertEquals("{\n  \"profile\": {\n    \"name\": \"A\",", Profiles.toJson(m).substring(0, 33));
        }

        @Test
        void aFileWithoutNameIsRejected() {
            var e = assertThrows(ProfileException.class, () -> Profiles.parse("{\"profile\": {}}"));
            assertTrue(e.getMessage().contains("profile.name: field required"));
        }
    }

    @Nested
    class Edits {
        @Test
        void setProfileAndCriteriaFields() {
            Profiles.setField(c, "location", "Tandil, Argentina");
            Profiles.setField(c, "hire_from", "Uruguay");
            Profiles.setField(c, "target_roles", "EM, Tech Lead , ");
            assertEquals("Tandil, Argentina", c.profile.location);
            assertEquals("Uruguay", c.criteria.hireFrom);
            assertEquals(List.of("EM", "Tech Lead"), c.criteria.targetRoles);
            assertThrows(ProfileException.class, () -> Profiles.setField(c, "salary", "1"));
        }

        @Test
        void addJobGeneratesAUniqueKeyAndGoesOnTop() {
            String k1 = Profiles.addJob(c, "Staff Engineer — Hooli", "2025 – Present", null, null, false);
            String k2 = Profiles.addJob(c, "Staff Engineer — Hooli", "2019", null, null, false);
            assertEquals(List.of("staff-engineer-hooli", "staff-engineer-hooli-2"), List.of(k1, k2));
            assertEquals(k2, c.profile.jobs.get(0).key);
            Profiles.addJob(c, "Intern — X", "2010", "intern", null, true);
            assertEquals("intern", c.profile.jobs.get(c.profile.jobs.size() - 1).key);
            var e = assertThrows(ProfileException.class, () -> Profiles.addJob(c, "Again", "2010", "intern", null, false));
            assertTrue(e.getMessage().contains("already exists"));
        }

        @Test
        void editAndRenameAJob() {
            Profiles.updateJob(c, "dev", null, "2014 – 2021", null, "initech");
            Job j = c.profile.jobs.get(2);
            assertEquals("initech", j.key);
            assertEquals("2014 – 2021", j.dates);
            assertTrue(assertThrows(ProfileException.class, () -> Profiles.updateJob(c, "initech", null, null, null, "em"))
                    .getMessage().contains("already exists"));
            assertTrue(assertThrows(ProfileException.class, () -> Profiles.updateJob(c, "nope", "x", null, null, null))
                    .getMessage().contains("no job with key 'nope'"));
            Profiles.updateJob(c, "initech", null, null, "", null);
            assertEquals(null, j.intro);
        }

        @Test
        void bullets() {
            Profiles.addBullet(c, "dev", "Wrote the payments API.");
            List<String> b = c.profile.jobs.get(2).bullets;
            assertEquals("Wrote the payments API.", b.get(b.size() - 1));
            Profiles.removeBullet(c, "dev", 1);
            assertFalse(b.contains("Built REST APIs and integrations in Node.js and Java."));
            assertTrue(assertThrows(ProfileException.class, () -> Profiles.removeBullet(c, "dev", 99))
                    .getMessage().contains("has 2 bullets"));
        }

        @Test
        void removeAJob() {
            Profiles.removeJob(c, "dev");
            assertEquals(List.of("current", "em"), keys(c));
        }

        @Test
        void skillsLacksAndLimits() {
            Profiles.setSkill(c, "Mobile", "Flutter");
            Profiles.lack(c, "Elixir");
            Profiles.lack(c, "Elixir");
            Profiles.limit(c, "Vue", "read-only");
            assertEquals("Flutter", c.skills.get("Mobile"));
            assertEquals(1, c.notInProfile.stream().filter("Elixir"::equals).count());
            assertEquals("read-only", c.limited.get("Vue"));
            Profiles.setSkill(c, "Mobile", "");
            Profiles.unlack(c, "Elixir");
            Profiles.limit(c, "Vue", "");
            assertFalse(c.skills.containsKey("Mobile") || c.notInProfile.contains("Elixir") || c.limited.containsKey("Vue"));
        }

        @Test
        void slugs() {
            assertEquals("acme-consulting-solution", Profiles.slug("Acme Consulting Solution Lead"));
            assertEquals("job", Profiles.slug("—"));
            assertEquals("x-2", Profiles.slug("X", List.of("x")));
        }
    }

    @Nested
    class Warnings {
        @Test
        void anEmptyProfileWarnsAboutEverythingMissing() {
            List<String> w = Profiles.warnings(Profiles.newCandidate("Someone"));
            for (String s : List.of("no jobs", "not_in_profile is empty", "hire_from is empty"))
                assertTrue(w.stream().anyMatch(x -> x.contains(s)), s);
        }

        @Test
        void aContradictionBetweenSkillsAndLacks() {
            Profiles.setSkill(c, "IaC", "Terraform");
            assertTrue(Profiles.warnings(c).contains("'Terraform' is both in skills and in not_in_profile"));
        }

        @Test
        void aJobWithNothingToCite() {
            Profiles.addJob(c, "Advisor — Y", "2025", "advisor", null, false);
            assertTrue(Profiles.warnings(c).contains("job 'advisor' has no intro or bullets: the agent can't cite anything from it"));
        }
    }

    @Nested
    class MergeAnImport {
        @Test
        void replacesTheHistoryAndKeepsWhatLinkedInCantKnow() {
            Profile imported = new Profile("Alex Sample");
            imported.jobs.add(new Job("new", "T — C", "2025", null, List.of()));
            CandidateFile m = Profiles.mergeImported(c, imported, Map.of("From LinkedIn", "Node.js", "Backend", "ignored"));
            assertEquals(List.of("new"), keys(m));
            assertEquals(c.profile.email, m.profile.email);
            assertEquals(c.notInProfile, m.notInProfile);
            assertEquals(c.limited, m.limited);
            assertEquals(c.criteria, m.criteria);
            assertEquals(c.skills.get("Backend"), m.skills.get("Backend"));
            assertEquals("Node.js", m.skills.get("From LinkedIn"));
        }

        @Test
        void aFirstImportWithoutAFile() {
            CandidateFile m = Profiles.mergeImported(null, new Profile("A"), Map.of("From LinkedIn", "X"));
            assertEquals(Map.of("From LinkedIn", "X"), m.skills);
        }
    }
}
