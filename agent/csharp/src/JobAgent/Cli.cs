using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Anthropic.Exceptions;

namespace JobAgent;

/// <summary>
/// Command line. Same commands and output as the Python CLI (python -m jobagent):
/// <code>
///   jobagent analyze POST.txt [--offer FILE] [--pdf DIR] [--json] [--effort LEVEL]
///   jobagent profile [--file PATH] COMMAND ...
/// </code>
/// 'jobagent POST.txt' is a shortcut for 'analyze'. The candidate file is
/// agent/shared/candidate.json, or the one in JOBAGENT_PROFILE. Analyzing and reading a
/// profile PDF need Claude API credentials (`ant auth login` or ANTHROPIC_API_KEY).
/// </summary>
public sealed class Cli(Cli.Io io)
{
    public const string Usage = """
        usage: jobagent analyze POST [--offer FILE] [--pdf DIR] [--json] [--effort low|medium|high|xhigh]
               jobagent profile [--file PATH] show [--json] | validate | init NAME [--force]
                                | import-linkedin SOURCE [--dry-run] | set FIELD VALUE
                                | add-job TITLE DATES [--key K] [--intro TEXT] [--last]
                                | edit-job KEY [--title T] [--dates D] [--intro I] [--new-key K]
                                | remove-job KEY | add-bullet KEY TEXT | remove-bullet KEY NUMBER
                                | skill CATEGORY VALUE | lack TECH... | unlack TECH... | limit TECH NOTE
        """;

