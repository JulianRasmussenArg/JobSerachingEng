package dev.jobagent;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.jobagent.Agent.AnalysisResult;
import dev.jobagent.Candidate.CandidateFile;
import dev.jobagent.Candidate.Criteria;
import dev.jobagent.Candidate.Job;
import dev.jobagent.Candidate.Profile;
import dev.jobagent.Schema.FitAnalysis;
import dev.jobagent.Schema.Gap;
import dev.jobagent.Schema.Match;
import com.anthropic.errors.AnthropicException;
import com.anthropic.errors.UnauthorizedException;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Command line. Same commands and output as the Python CLI (python -m jobagent):
 *
 * <pre>
 *   java -jar target/jobagent.jar analyze POST.txt [--offer FILE] [--pdf DIR] [--json] [--effort LEVEL]
 *   java -jar target/jobagent.jar profile [--file PATH] COMMAND ...
 * </pre>
 *
 * 'jobagent POST.txt' is a shortcut for 'analyze'. The candidate file is
 * agent/shared/candidate.json, or the one in JOBAGENT_PROFILE. Analyzing and reading a
 * profile PDF need Claude API credentials (`ant auth login` or ANTHROPIC_API_KEY).
 */
public final class Cli {
    static final String USAGE = """
            usage: jobagent analyze POST [--offer FILE] [--pdf DIR] [--json] [--effort low|medium|high|xhigh]
                   jobagent profile [--file PATH] show [--json] | validate | init NAME [--force]
                                    | import-linkedin SOURCE [--dry-run] | set FIELD VALUE
                                    | add-job TITLE DATES [--key K] [--intro TEXT] [--last]
                                    | edit-job KEY [--title T] [--dates D] [--intro I] [--new-key K]
                                    | remove-job KEY | add-bullet KEY TEXT | remove-bullet KEY NUMBER
                                    | skill CATEGORY VALUE | lack TECH... | unlack TECH... | limit TECH NOTE""";

