namespace Omnethry.Kernel;

public sealed record ModuleDependency(string Key, int Version = 1);

/// <summary>What a module contributes. Declarations are checked against what it registers.</summary>
public sealed record ModuleManifest(string Key)
{
    public int Version { get; init; } = 1;

    public IReadOnlyList<ModuleDependency> DependsOn { get; init; } = [];

    /// <summary>The database schema it owns, if it has tables.</summary>
    public string? Schema { get; init; }

    public IReadOnlyList<RecordKind> RecordKinds { get; init; } = [];

    public IReadOnlyList<string> Commands { get; init; } = [];

    public IReadOnlyList<string> Events { get; init; } = [];

    public IReadOnlyList<string> Jobs { get; init; } = [];

    public IReadOnlyList<string> Subscribers { get; init; } = [];
}

/// <summary>What was actually registered, to compare with the manifests.</summary>
public sealed record ModuleRegistrations(
    IReadOnlyCollection<string> Commands,
    IReadOnlyCollection<string> Jobs,
    IReadOnlyCollection<string> Subscribers,
    IReadOnlyCollection<string> MigratedSchemas);

public sealed class CompositionException(IReadOnlyList<string> problems)
    : InvalidOperationException("The modules do not fit together: " + string.Join("; ", problems))
{
    public IReadOnlyList<string> Problems { get; } = problems;
}

/// <summary>Refuses a build whose modules contradict each other, before it touches any data.</summary>
public static class ModuleComposition
{
    public static void Verify(IReadOnlyList<ModuleManifest> modules, ModuleRegistrations registered)
    {
        var problems = new List<string>();
        Duplicates(problems, "module", modules.Select(m => m.Key));
        Duplicates(problems, "record kind", modules.SelectMany(m => m.RecordKinds).Select(k => k.Name));
        Duplicates(problems, "command", modules.SelectMany(m => m.Commands));
        Duplicates(problems, "event", modules.SelectMany(m => m.Events));
        Duplicates(problems, "job", modules.SelectMany(m => m.Jobs));
        Duplicates(problems, "subscriber", modules.SelectMany(m => m.Subscribers));

        // A second handler for one command would silently win or fail at the first request.
        Duplicates(problems, "command handler", registered.Commands);
        Duplicates(problems, "job handler", registered.Jobs);
        Duplicates(problems, "subscriber registration", registered.Subscribers);

        Matches(problems, "command", modules.SelectMany(m => m.Commands), registered.Commands);
        Matches(problems, "job", modules.SelectMany(m => m.Jobs), registered.Jobs);
        Matches(problems, "subscriber", modules.SelectMany(m => m.Subscribers), registered.Subscribers);

        foreach (var schema in modules.Select(m => m.Schema).OfType<string>()
                     .Where(s => !registered.MigratedSchemas.Contains(s)))
        {
            problems.Add($"schema '{schema}' has no migrations");
        }

        Dependencies(problems, modules);
        if (problems.Count > 0)
        {
            throw new CompositionException(problems);
        }
    }

    private static void Duplicates(List<string> problems, string what, IEnumerable<string> names) =>
        problems.AddRange(names.GroupBy(n => n, StringComparer.Ordinal).Where(g => g.Count() > 1)
            .Select(g => $"duplicate {what} '{g.Key}'"));

    private static void Matches(
        List<string> problems, string what, IEnumerable<string> declared, IReadOnlyCollection<string> registered)
    {
        var names = declared.ToHashSet(StringComparer.Ordinal);
        problems.AddRange(names.Except(registered).Select(n => $"{what} '{n}' is declared but not registered"));
        problems.AddRange(registered.Distinct().Where(n => !names.Contains(n))
            .Select(n => $"{what} '{n}' is registered but not declared"));
    }

    private static void Dependencies(List<string> problems, IReadOnlyList<ModuleManifest> modules)
    {
        var byKey = modules.DistinctBy(m => m.Key).ToDictionary(m => m.Key, StringComparer.Ordinal);
        foreach (var module in modules)
        {
            foreach (var dependency in module.DependsOn)
            {
                if (!byKey.TryGetValue(dependency.Key, out var target))
                {
                    problems.Add($"module '{module.Key}' needs '{dependency.Key}', which is not installed");
                }
                else if (target.Version < dependency.Version)
                {
                    problems.Add($"module '{module.Key}' needs a newer '{dependency.Key}'");
                }
            }
        }

        var finished = new HashSet<string>(StringComparer.Ordinal);
        var path = new List<string>();
        foreach (var key in byKey.Keys)
        {
            Visit(key);
        }

        void Visit(string key)
        {
            if (finished.Contains(key) || !byKey.TryGetValue(key, out var module))
            {
                return;
            }

            var start = path.IndexOf(key);
            if (start >= 0)
            {
                problems.Add("dependency cycle " + string.Join(" -> ", path.Skip(start).Append(key)));
                return;
            }

            path.Add(key);
            foreach (var dependency in module.DependsOn)
            {
                Visit(dependency.Key);
            }

            path.RemoveAt(path.Count - 1);
            finished.Add(key);
        }
    }
}