    /// <summary>Where output goes and how posts are analyzed. Tests swap in their own.</summary>
    public sealed record Io(TextWriter Out, TextWriter Err, Func<string, string, Task<AnalysisResult>> Analyzer)
    {
        /// <summary>UTF-8 on stdout and stderr whatever the platform default, as the profile has accents and dashes.</summary>
        public static Io Standard()
        {
            var utf8 = new UTF8Encoding(false);
            var output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true, NewLine = "\n" };
            var err = new StreamWriter(Console.OpenStandardError(), utf8) { AutoFlush = true, NewLine = "\n" };
            return new Io(output, err, (text, effort) => Agent.Analyze(text, Profiles.Load(), effort));
        }
    }

    private sealed class UsageException(string message) : Exception(message);

    // ---------- argument parsing ----------

    /// <summary>Positionals plus --options. Flags take no value; options take one.</summary>
    private sealed record Args(List<string> Pos, Dictionary<string, string> Opts)
    {
        public bool Has(string flag) => Opts.ContainsKey(flag);
        public string? Get(string option) => Opts.GetValueOrDefault(option);

        public void Need(int n, string what)
        {
            if (Pos.Count < n) throw new UsageException("missing " + what);
        }
    }

    private static Args Parse(IReadOnlyList<string> argv, string[] flags, string[] options)
    {
        var pos = new List<string>();
        var opts = new Dictionary<string, string>();
        for (int i = 0; i < argv.Count; i++)
        {
            string a = argv[i];
            if (a.StartsWith("--") && a.Length > 2)
            {
                string name = a[2..];
                string? value = null;
                int eq = name.IndexOf('=');
                if (eq >= 0) (name, value) = (name[..eq], name[(eq + 1)..]);
                if (flags.Contains(name) && value is null) opts[name] = "true";
                else if (options.Contains(name))
                {
                    if (value is null)
                    {
                        if (i + 1 >= argv.Count) throw new UsageException($"option --{name} needs a value");
                        value = argv[++i];
                    }
                    opts[name] = value;
                }
                else throw new UsageException($"unknown option '{a}'");
            }
            else pos.Add(a);
        }
        return new Args(pos, opts);
    }

    // ---------- analyze ----------

    private async Task<int> Analyze(IReadOnlyList<string> argv)
    {
        var a = Parse(argv, ["json"], ["offer", "pdf", "effort"]);
        a.Need(1, "POST");
        string effort = a.Get("effort") ?? "high";
        if (!Agent.Efforts.Contains(effort)) throw new UsageException($"invalid effort '{effort}'");
        string post = a.Pos[0];
        string text = post == "-" ? await Console.In.ReadToEndAsync() : await File.ReadAllTextAsync(post);
        var r = await io.Analyzer(text, effort);
        var an = r.Analysis;
        var output = io.Out;

        if (a.Has("json"))
        {
            var data = new JsonObject
            {
                ["analysis"] = JsonSerializer.SerializeToNode(an),
                ["issues"] = new JsonArray(r.Issues.Select(i => (JsonNode?)JsonValue.Create(i)).ToArray()),
                ["model"] = r.Model,
                ["usage"] = new JsonObject { ["input_tokens"] = r.InputTokens, ["output_tokens"] = r.OutputTokens },
            };
            output.WriteLine(PyJson.Write(data));
        }
        else
        {
            output.WriteLine($"{an.Role} at {an.Company}: fit {an.Fit.Value().ToUpperInvariant()}");
            output.WriteLine($"  {an.Reason}");
            foreach (string f in an.HardFiltersFailed) output.WriteLine($"  FAILS  {f}");
            foreach (var m in an.Matches) output.WriteLine($"  MATCH  {m.Requirement}  [{m.Source}]");
            foreach (var g in an.Gaps) output.WriteLine($"  GAP    {g.Requirement}{(g.Mandatory ? " (must-have)" : "")}: {g.Note}");
            output.WriteLine("Checks: " + (r.Ok ? "all rules held" : $"{r.Issues.Count} issue(s)"));
            foreach (string i in r.Issues) output.WriteLine($"  ! {i}");
            output.WriteLine($"Tokens: {r.InputTokens} in, {r.OutputTokens} out ({r.Model})");
        }

        if (a.Has("offer") || a.Has("pdf"))
        {
            if (an.Draft is null) output.WriteLine("No PDFs: the post failed a hard filter.");
            else if (!r.Ok)
            {
                output.WriteLine("No PDFs: fix the issues above first (or review the JSON with --json).");
                return 1;
            }
            else
            {
                string offer = a.Get("offer") ?? Path.Combine(Directory.CreateTempSubdirectory("jobagent-").FullName, "offer.json");
                await File.WriteAllTextAsync(offer, PyJson.Write(Offer.ToOffer(an)) + "\n");
                if (a.Has("offer")) output.WriteLine($"wrote {offer}");
                if (a.Get("pdf") is { } dir && !await PrintPdfs(offer, dir)) return 1;
            }
        }
        return r.Ok ? 0 : 1;
    }

    /// <summary>The PDF builder is Python (cv-generator): run print_offer.py on the offer file.</summary>
    private async Task<bool> PrintPdfs(string offer, string dir)
    {
        var psi = new ProcessStartInfo(Environment.GetEnvironmentVariable("PYTHON") ?? "python3")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        psi.ArgumentList.Add(Path.Combine(Locations.CvGenerator, "print_offer.py"));
        psi.ArgumentList.Add(offer);
        psi.ArgumentList.Add(dir);
        psi.Environment["JOBAGENT_PROFILE"] = Path.GetFullPath(Locations.DefaultProfile);
        try
        {
            using var p = Process.Start(psi)!;
            string stdout = await p.StandardOutput.ReadToEndAsync();
            string stderr = await p.StandardError.ReadToEndAsync();
            await p.WaitForExitAsync();
            if (p.ExitCode != 0)
            {
                io.Err.WriteLine("could not print PDFs with cv-generator (needs Python 3 and Chrome): " + (stderr + stdout).Trim());
                return false;
            }
            io.Out.WriteLine(stdout.TrimEnd());
            return true;
        }
        catch (System.ComponentModel.Win32Exception e)
        {
            io.Err.WriteLine("could not print PDFs with cv-generator (needs Python 3 and Chrome): " + e.Message);
            return false;
        }
    }

    // ---------- profile ----------

    private static string OrNone(string s) => s.Length == 0 ? "none" : s;

    private void Show(CandidateFile c)
    {
        var p = c.Profile;
        var o = io.Out;
        o.WriteLine($"{p.Name} · {(p.Location.Length == 0 ? "no location" : p.Location)}");
        o.WriteLine("Contact: " + OrNone(string.Join(" · ", new[] { p.Email, p.Phone, p.Linkedin }.Where(s => s.Length > 0))));
        o.WriteLine("Jobs:");
        foreach (var j in p.Jobs)
        {
            o.WriteLine($"  [{j.Key}] {j.Title} ({j.Dates})");
            if (!string.IsNullOrEmpty(j.Intro)) o.WriteLine($"      {j.Intro}");
            for (int i = 0; i < j.Bullets.Count; i++) o.WriteLine($"      {i + 1}. {j.Bullets[i]}");
        }
        o.WriteLine("Education: " + OrNone(string.Join("; ", p.Education)));
        o.WriteLine("Certifications: " + OrNone(string.Join("; ", p.Certifications)));
        o.WriteLine("Languages: " + OrNone(string.Join("; ", p.Languages.Select(l => $"{l[0]} ({l[1]})"))));
        o.WriteLine("Skills:");
        foreach (var (k, v) in c.Skills) o.WriteLine($"  {k}: {v}");
        o.WriteLine("Not in profile: " + OrNone(string.Join(", ", c.NotInProfile)));
        o.WriteLine("Limited: " + OrNone(string.Join("; ", c.Limited.Select(kv => $"{kv.Key} ({kv.Value})"))));
        var cr = c.Criteria;
        o.WriteLine($"Criteria: {cr.WorkModel}, hiring from {(cr.HireFrom.Length == 0 ? "?" : cr.HireFrom)}; roles: "
            + (cr.TargetRoles.Count == 0 ? "any" : string.Join(", ", cr.TargetRoles)));
    }

    private void Report(CandidateFile c)
    {
        foreach (string w in Profiles.Warnings(c)) io.Out.WriteLine($"  warning: {w}");
    }

    private async Task<int> ProfileCommand(List<string> argv)
    {
        string path = Locations.DefaultProfile;
        if (argv.Count > 0 && argv[0] == "--file")
        {
            if (argv.Count < 2) throw new UsageException("option --file needs a value");
            path = argv[1];
            argv = argv[2..];
        }
        if (argv.Count == 0) throw new UsageException("missing profile command");
        string cmd = argv[0];
        var a = Parse(argv[1..], ["json", "force", "dry-run", "last"], ["key", "intro", "title", "dates", "new-key"]);
        var pos = a.Pos;
        var o = io.Out;

        if (cmd == "init")
        {
            a.Need(1, "NAME");
            if (File.Exists(path) && !a.Has("force"))
            {
                o.WriteLine($"{path} already exists. Use --force to replace it.");
                return 1;
            }
            var created = Profiles.New(pos[0]);
            Profiles.Save(created, path);
            o.WriteLine($"created {path}");
            Report(created);
            return 0;
        }

        if (cmd == "import-linkedin")
        {
            a.Need(1, "SOURCE");
            var imp = pos[0].EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)
                ? await LinkedIn.FromPdf(pos[0]) : LinkedIn.FromExport(pos[0]);
            var current = File.Exists(path) ? Profiles.Load(path) : null;
            var merged = Profiles.MergeImported(current, imp.Profile, imp.Skills);
            var ip = imp.Profile;
            o.WriteLine($"Imported {ip.Jobs.Count} jobs, {ip.Education.Count} education entries, {ip.Certifications.Count} certifications, "
                + $"{ip.Languages.Count} languages, {imp.Skills.Count} skill categories.");
            if (a.Has("dry-run"))
            {
                Show(merged);
                o.WriteLine("(dry run: nothing saved)");
            }
            else
            {
                Profiles.Save(merged, path);
                o.WriteLine($"saved {path}");
                o.WriteLine("Review the bullets: they are your LinkedIn text as written. Then add what LinkedIn can't know:");
                o.WriteLine("  jobagent profile lack Go Terraform ...   and   profile limit React \"maintenance only\"");
            }
            Report(merged);
            return 0;
        }

        var c = Profiles.Load(path);
        switch (cmd)
        {
            case "show":
                if (a.Has("json")) o.WriteLine(PyJson.Write(Profiles.ToTree(c)));
                else
                {
                    Show(c);
                    Report(c);
                }
                return 0;
            case "validate":
                var ws = Profiles.Warnings(c);
                o.WriteLine("valid" + (ws.Count == 0 ? ", no warnings" : $", {ws.Count} warning(s)"));
                Report(c);
                return 0;
            case "set":
                a.Need(2, "FIELD VALUE");
                Profiles.SetField(c, pos[0], pos[1]);
                break;
            case "add-job":
                a.Need(2, "TITLE DATES");
                o.WriteLine($"added job '{Profiles.AddJob(c, pos[0], pos[1], a.Get("key"), a.Get("intro"), a.Has("last"))}'");
                break;
            case "edit-job":
                a.Need(1, "KEY");
                Profiles.UpdateJob(c, pos[0], a.Get("title"), a.Get("dates"), a.Get("intro"), a.Get("new-key"));
                break;
            case "remove-job":
                a.Need(1, "KEY");
                Profiles.RemoveJob(c, pos[0]);
                break;
            case "add-bullet":
                a.Need(2, "KEY TEXT");
                Profiles.AddBullet(c, pos[0], pos[1]);
                break;
            case "remove-bullet":
                a.Need(2, "KEY NUMBER");
                if (!int.TryParse(pos[1], out int n)) throw new UsageException($"NUMBER must be a whole number, got '{pos[1]}'");
                Profiles.RemoveBullet(c, pos[0], n);
                break;
            case "skill":
                a.Need(2, "CATEGORY VALUE");
                Profiles.SetSkill(c, pos[0], pos[1]);
                break;
            case "lack":
                a.Need(1, "TECH");
                pos.ForEach(t => Profiles.Lack(c, t));
                break;
            case "unlack":
                a.Need(1, "TECH");
                pos.ForEach(t => Profiles.Unlack(c, t));
                break;
            case "limit":
                a.Need(2, "TECH NOTE");
                Profiles.Limit(c, pos[0], pos[1]);
                break;
            default:
                throw new UsageException($"unknown profile command '{cmd}'");
        }
        Profiles.Save(c, path); // validates before writing
        o.WriteLine($"saved {path}");
        Report(c);
        return 0;
    }

    /// <summary>
    /// Runs one command and returns the exit code: 0 ok; 1 issues found, nothing done, or the API
    /// call failed; 2 bad input.
    /// </summary>
    public async Task<int> Run(params string[] args)
    {
        var argv = args.ToList();
        if (argv.Count == 0 || argv[0] is "-h" or "--help")
        {
            io.Out.WriteLine(Usage);
            return argv.Count == 0 ? 2 : 0;
        }
        if (argv[0] is not ("analyze" or "profile")) argv.Insert(0, "analyze");
        try
        {
            return argv[0] == "analyze" ? await Analyze(argv[1..]) : await ProfileCommand(argv[1..]);
        }
        catch (RefusedException e)
        {
            io.Err.WriteLine("Claude declined to analyze this post: " + e.Message);
            return 1;
        }
        catch (AnthropicUnauthorizedException e)
        {
            io.Err.WriteLine($"error: no valid Claude API credentials. Run `ant auth login` or set ANTHROPIC_API_KEY. ({e.Message})");
            return 1;
        }
        catch (AnthropicException e)
        {
            io.Err.WriteLine("error: the Claude API call failed: " + e.Message);
            return 1;
        }
        catch (InvalidOperationException e)
        {
            io.Err.WriteLine("error: " + e.Message);
            return 1;
        }
        catch (UsageException e)
        {
            io.Err.WriteLine(e.Message + "\n" + Usage);
            return 2;
        }
        catch (Exception e) when (e is ProfileException or ArgumentException or IOException)
        {
            io.Err.WriteLine("error: " + e.Message);
            return 2;
        }
    }
}
