package dev.jobagent;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The candidate file (agent/shared/candidate.json), described by
 * agent/shared/candidate.schema.json. Mutable on purpose: {@link Profiles} edits it in place
 * and validates it before every save.
 *
 * <ul>
 *   <li>profile: what goes on the CV (name, contact, jobs with bullets, education...).</li>
 *   <li>skills: what the candidate can claim, by category.</li>
 *   <li>not_in_profile / limited: what the candidate lacks or only knows a little. LinkedIn
 *       can't tell you this; you fill it in yourself, and it is what keeps the drafts honest.</li>
 *   <li>criteria: what the search is for (work model, country, target roles, salary rule).</li>
 * </ul>
 */
public final class Candidate {
    private Candidate() {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonPropertyOrder({"key", "title", "dates", "intro", "bullets"})
    public static final class Job {
        /** Short id the model cites, e.g. "current" or "acme-em". */
        public String key;
        /** "Role — Company", as printed on the CV. */
        public String title;
        public String dates;
        public String intro;
        public List<String> bullets = new ArrayList<>();

        public Job() {}

        public Job(String key, String title, String dates, String intro, List<String> bullets) {
            this.key = key;
            this.title = title;
            this.dates = dates;
            this.intro = intro;
            this.bullets = new ArrayList<>(bullets == null ? List.of() : bullets);
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonPropertyOrder({"name", "location", "email", "phone", "linkedin", "jobs", "education", "certifications", "languages"})
    public static final class Profile {
        public String name;
        public String location = "";
        public String email = "";
        public String phone = "";
        public String linkedin = "";
        public List<Job> jobs = new ArrayList<>();
        public List<String> education = new ArrayList<>();
        public List<String> certifications = new ArrayList<>();
        /** Pairs of [language, level]. */
        public List<List<String>> languages = new ArrayList<>();

        public Profile() {}

        public Profile(String name) {
            this.name = name;
        }

        /** A shallow copy, like Pydantic's model_copy(). */
        public Profile copy() {
            Profile p = new Profile(name);
            p.location = location;
            p.email = email;
            p.phone = phone;
            p.linkedin = linkedin;
            p.jobs = jobs;
            p.education = education;
            p.certifications = certifications;
            p.languages = languages;
            return p;
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonPropertyOrder({"work_model", "hire_from", "target_roles", "salary_rule"})
    public static final class Criteria {
        @JsonProperty("work_model") public String workModel = "100% remote";
        @JsonProperty("hire_from") public String hireFrom = "";
        @JsonProperty("target_roles") public List<String> targetRoles = new ArrayList<>();
        @JsonProperty("salary_rule")
        public String salaryRule = "Record the salary when published; never discard a post for salary alone.";
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    @JsonPropertyOrder({"_comment", "profile", "skills", "not_in_profile", "limited", "criteria"})
    public static final class CandidateFile {
        @JsonProperty("_comment") public String comment;
        public Profile profile;
        public Map<String, String> skills = new LinkedHashMap<>();
        @JsonProperty("not_in_profile") public List<String> notInProfile = new ArrayList<>();
        public Map<String, String> limited = new LinkedHashMap<>();
        public Criteria criteria = new Criteria();

        public CandidateFile() {}

        public CandidateFile(Profile profile) {
            this.profile = profile;
        }
    }
}
