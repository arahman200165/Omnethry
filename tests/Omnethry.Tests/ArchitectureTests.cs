using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;
using Omnethry.Modules.Planning;
using Omnethry.Modules.Records;
using Omnethry.Modules.Search;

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
    public void Modules_depend_neither_on_the_host_nor_on_each_other()
    {
        var operations = ReferencesOf(typeof(OperationsDbContext).Assembly);
        var identity = ReferencesOf(typeof(IdentityStoreContext).Assembly);
        var records = ReferencesOf(typeof(RecordsDbContext).Assembly);
        var planning = ReferencesOf(typeof(PlanningDbContext).Assembly);
        var search = ReferencesOf(typeof(SearchDbContext).Assembly);

        Assert.DoesNotContain(search, name => name.StartsWith("Omnethry.Modules", StringComparison.Ordinal)
            || name == "Omnethry.Host");
        Assert.DoesNotContain(planning, name => name.StartsWith("Omnethry.Modules", StringComparison.Ordinal)
            || name == "Omnethry.Host");
        Assert.DoesNotContain(records, name => name.StartsWith("Omnethry.Modules", StringComparison.Ordinal)
            || name == "Omnethry.Host");
        Assert.DoesNotContain("Omnethry.Modules.Records", operations);
        Assert.DoesNotContain("Omnethry.Modules.Records", identity);
        Assert.DoesNotContain("Omnethry.Host", operations);
        Assert.DoesNotContain("Omnethry.Host", identity);
        Assert.DoesNotContain("Omnethry.Modules.Identity", operations);
        Assert.DoesNotContain("Omnethry.Modules.Operations", identity);
    }

    [Fact]
    public void Identity_keeps_secrets_in_their_own_schema()
    {
        using var context = IdentityContext();

        var schemas = context.Model.GetEntityTypes().ToDictionary(e => e.GetTableName()!, e => e.GetSchema());

        Assert.Equal(
            ["credential", "device", "draft_key", "host_code", "recovery_code", "revoked_device", "session", "throttle"],
            schemas.Where(t => t.Value == IdentityStoreContext.SecretsSchema).Select(t => t.Key).Order());
        Assert.Equal(
            ["device_name", "owner", "preferences", "security_event", "shortcuts"],
            schemas.Where(t => t.Value == IdentityStoreContext.Schema).Select(t => t.Key).Order());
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
    public void Every_module_model_has_a_migration_for_every_change()
    {
        using var operations = OperationsContext();
        using var identity = IdentityContext();
        using var records = RecordsContext();
        using var planning = PlanningContext();
        using var search = SearchContext();

        Assert.False(search.Database.HasPendingModelChanges());
        Assert.False(planning.Database.HasPendingModelChanges());
        Assert.False(records.Database.HasPendingModelChanges());
        Assert.False(operations.Database.HasPendingModelChanges());
        Assert.False(identity.Database.HasPendingModelChanges());
    }

    private static RecordsDbContext RecordsContext()
    {
        var options = new DbContextOptionsBuilder<RecordsDbContext>();
        options.UseModuleDatabase("Host=unused", RecordsDbContext.Schema);
        return new RecordsDbContext(options.Options);
    }

    private static SearchDbContext SearchContext()
    {
        var options = new DbContextOptionsBuilder<SearchDbContext>();
        options.UseModuleDatabase("Host=unused", SearchDbContext.Schema);
        return new SearchDbContext(options.Options);
    }

    private static PlanningDbContext PlanningContext()
    {
        var options = new DbContextOptionsBuilder<PlanningDbContext>();
        options.UseModuleDatabase("Host=unused", PlanningDbContext.Schema);
        return new PlanningDbContext(options.Options);
    }

    private static IdentityStoreContext IdentityContext()
    {
        var options = new DbContextOptionsBuilder<IdentityStoreContext>();
        options.UseModuleDatabase("Host=unused", IdentityStoreContext.Schema);
        return new IdentityStoreContext(options.Options);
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
