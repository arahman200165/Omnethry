using Omnethry.Kernel;

namespace Omnethry.Tests;

public sealed class CompositionTests
{
    private static ModuleRegistrations Registered(
        string[]? commands = null, string[]? migrated = null) =>
        new(commands ?? [], [], [], migrated ?? []);

    private static IReadOnlyList<string> Problems(ModuleRegistrations registered, params ModuleManifest[] modules) =>
        Assert.Throws<CompositionException>(() => ModuleComposition.Verify(modules, registered)).Problems;

    [Fact]
    public void Modules_that_agree_compose()
    {
        ModuleComposition.Verify(
            [
                new("records") { Schema = "records", RecordKinds = [new("note", Sensitivity.Private)] },
                new("notes") { DependsOn = [new("records")], Commands = ["note.create"] },
            ],
            Registered(["note.create"], ["records"]));
    }

    [Fact]
    public void A_dependency_cycle_is_refused_with_its_path()
    {
        var problems = Problems(
            Registered(),
            new("a") { DependsOn = [new("b")] },
            new("b") { DependsOn = [new("c")] },
            new("c") { DependsOn = [new("a")] });

        Assert.Equal(["dependency cycle a -> b -> c -> a"], problems);
    }

    [Fact]
    public void A_missing_or_older_dependency_is_refused()
    {
        var problems = Problems(
            Registered(),
            new("a") { DependsOn = [new("absent"), new("b", 2)] },
            new("b"));

        Assert.Equal(2, problems.Count);
    }

    [Fact]
    public void Two_owners_of_one_record_kind_or_command_are_refused()
    {
        var problems = Problems(
            Registered(["x.do", "x.do"]),
            new("a") { RecordKinds = [new("note", Sensitivity.Ordinary)], Commands = ["x.do"] },
            new("b") { RecordKinds = [new("note", Sensitivity.Private)], Commands = ["x.do"] });

        Assert.Contains("duplicate record kind 'note'", problems);
        Assert.Contains("duplicate command 'x.do'", problems);
        Assert.Contains("duplicate command handler 'x.do'", problems);
    }

    [Fact]
    public void A_schema_without_migrations_is_refused()
    {
        var problems = Problems(Registered(), new ModuleManifest("a") { Schema = "a" });

        Assert.Equal(["schema 'a' has no migrations"], problems);
    }

    [Fact]
    public void Declarations_and_registrations_must_match()
    {
        var problems = Problems(
            Registered(["extra.command"]), new ModuleManifest("a") { Commands = ["missing.command"] });

        Assert.Equal(
            [
                "command 'missing.command' is declared but not registered",
                "command 'extra.command' is registered but not declared",
            ],
            problems);
    }
}
