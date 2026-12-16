package dev.jobagent;

import com.anthropic.core.JsonSchemaLocalValidation;
import com.anthropic.errors.AnthropicInvalidDataException;
import com.anthropic.models.beta.messages.BetaContentBlockParam;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRequestDocumentBlock;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.anthropic.models.beta.messages.StructuredMessage;
import com.anthropic.models.beta.messages.StructuredMessageCreateParams;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import dev.jobagent.Candidate.Job;
import dev.jobagent.Candidate.Profile;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Builds a candidate profile from LinkedIn, using the two exports LinkedIn itself offers.
 *
 * <ol>
 *   <li>The data export (Settings &gt; Data privacy &gt; Get a copy of your data). LinkedIn
 *       emails a ZIP with CSV files: Profile.csv, Positions.csv, Education.csv, Skills.csv,
 *       Languages.csv, Certifications.csv and Email Addresses.csv. {@link #fromExport} reads
 *       the ZIP (or the unzipped folder) with no network and no model: it is deterministic.</li>
 *   <li>The profile PDF (your profile &gt; More &gt; Save to PDF). {@link #fromPdf} sends the
 *       PDF to Claude and asks for the same structure.</li>
 * </ol>
 *
 * Neither path logs in to LinkedIn or scrapes it: both start from files LinkedIn gives you.
 * Column names are matched loosely (case and spacing ignored), because LinkedIn has changed
 * them over time. Port of agent/python/jobagent/linkedin.py.
 */
public final class LinkedIn {
    private LinkedIn() {}

    public static final String MODEL = Agent.MODEL;

    /** What an import returns: the CV part of the profile, and the skills it found. */
    public record Imported(Profile profile, Map<String, String> skills) {}

    // ---------- reading the export ----------

    static String norm(String s) {
        return s == null ? "" : s.toLowerCase().replaceAll("[^a-z]", "");
    }

    /** Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, line breaks inside quotes. */
    public static List<List<String>> parseCsv(String text) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (quoted) {
                if (ch == '"' && i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    field.append('"');
                    i++;
                } else if (ch == '"') {
                    quoted = false;
                } else {
                    field.append(ch);
                }
            } else if (ch == '"') {
                quoted = true;
            } else if (ch == ',') {
                row.add(field.toString());
                field.setLength(0);
            } else if (ch == '\n' || ch == '\r') {
                if (ch == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(field.toString());
                rows.add(row);
                row = new ArrayList<>();
                field.setLength(0);
            } else {
                field.append(ch);
            }
        }
        if (field.length() > 0 || !row.isEmpty()) {
            row.add(field.toString());
            rows.add(row);
        }
        return rows;
    }

    private static String stripBom(String s) {
        return s.startsWith("﻿") ? s.substring(1) : s;
    }

    private static String baseName(String name) {
        String n = name.replace('\\', '/');
        n = n.substring(n.lastIndexOf('/') + 1);
        return n.substring(0, n.length() - 4);
    }

    /** {normalized file name: text} for every CSV in a ZIP or a folder (searched recursively). */
    static Map<String, String> readFiles(Path path) {
        Map<String, String> out = new HashMap<>();
        try {
            if (Files.isDirectory(path)) {
                try (Stream<Path> walk = Files.walk(path)) {
                    for (Path p : walk.filter(Files::isRegularFile).toList()) {
                        String n = p.getFileName().toString();
                        if (n.toLowerCase().endsWith(".csv"))
                            out.put(norm(baseName(n)), stripBom(Files.readString(p, StandardCharsets.UTF_8)));
                    }
                }
                return out;
            }
            byte[] head = new byte[2];
            try (InputStream in = Files.newInputStream(path)) {
                if (in.read(head) != 2 || head[0] != 'P' || head[1] != 'K')
                    throw new IllegalArgumentException("expected the LinkedIn export ZIP or its unzipped folder: " + path);
            }
            try (ZipInputStream zip = new ZipInputStream(Files.newInputStream(path), StandardCharsets.UTF_8)) {
                for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                    if (e.isDirectory() || !e.getName().toLowerCase().endsWith(".csv")) continue;
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    zip.transferTo(buf);
                    out.put(norm(baseName(e.getName())), stripBom(buf.toString(StandardCharsets.UTF_8)));
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return out;
    }

    static List<Map<String, String>> rows(Map<String, String> files, String name) {
        String text = files.get(norm(name));
        if (text == null || text.isEmpty()) return List.of();
        List<String> lines = new ArrayList<>(List.of(text.split("\r?\n", -1)));
        // Some LinkedIn CSVs start with a "Notes:" block (quoted text, then a blank line).
        if (!lines.isEmpty() && lines.get(0).strip().toLowerCase().startsWith("notes")) {
            lines.remove(0);
            while (!lines.isEmpty() && (lines.get(0).isBlank() || lines.get(0).stripLeading().startsWith("\""))) lines.remove(0);
        }
        List<List<String>> table = parseCsv(String.join("\n", lines)).stream()
                .filter(r -> r.stream().anyMatch(c -> !c.isBlank())).toList();
        if (table.isEmpty()) return List.of();
        List<String> header = table.get(0).stream().map(LinkedIn::norm).toList();
        List<Map<String, String>> out = new ArrayList<>();
        for (List<String> r : table.subList(1, table.size())) {
            Map<String, String> row = new HashMap<>();
            for (int i = 0; i < header.size(); i++) row.put(header.get(i), i < r.size() ? r.get(i).strip() : "");
            out.add(row);
        }
        return out;
    }

    static String get(Map<String, String> row, String... names) {
        for (String n : names) {
            String v = row.get(norm(n));
            if (v != null && !v.isEmpty()) return v;
        }
        return "";
    }

    private static String joinNonEmpty(String sep, String... parts) {
        return Stream.of(parts).filter(s -> s != null && !s.isEmpty()).collect(Collectors.joining(sep));
    }

    private static final Pattern BULLET = Pattern.compile("^\\s*(?:[-•*·▪●–]|\\d+[.)])\\s*(.+)");

    /** A LinkedIn position description split into an intro line and bullets. */
    public record Description(String intro, List<String> bullets) {}

    /** Splits a LinkedIn position description into an intro line and bullets. */
    public static Description splitDescription(String description) {
        String intro = null;
        List<String> bullets = new ArrayList<>();
        for (String raw : (description == null ? "" : description).split("[\r\n]+")) {
            String l = raw.strip();
            if (l.isEmpty()) continue;
            Matcher m = BULLET.matcher(l);
            if (m.find()) bullets.add(m.group(1).strip());
            else if (intro == null && bullets.isEmpty()) intro = l;
            else bullets.add(l);
        }
        return new Description(intro, bullets);
    }

    static String firstUrl(String text) {
        Matcher m = Pattern.compile("https?://\\S+").matcher(text == null ? "" : text);
        return m.find() ? m.group().replaceAll("[\\],]+$", "") : "";
    }

    /** Returns the profile and skills from a LinkedIn data export ZIP or folder. */
    public static Imported fromExport(Path path) {
        Map<String, String> files = readFiles(path);
        List<Map<String, String>> profRows = rows(files, "Profile");
        Map<String, String> prof = profRows.isEmpty() ? Map.of() : profRows.get(0);
        String name = joinNonEmpty(" ", get(prof, "First Name"), get(prof, "Last Name"));
        Profile p = new Profile(name.isEmpty() ? "Unnamed" : name);

        Set<String> taken = new HashSet<>();
        for (Map<String, String> r : rows(files, "Positions")) {
            String company = get(r, "Company Name", "Company"), title = get(r, "Title");
            if (company.isEmpty() && title.isEmpty()) continue;
            Description d = splitDescription(get(r, "Description"));
            String key = Profiles.slug(company + " " + title, taken);
            taken.add(key);
            String start = get(r, "Started On", "Start Date"), end = get(r, "Finished On", "End Date");
            String dates = (start.isEmpty() ? "?" : start) + " – " + (end.isEmpty() ? "Present" : end);
            p.jobs.add(new Job(key, joinNonEmpty(" — ", title, company), dates, d.intro(), d.bullets()));
        }

        for (Map<String, String> r : rows(files, "Education")) {
            String end = get(r, "End Date", "Finished On");
            p.education.add(joinNonEmpty(", ", get(r, "Degree Name", "Degree"), get(r, "School Name", "School"))
                    + (end.isEmpty() ? "" : " — " + end));
        }
        for (Map<String, String> r : rows(files, "Certifications")) {
            String n = get(r, "Name");
            if (!n.isEmpty())
                p.certifications.add(joinNonEmpty(" — ", n, joinNonEmpty(", ", get(r, "Authority"), get(r, "Started On"))));
        }
        for (Map<String, String> r : rows(files, "Languages")) {
            String n = get(r, "Name");
            if (n.isEmpty()) continue;
            String level = get(r, "Proficiency");
            p.languages.add(List.of(n, level.isEmpty() ? "—" : level));
        }

        List<Map<String, String>> emails = rows(files, "Email Addresses");
        Map<String, String> primary = emails.stream().filter(e -> get(e, "Primary").equalsIgnoreCase("yes")).findFirst()
                .orElse(emails.isEmpty() ? Map.of() : emails.get(0));
        p.location = get(prof, "Geo Location", "Location");
        p.email = get(primary, "Email Address");
        p.linkedin = firstUrl(get(prof, "Websites"));

        List<String> skills = rows(files, "Skills").stream().map(r -> get(r, "Name")).filter(s -> !s.isEmpty()).toList();
        Map<String, String> skillMap = new LinkedHashMap<>();
        if (!skills.isEmpty()) skillMap.put("From LinkedIn", String.join(", ", skills));
        Profiles.validate(new Candidate.CandidateFile(p));
        return new Imported(p, skillMap);
    }

    // ---------- the profile PDF, read by Claude ----------

    /** What Claude returns for a profile PDF. Plain fields, so it maps cleanly to a schema. */
    public record ExtractedJob(String key, String title, String dates, String intro, List<String> bullets) {}

    public record ExtractedLanguage(String name, String level) {}

    public record Extracted(
            String name,
            String location,
            String email,
            String linkedin,
            List<ExtractedJob> jobs,
            List<String> education,
            List<String> certifications,
            List<ExtractedLanguage> languages,
            @JsonPropertyDescription("Comma-separated") String skills) {}

    public static final String PDF_PROMPT = """
            This is a LinkedIn profile saved as PDF. Extract the candidate's CV data.
            Copy facts exactly as written: do not reword, summarize away, merge or invent anything.
            - jobs: one per position, most recent first. title is "Role — Company". dates as written
              (e.g. "Jan 2021 – Present"). intro is the first sentence of the description if it is not a
              list item; every other line or list item is a bullet. key: a short lowercase slug of
              company and role, unique.
            - education: "Degree, School — years". certifications and languages as written.
            - skills: the "Top Skills" or skills section, comma-separated.
            Leave a field empty when the PDF doesn't show it.""";

    /** Sends one PDF request. The real one calls the API; tests pass a fake. */
    @FunctionalInterface
    public interface PdfCaller {
        StructuredMessage<Extracted> create(StructuredMessageCreateParams<Extracted> params);
    }

    public static PdfCaller pdfCaller(com.anthropic.client.AnthropicClient client) {
        return params -> client.beta().messages().create(params);
    }

    public static StructuredMessageCreateParams<Extracted> pdfRequest(byte[] pdf) {
        String data = Base64.getEncoder().encodeToString(pdf);
        return MessageCreateParams.builder()
                .model(MODEL)
                .maxTokens(16000L)
                .addUserMessageOfContentBlockParams(List.of(
                        BetaContentBlockParam.ofDocument(BetaRequestDocumentBlock.builder().base64Source(data).build()),
                        BetaContentBlockParam.ofText(PDF_PROMPT)))
                .outputConfig(Extracted.class, BetaOutputConfig.Effort.LOW, JsonSchemaLocalValidation.YES)
                .build();
    }

    /** Returns the profile and skills from a LinkedIn profile PDF, read by Claude. */
    public static Imported fromPdf(Path path, PdfCaller caller) {
        byte[] pdf;
        try {
            pdf = Files.readAllBytes(path);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        StructuredMessage<Extracted> response = caller.create(pdfRequest(pdf));
        String stop = response.stopReason().map(BetaStopReason::asString).orElse("none");
        Optional<Extracted> parsed = Optional.empty();
        if (stop.equals("end_turn")) {
            try {
                parsed = response.content().stream().flatMap(b -> b.text().stream()).map(t -> t.text()).findFirst();
            } catch (AnthropicInvalidDataException e) {
                parsed = Optional.empty();
            }
        }
        Extracted out = parsed.orElseThrow(() ->
                new IllegalStateException("could not read the profile PDF (stop_reason=" + stop + ")"));

        // Re-key defensively: keys must be valid and unique whatever the model returned.
        Profile p = new Profile(out.name());
        p.location = out.location();
        p.email = out.email();
        p.linkedin = out.linkedin();
        Set<String> taken = new HashSet<>();
        for (ExtractedJob j : out.jobs()) {
            String key = Profiles.slug(j.key() == null || j.key().isEmpty() ? j.title() : j.key(), taken);
            taken.add(key);
            p.jobs.add(new Job(key, j.title(), j.dates(), j.intro() == null || j.intro().isEmpty() ? null : j.intro(), j.bullets()));
        }
        p.education = new ArrayList<>(out.education());
        p.certifications = new ArrayList<>(out.certifications());
        for (ExtractedLanguage l : out.languages()) p.languages.add(List.of(l.name(), l.level()));
        Profiles.validate(new Candidate.CandidateFile(p));
        Map<String, String> skills = new LinkedHashMap<>();
        if (out.skills() != null && !out.skills().isEmpty()) skills.put("From LinkedIn", out.skills());
        return new Imported(p, skills);
    }

    /** Reads a profile PDF with the real API (credentials from `ant auth login` or ANTHROPIC_API_KEY). */
    public static Imported fromPdf(Path path) {
        return fromPdf(path, pdfCaller(com.anthropic.client.okhttp.AnthropicOkHttpClient.fromEnv()));
    }
}
