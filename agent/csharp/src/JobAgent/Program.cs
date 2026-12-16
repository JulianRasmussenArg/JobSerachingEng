namespace JobAgent;

public static class Program
{
    public static Task<int> Main(string[] args) => new Cli(Cli.Io.Standard()).Run(args);
}
