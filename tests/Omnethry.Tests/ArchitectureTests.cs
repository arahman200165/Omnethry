using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;
using Omnethry.Modules.Operations;

namespace Omnethry.Tests;

public sealed class ArchitectureTests
{
    [Fact]
    public void Kernel_depends_on_no_framework_or_domain()
    {
        var references = ReferencesOf(typeof(OpaqueId).Assembly);

        Assert.DoesNotContain(references, name => name.StartsWith("Omnethry.", StringComparison.Ordinal)
            || name.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal)
            || name.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal)
            || name.StartsWith("Npgsql", StringComparison.Ordinal));
    }

    [Fact]
    public void Infrastructure_knows_no_module()
    {
        var references = ReferencesOf(typeof(DatabaseMigrator).Assembly);

        Assert.DoesNotContain(references, name => name.StartsWith("Omnethry.Modules", StringComparison.Ordinal)
            || name == "Omnethry.Host");
    }

    [Fact]
    public void Modules_do_not_depend_on_the_host()
    {
        Assert.DoesNotContain("Omnethry.Host", ReferencesOf(typeof(OperationsDbContext).Assembly));
    }

    [Fact]
    public void Operations_tables_stay_in_their_schema_with_snake_case_names()
    {
        using var context = OperationsContext();

        foreach (var entity in context.Model.GetEntityTypes())
        {
            Assert.Equal(OperationsDbContext.Schema, entity.GetSchema());
            Assert.All(
                entity.GetProperties().Select(p => p.GetColumnName()).Append(entity.GetTableName()!),
                name => Assert.Equal(name.ToLowerInvariant(), name));
        }
    }

    [Fact]
    public void Operations_model_has_a_migration_for_every_change()
    {
        using var context = OperationsContext();

        Assert.False(context.Database.HasPendingModelChanges());
    }

    [Fact]
    public void Identifiers_are_version_7_uuids()
    {
        Assert.Equal(7, OpaqueId.New().Version);
    }

    private static OperationsDbContext OperationsContext()
    {
        var options = new DbContextOptionsBuilder<OperationsDbContext>();
        options.UseModuleDatabase("Host=unused", OperationsDbContext.Schema);
        return new OperationsDbContext(options.Options);
    }

    private static string[] ReferencesOf(Assembly assembly) =>
        [.. assembly.GetReferencedAssemblies().Select(a => a.Name!)];
}
