namespace JobAgent;

/// <summary>Where the shared, language-neutral files live (agent/shared) and the default candidate file.</summary>
public static class Locations
{
    /// <summary>agent/shared: the prompt template, schemas, sample candidate and example posts.</summary>
    public static readonly string Shared = FindShared();

    /// <summary>JOBAGENT_PROFILE if set (for example your real profile, kept out of git), else the shared sample.</summary>
    public static string DefaultProfile
    {
        get
        {
            string? env = Environment.GetEnvironmentVariable("JOBAGENT_PROFILE");
            return string.IsNullOrWhiteSpace(env) ? Path.Combine(Shared, "candidate.json") : env;
        }
    }

    /// <summary>cv-generator/, the Python PDF printer next to agent/.</summary>
    public static string CvGenerator => Path.GetFullPath(Path.Combine(Shared, "..", "..", "cv-generator"));

    private static string FindShared()
    {
        string? env = Environment.GetEnvironmentVariable("JOBAGENT_SHARED");
        if (!string.IsNullOrWhiteSpace(env)) return Path.GetFullPath(env);
        // Walk up from the build output (bin/...), then from the working directory, until a
        // folder holds shared/system_prompt.md.
        foreach (string start in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            for (var d = new DirectoryInfo(start); d != null; d = d.Parent)
            {
                foreach (string candidate in new[] { Path.Combine(d.FullName, "shared"), Path.Combine(d.FullName, "agent", "shared") })
                {
                    if (File.Exists(Path.Combine(candidate, "system_prompt.md"))) return candidate;
                }
            }
        }
        throw new InvalidOperationException("agent/shared not found: run from the repository or set JOBAGENT_SHARED");
    }
}
