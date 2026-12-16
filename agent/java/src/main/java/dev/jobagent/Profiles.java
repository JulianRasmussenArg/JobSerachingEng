package dev.jobagent;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Candidate.Job;
import dev.jobagent.Candidate.Profile;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Create, validate and edit the candidate file. Same format and rules as
 * agent/python/jobagent/profile.py.
 *
 * Every function except load/save is data in, data out, so a web API can reuse them.
 */
public final class Profiles {
    private Profiles() {}

    public static final Pattern KEY_PATTERN = Pattern.compile("[a-z0-9][a-z0-9-]{0,30}");
    public static final List<String> PROFILE_FIELDS = List.of("name", "location", "email", "phone", "linkedin");
    public static final List<String> CRITERIA_FIELDS = List.of("work_model", "hire_from", "salary_rule");

    /** The project's JSON mapper: unknown fields ignored, Optional supported (for the analysis records). */
    static final ObjectMapper JSON = new ObjectMapper()
            .registerModule(new com.fasterxml.jackson.datatype.jdk8.Jdk8Module())
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);

    // ---------- load / save ----------

    /** Parses and validates a candidate file. Unknown fields are ignored, as in the Python version. */
    public static CandidateFile parse(String json) {
        CandidateFile c;
        try {
            c = JSON.readValue(json, CandidateFile.class);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new ProfileException("not a valid candidate file: " + e.getOriginalMessage(), e);
        }
        return validate(c);
    }

    public static CandidateFile load(Path path) {
        try {
            return parse(Files.readString(path, StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static CandidateFile load() {
        return load(Locations.defaultProfile());
    }

    /** The file as Python writes it: 2-space JSON, no null fields, trailing newline. */
    public static String toJson(CandidateFile c) {
        validate(c); // never write an invalid file
        ObjectNode data = JSON.valueToTree(c);
        if (c.comment == null || c.comment.isEmpty()) data.remove("_comment");
        return PyJson.write(data) + "\n";
    }

    /** Validates, then writes atomically (a temporary file renamed over the old one). */
    public static void save(CandidateFile c, Path path) {
        String text = toJson(c);
        Path tmp = path.resolveSibling(path.getFileName() + ".tmp");
        try {
            Files.writeString(tmp, text, StandardCharsets.UTF_8);
            Files.move(tmp, path, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static CandidateFile newCandidate(String name) {
        return validate(new CandidateFile(new Profile(name)));
    }

    /** Checks the rules a file must hold. Returns the same object, or throws ProfileException. */
    public static CandidateFile validate(CandidateFile c) {
        List<String> errors = new ArrayList<>();
        Profile p = c.profile;
        if (p == null) {
            errors.add("profile: field required");
        } else {
            if (p.name == null) errors.add("profile.name: field required");
            for (String f : PROFILE_FIELDS) if (!"name".equals(f) && profileField(p, f) == null) setProfileField(p, f, "");
            if (p.jobs == null) p.jobs = new ArrayList<>();
            if (p.education == null) p.education = new ArrayList<>();
            if (p.certifications == null) p.certifications = new ArrayList<>();
            if (p.languages == null) p.languages = new ArrayList<>();
            List<String> keys = new ArrayList<>();
            for (int i = 0; i < p.jobs.size(); i++) {
                Job j = p.jobs.get(i);
                String where = "profile.jobs." + i;
                if (j.key == null) errors.add(where + ".key: field required");
                else if (!KEY_PATTERN.matcher(j.key).matches())
                    errors.add(where + ".key: job key must be lowercase letters, digits or '-', up to 31 chars");
                if (j.title == null) errors.add(where + ".title: field required");
                if (j.dates == null) errors.add(where + ".dates: field required");
                if (j.bullets == null) j.bullets = new ArrayList<>();
                keys.add(j.key);
            }
            Set<String> seen = new HashSet<>();
            Set<String> dup = new TreeSet<>();
            for (String k : keys) if (k != null && !seen.add(k)) dup.add(k);
            if (!dup.isEmpty()) errors.add("profile: duplicate job keys: " + String.join(", ", dup));
            for (int i = 0; i < p.languages.size(); i++) {
                List<String> l = p.languages.get(i);
                if (l == null || l.size() != 2 || l.stream().anyMatch(java.util.Objects::isNull))
                    errors.add("profile.languages." + i + ": expected [language, level]");
            }
        }
        if (c.skills == null) c.skills = new LinkedHashMap<>();
        if (c.notInProfile == null) c.notInProfile = new ArrayList<>();
        if (c.limited == null) c.limited = new LinkedHashMap<>();
        if (c.criteria == null) c.criteria = new Candidate.Criteria();
        if (!errors.isEmpty()) throw new ProfileException(String.join("; ", errors));
        return c;
    }

    /** Things that are valid but will make the agent worse. Shown after every change. */
    public static List<String> warnings(CandidateFile c) {
        List<String> w = new ArrayList<>();
        if (c.profile.jobs.isEmpty()) w.add("no jobs yet: the agent has no experience to cite");
        for (Job j : c.profile.jobs)
            if (j.bullets.isEmpty() && (j.intro == null || j.intro.isEmpty()))
                w.add("job '" + j.key + "' has no intro or bullets: the agent can't cite anything from it");
        if (c.skills.isEmpty()) w.add("no skills: add them with 'profile skill CATEGORY \"A, B, C\"'");
        if (c.notInProfile.isEmpty())
            w.add("not_in_profile is empty: list the technologies you lack so the agent never claims them");
        if (c.criteria.hireFrom == null || c.criteria.hireFrom.isEmpty())
            w.add("criteria.hire_from is empty: the remote filter needs your country");
        for (String t : c.notInProfile) {
            Pattern rx = Checks.termPattern(t);
            if (c.skills.values().stream().anyMatch(v -> rx.matcher(v).find()))
                w.add("'" + t + "' is both in skills and in not_in_profile");
        }
        return w;
    }

    // ---------- edits ----------

    /** A job key from free text: lowercase, dashes, up to 24 chars, made unique against {@code taken}. */
    public static String slug(String text, Collection<String> taken) {
        String base = text.toLowerCase().replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (base.length() > 24) base = base.substring(0, 24);
        base = base.replaceAll("^-+|-+$", "");
        if (base.isEmpty()) base = "job";
        String key = base;
        for (int n = 2; taken.contains(key); n++) key = base + "-" + n;
        return key;
    }

    public static String slug(String text) {
        return slug(text, Set.of());
    }

    static Job job(CandidateFile c, String key) {
        for (Job j : c.profile.jobs) if (j.key.equals(key)) return j;
        String have = c.profile.jobs.stream().map(j -> j.key).collect(Collectors.joining(", "));
        throw new ProfileException("no job with key '" + key + "' (have: " + (have.isEmpty() ? "none" : have) + ")");
    }

    private static Set<String> keys(CandidateFile c) {
        return c.profile.jobs.stream().map(j -> j.key).collect(Collectors.toSet());
    }

    private static String profileField(Profile p, String f) {
        return switch (f) {
            case "name" -> p.name;
            case "location" -> p.location;
            case "email" -> p.email;
            case "phone" -> p.phone;
            case "linkedin" -> p.linkedin;
            default -> throw new IllegalArgumentException(f);
        };
    }

    private static void setProfileField(Profile p, String f, String v) {
        switch (f) {
            case "name" -> p.name = v;
            case "location" -> p.location = v;
            case "email" -> p.email = v;
            case "phone" -> p.phone = v;
            case "linkedin" -> p.linkedin = v;
            default -> throw new IllegalArgumentException(f);
        }
    }

    /** Sets a profile field, a criteria field, or target_roles (comma-separated). */
    public static CandidateFile setField(CandidateFile c, String field, String value) {
        if (PROFILE_FIELDS.contains(field)) {
            setProfileField(c.profile, field, value);
        } else if (field.equals("work_model")) {
            c.criteria.workModel = value;
        } else if (field.equals("hire_from")) {
            c.criteria.hireFrom = value;
        } else if (field.equals("salary_rule")) {
            c.criteria.salaryRule = value;
        } else if (field.equals("target_roles")) {
            c.criteria.targetRoles = new ArrayList<>();
            for (String r : value.split(",")) if (!r.strip().isEmpty()) c.criteria.targetRoles.add(r.strip());
        } else {
            List<String> all = new ArrayList<>(PROFILE_FIELDS);
            all.addAll(CRITERIA_FIELDS);
            throw new ProfileException("unknown field '" + field + "' (use one of: " + String.join(", ", all) + ", target_roles)");
        }
        return c;
    }

    /** Adds a job at the top (or at the end with {@code last}). Returns its key. */
    public static String addJob(CandidateFile c, String title, String dates, String key, String intro, boolean last) {
        String k = key != null ? key : slug(title, keys(c));
        if (!KEY_PATTERN.matcher(k).matches())
            throw new ProfileException("job key must be lowercase letters, digits or '-', up to 31 chars");
        if (keys(c).contains(k)) throw new ProfileException("job key '" + k + "' already exists");
        c.profile.jobs.add(last ? c.profile.jobs.size() : 0, new Job(k, title, dates, intro, List.of()));
        return k;
    }

    /** Changes the given (non-null) fields of one job. newKey renames it; it must stay unique. */
    public static CandidateFile updateJob(CandidateFile c, String jobKey, String title, String dates, String intro, String newKey) {
        Job j = job(c, jobKey);
        if (newKey != null && !newKey.equals(jobKey)) {
            if (!KEY_PATTERN.matcher(newKey).matches())
                throw new ProfileException("job key must be lowercase letters, digits or '-', up to 31 chars");
            if (keys(c).contains(newKey)) throw new ProfileException("job key '" + newKey + "' already exists");
            j.key = newKey;
        }
        if (title != null) j.title = title;
        if (dates != null) j.dates = dates;
        if (intro != null) j.intro = intro.isEmpty() ? null : intro;
        return c;
    }

    public static CandidateFile removeJob(CandidateFile c, String key) {
        c.profile.jobs.remove(job(c, key));
        return c;
    }

    public static CandidateFile addBullet(CandidateFile c, String key, String text) {
        job(c, key).bullets.add(text);
        return c;
    }

    /** Removes bullet {@code index}, counted from 1 as 'profile show' prints them. */
    public static CandidateFile removeBullet(CandidateFile c, String key, int index) {
        Job j = job(c, key);
        if (index < 1 || index > j.bullets.size())
            throw new ProfileException("job '" + key + "' has " + j.bullets.size() + " bullets");
        j.bullets.remove(index - 1);
        return c;
    }

    /** Sets a skill category; an empty value removes it. */
    public static CandidateFile setSkill(CandidateFile c, String category, String value) {
        if (value.isEmpty()) c.skills.remove(category);
        else c.skills.put(category, value);
        return c;
    }

    /** Adds a technology the candidate lacks: never claimed, always a gap. */
    public static CandidateFile lack(CandidateFile c, String tech) {
        if (!c.notInProfile.contains(tech)) c.notInProfile.add(tech);
        return c;
    }

    public static CandidateFile unlack(CandidateFile c, String tech) {
        c.notInProfile.removeIf(t -> t.equals(tech));
        return c;
    }

    /** Marks a technology as limited; an empty note removes it. */
    public static CandidateFile limit(CandidateFile c, String tech, String note) {
        if (note.isEmpty()) c.limited.remove(tech);
        else c.limited.put(tech, note);
        return c;
    }

    /**
     * Replaces the CV part with an import and keeps what LinkedIn can't know.
     *
     * The work history, education, certifications and languages come from the import.
     * Contact details fall back to the current file when the import has none.
     * not_in_profile, limited and criteria are kept as they are. Imported skills are added
     * to a separate category so nothing you wrote by hand is overwritten.
     */
    public static CandidateFile mergeImported(CandidateFile current, Profile imported, Map<String, String> importedSkills) {
        if (current == null) {
            CandidateFile c = new CandidateFile(imported);
            c.skills = new LinkedHashMap<>(importedSkills);
            return validate(c);
        }
        Profile p = imported.copy();
        for (String f : List.of("email", "phone", "linkedin", "location")) {
            String v = profileField(p, f);
            if (v == null || v.isEmpty()) setProfileField(p, f, profileField(current.profile, f));
        }
        CandidateFile c = new CandidateFile(p);
        c.comment = current.comment;
        c.skills = new LinkedHashMap<>(current.skills);
        importedSkills.forEach(c.skills::putIfAbsent);
        c.notInProfile = current.notInProfile;
        c.limited = current.limited;
        c.criteria = current.criteria;
        return validate(c);
    }

    /** The file as a JSON tree (for 'profile show --json'). */
    public static JsonNode toTree(CandidateFile c) {
        return JSON.valueToTree(c);
    }
}