    /** Where output goes and how posts are analyzed. Tests swap in their own. */
    public record Io(PrintStream out, PrintStream err, BiFunction<String, String, AnalysisResult> analyzer) {
        /** UTF-8 on stdout and stderr whatever the platform default, as the profile has accents and dashes. */
        public static Io standard() {
            PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8);
            PrintStream err = new PrintStream(new FileOutputStream(FileDescriptor.err), true, StandardCharsets.UTF_8);
            return new Io(out, err,
                    (text, effort) -> Agent.analyze(text, Profiles.load(), effort, Agent.defaultCaller()));
        }
    }

    static final class UsageError extends RuntimeException {
        UsageError(String message) {
            super(message);
        }
    }

    private final Io io;

    public Cli(Io io) {
        this.io = io;
    }

    public static void main(String[] args) {
        System.exit(new Cli(Io.standard()).run(args));
    }

    // ---------- argument parsing ----------

    /** Positionals plus --options. {@code flags} take no value; {@code options} take one. */
    record Args(List<String> pos, Map<String, String> opts) {
        boolean has(String flag) {
            return opts.containsKey(flag);
        }

        String get(String option) {
            return opts.get(option);
        }

        void need(int n, String what) {
            if (pos.size() < n) throw new UsageError("missing " + what);
        }
    }

    static Args parse(List<String> argv, Set<String> flags, Set<String> options) {
        List<String> pos = new ArrayList<>();
        Map<String, String> opts = new HashMap<>();
        for (int i = 0; i < argv.size(); i++) {
            String a = argv.get(i);
            if (a.startsWith("--") && a.length() > 2) {
                String name = a.substring(2), value = null;
                int eq = name.indexOf('=');
                if (eq >= 0) {
                    value = name.substring(eq + 1);
                    name = name.substring(0, eq);
                }
                if (flags.contains(name) && value == null) {
                    opts.put(name, "true");
                } else if (options.contains(name)) {
                    if (value == null) {
                        if (i + 1 >= argv.size()) throw new UsageError("option --" + name + " needs a value");
                        value = argv.get(++i);
                    }
                    opts.put(name, value);
                } else {
                    throw new UsageError("unknown option '" + a + "'");
                }
            } else {
                pos.add(a);
            }
        }
        return new Args(pos, opts);
    }

    // ---------- analyze ----------

    int analyze(List<String> argv) throws IOException {
        Args a = parse(argv, Set.of("json"), Set.of("offer", "pdf", "effort"));
        a.need(1, "POST");
        String effort = a.opts().getOrDefault("effort", "high");
        if (!Agent.EFFORTS.contains(effort)) throw new UsageError("invalid effort '" + effort + "'");
        String post = a.pos().get(0);
        String text = post.equals("-")
                ? new String(System.in.readAllBytes(), StandardCharsets.UTF_8)
                : Files.readString(Path.of(post), StandardCharsets.UTF_8);
        AnalysisResult r = io.analyzer().apply(text, effort);
        FitAnalysis an = r.analysis();

        if (a.has("json")) {
            ObjectNode out = Profiles.JSON.createObjectNode();
            out.set("analysis", Profiles.JSON.valueToTree(an));
            out.set("issues", Profiles.JSON.valueToTree(r.issues()));
            out.put("model", r.model());
            out.putObject("usage").put("input_tokens", r.inputTokens()).put("output_tokens", r.outputTokens());
            io.out().println(PyJson.write(out));
        } else {
            io.out().println(an.role() + " at " + an.company() + ": fit " + an.fit().name().toUpperCase());
            io.out().println("  " + an.reason());
            for (String f : an.hardFiltersFailed()) io.out().println("  FAILS  " + f);
            for (Match m : an.matches()) io.out().println("  MATCH  " + m.requirement() + "  [" + m.source() + "]");
            for (Gap g : an.gaps())
                io.out().println("  GAP    " + g.requirement() + (g.mandatory() ? " (must-have)" : "") + ": " + g.note());
            io.out().println("Checks: " + (r.ok() ? "all rules held" : r.issues().size() + " issue(s)"));
            for (String i : r.issues()) io.out().println("  ! " + i);
            io.out().println("Tokens: " + r.inputTokens() + " in, " + r.outputTokens() + " out (" + r.model() + ")");
        }

        if (a.has("offer") || a.has("pdf")) {
            if (an.draft().isEmpty()) {
                io.out().println("No PDFs: the post failed a hard filter.");
            } else if (!r.ok()) {
                io.out().println("No PDFs: fix the issues above first (or review the JSON with --json).");
                return 1;
            } else {
                Path offer = a.has("offer") ? Path.of(a.get("offer"))
                        : Files.createTempDirectory("jobagent-").resolve("offer.json");
                Files.writeString(offer, PyJson.write(Offer.toOffer(an)) + "\n", StandardCharsets.UTF_8);
                if (a.has("offer")) io.out().println("wrote " + offer);
                if (a.has("pdf") && !printPdfs(offer, Path.of(a.get("pdf")))) return 1;
            }
        }
        return r.ok() ? 0 : 1;
    }

    /** The PDF builder is Python (cv-generator): run print_offer.py on the offer file. */
    private boolean printPdfs(Path offer, Path dir) {
        String python = System.getenv().getOrDefault("PYTHON", "python3");
        Path script = Locations.cvGenerator().resolve("print_offer.py");
        ProcessBuilder pb = new ProcessBuilder(python, script.toString(), offer.toString(), dir.toString())
                .redirectErrorStream(true);
        pb.environment().put("JOBAGENT_PROFILE", Locations.defaultProfile().toAbsolutePath().toString());
        try {
            Process p = pb.start();
            String output = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            if (p.waitFor() != 0) {
                io.err().println("could not print PDFs with cv-generator (needs Python 3 and Chrome): " + output.strip());
                return false;
            }
            io.out().println(output.stripTrailing());
            return true;
        } catch (IOException e) {
            io.err().println("could not print PDFs with cv-generator (needs Python 3 and Chrome): " + e.getMessage());
            return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    // ---------- profile ----------

    private void show(CandidateFile c) {
        Profile p = c.profile;
        var out = io.out();
        out.println(p.name + " · " + (p.location.isEmpty() ? "no location" : p.location));
        String contact = Stream.of(p.email, p.phone, p.linkedin).filter(s -> !s.isEmpty()).collect(Collectors.joining(" · "));
        out.println("Contact: " + (contact.isEmpty() ? "none" : contact));
        out.println("Jobs:");
        for (Job j : p.jobs) {
            out.println("  [" + j.key + "] " + j.title + " (" + j.dates + ")");
            if (j.intro != null && !j.intro.isEmpty()) out.println("      " + j.intro);
            for (int i = 0; i < j.bullets.size(); i++) out.println("      " + (i + 1) + ". " + j.bullets.get(i));
        }
        out.println("Education: " + orNone(String.join("; ", p.education)));
        out.println("Certifications: " + orNone(String.join("; ", p.certifications)));
        out.println("Languages: " + orNone(p.languages.stream().map(l -> l.get(0) + " (" + l.get(1) + ")").collect(Collectors.joining("; "))));
        out.println("Skills:");
        c.skills.forEach((k, v) -> out.println("  " + k + ": " + v));
        out.println("Not in profile: " + orNone(String.join(", ", c.notInProfile)));
        out.println("Limited: " + orNone(c.limited.entrySet().stream().map(e -> e.getKey() + " (" + e.getValue() + ")").collect(Collectors.joining("; "))));
        Criteria cr = c.criteria;
        out.println("Criteria: " + cr.workModel + ", hiring from " + (cr.hireFrom.isEmpty() ? "?" : cr.hireFrom)
                + "; roles: " + (cr.targetRoles.isEmpty() ? "any" : String.join(", ", cr.targetRoles)));
    }

    private static String orNone(String s) {
        return s.isEmpty() ? "none" : s;
    }

    private void report(CandidateFile c) {
        for (String w : Profiles.warnings(c)) io.out().println("  warning: " + w);
    }

    int profile(List<String> argv) {
        Path path = Locations.defaultProfile();
        if (!argv.isEmpty() && argv.get(0).equals("--file")) {
            if (argv.size() < 2) throw new UsageError("option --file needs a value");
            path = Path.of(argv.get(1));
            argv = argv.subList(2, argv.size());
        }
        if (argv.isEmpty()) throw new UsageError("missing profile command");
        String cmd = argv.get(0);
        Args a = parse(argv.subList(1, argv.size()), Set.of("json", "force", "dry-run", "last"),
                Set.of("key", "intro", "title", "dates", "new-key"));
        List<String> pos = a.pos();

        if (cmd.equals("init")) {
            a.need(1, "NAME");
            if (Files.exists(path) && !a.has("force")) {
                io.out().println(path + " already exists. Use --force to replace it.");
                return 1;
            }
            CandidateFile c = Profiles.newCandidate(pos.get(0));
            Profiles.save(c, path);
            io.out().println("created " + path);
            report(c);
            return 0;
        }

        if (cmd.equals("import-linkedin")) {
            a.need(1, "SOURCE");
            String source = pos.get(0);
            LinkedIn.Imported imp = source.toLowerCase().endsWith(".pdf")
                    ? LinkedIn.fromPdf(Path.of(source)) : LinkedIn.fromExport(Path.of(source));
            CandidateFile current = Files.exists(path) ? Profiles.load(path) : null;
            CandidateFile c = Profiles.mergeImported(current, imp.profile(), imp.skills());
            Profile ip = imp.profile();
            io.out().println("Imported " + ip.jobs.size() + " jobs, " + ip.education.size() + " education entries, "
                    + ip.certifications.size() + " certifications, " + ip.languages.size() + " languages, "
                    + imp.skills().size() + " skill categories.");
            if (a.has("dry-run")) {
                show(c);
                io.out().println("(dry run: nothing saved)");
            } else {
                Profiles.save(c, path);
                io.out().println("saved " + path);
                io.out().println("Review the bullets: they are your LinkedIn text as written. Then add what LinkedIn can't know:");
                io.out().println("  jobagent profile lack Go Terraform ...   and   profile limit React \"maintenance only\"");
            }
            report(c);
            return 0;
        }

        CandidateFile c = Profiles.load(path);
        switch (cmd) {
            case "show" -> {
                if (a.has("json")) {
                    io.out().println(PyJson.write(Profiles.toTree(c)));
                } else {
                    show(c);
                    report(c);
                }
                return 0;
            }
            case "validate" -> {
                List<String> ws = Profiles.warnings(c);
                io.out().println("valid" + (ws.isEmpty() ? ", no warnings" : ", " + ws.size() + " warning(s)"));
                report(c);
                return 0;
            }
            case "set" -> {
                a.need(2, "FIELD VALUE");
                Profiles.setField(c, pos.get(0), pos.get(1));
            }
            case "add-job" -> {
                a.need(2, "TITLE DATES");
                String key = Profiles.addJob(c, pos.get(0), pos.get(1), a.get("key"), a.get("intro"), a.has("last"));
                io.out().println("added job '" + key + "'");
            }
            case "edit-job" -> {
                a.need(1, "KEY");
                Profiles.updateJob(c, pos.get(0), a.get("title"), a.get("dates"), a.get("intro"), a.get("new-key"));
            }
            case "remove-job" -> {
                a.need(1, "KEY");
                Profiles.removeJob(c, pos.get(0));
            }
            case "add-bullet" -> {
                a.need(2, "KEY TEXT");
                Profiles.addBullet(c, pos.get(0), pos.get(1));
            }
            case "remove-bullet" -> {
                a.need(2, "KEY NUMBER");
                int n;
                try {
                    n = Integer.parseInt(pos.get(1));
                } catch (NumberFormatException e) {
                    throw new UsageError("NUMBER must be a whole number, got '" + pos.get(1) + "'");
                }
                Profiles.removeBullet(c, pos.get(0), n);
            }
            case "skill" -> {
                a.need(2, "CATEGORY VALUE");
                Profiles.setSkill(c, pos.get(0), pos.get(1));
            }
            case "lack" -> {
                a.need(1, "TECH");
                pos.forEach(t -> Profiles.lack(c, t));
            }
            case "unlack" -> {
                a.need(1, "TECH");
                pos.forEach(t -> Profiles.unlack(c, t));
            }
            case "limit" -> {
                a.need(2, "TECH NOTE");
                Profiles.limit(c, pos.get(0), pos.get(1));
            }
            default -> throw new UsageError("unknown profile command '" + cmd + "'");
        }
        Profiles.save(c, path); // validates before writing
        io.out().println("saved " + path);
        report(c);
        return 0;
    }

    /**
     * Runs one command and returns the exit code: 0 ok; 1 issues found, nothing done, or the API
     * call failed; 2 bad input.
     */
    public int run(String... args) {
        List<String> argv = new ArrayList<>(List.of(args));
        if (argv.isEmpty() || argv.get(0).equals("-h") || argv.get(0).equals("--help")) {
            io.out().println(USAGE);
            return argv.isEmpty() ? 2 : 0;
        }
        if (!argv.get(0).equals("analyze") && !argv.get(0).equals("profile")) argv.add(0, "analyze");
        try {
            List<String> rest = argv.subList(1, argv.size());
            return argv.get(0).equals("analyze") ? analyze(rest) : profile(rest);
        } catch (Agent.Refused e) {
            io.err().println("Claude declined to analyze this post: " + e.getMessage());
            return 1;
        } catch (UnauthorizedException e) {
            io.err().println("error: no valid Claude API credentials. Run `ant auth login` or set ANTHROPIC_API_KEY. (" + e.getMessage() + ")");
            return 1;
        } catch (AnthropicException e) {
            io.err().println("error: the Claude API call failed: " + e.getMessage());
            return 1;
        } catch (IllegalStateException e) {
            io.err().println("error: " + e.getMessage());
            return 1;
        } catch (UsageError e) {
            io.err().println(e.getMessage() + "\n" + USAGE);
            return 2;
        } catch (ProfileException | IllegalArgumentException e) {
            io.err().println("error: " + e.getMessage());
            return 2;
        } catch (IOException e) {
            io.err().println("error: " + e);
            return 2;
        } catch (UncheckedIOException e) {
            io.err().println("error: " + e.getCause());
            return 2;
        }
    }
}
