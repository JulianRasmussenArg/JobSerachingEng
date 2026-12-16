package dev.jobagent;

import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;

/** Where the shared, language-neutral files live (agent/shared) and the default candidate file. */
public final class Locations {
    private Locations() {}

    /** agent/shared: the prompt template, schemas, sample candidate and example posts. */
    public static final Path SHARED = findShared();

    /** JOBAGENT_PROFILE if set (for example your real profile, kept out of git), else the shared sample. */
    public static Path defaultProfile() {
        String env = System.getenv("JOBAGENT_PROFILE");
        return env != null && !env.isBlank() ? Path.of(env) : SHARED.resolve("candidate.json");
    }

    /** cv-generator/, the Python PDF printer next to agent/. */
    public static Path cvGenerator() {
        return SHARED.resolve("../../cv-generator").normalize();
    }

    private static Path findShared() {
        String env = System.getenv("JOBAGENT_SHARED");
        if (env != null && !env.isBlank()) return Path.of(env).toAbsolutePath().normalize();
        // Walk up from the compiled classes (target/classes or target/jobagent.jar), then from
        // the working directory, until a folder holds shared/system_prompt.md.
        for (Path start : new Path[] {codeLocation(), Path.of("").toAbsolutePath()}) {
            for (Path d = start; d != null; d = d.getParent()) {
                for (Path candidate : new Path[] {d.resolve("shared"), d.resolve("agent/shared")}) {
                    if (Files.isRegularFile(candidate.resolve("system_prompt.md"))) return candidate.normalize();
                }
            }
        }
        throw new IllegalStateException("agent/shared not found: run from the repository or set JOBAGENT_SHARED");
    }

    private static Path codeLocation() {
        try {
            return Path.of(Locations.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath();
        } catch (URISyntaxException | NullPointerException | SecurityException e) {
            return null;
        }
    }
}
