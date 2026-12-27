using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Identity;

public sealed class IdentityStoreContext(DbContextOptions<IdentityStoreContext> options) : DbContext(options)
{
    public const string Schema = "identity";

    public const string SecretsSchema = "identity_secrets";

    internal DbSet<Owner> Owners => Set<Owner>();

    internal DbSet<OwnerPreferences> Preferences => Set<OwnerPreferences>();

    internal DbSet<SecurityEvent> SecurityEvents => Set<SecurityEvent>();

    internal DbSet<Credential> Credentials => Set<Credential>();

    internal DbSet<RecoveryCode> RecoveryCodes => Set<RecoveryCode>();

    internal DbSet<Session> Sessions => Set<Session>();

    internal DbSet<HostCode> HostCodes => Set<HostCode>();

    internal DbSet<Device> Devices => Set<Device>();

    internal DbSet<AttemptThrottle> Throttles => Set<AttemptThrottle>();

    internal DbSet<RevokedDevice> RevokedDevices => Set<RevokedDevice>();

    internal DbSet<DraftKey> DraftKeys => Set<DraftKey>();

    internal DbSet<DeviceName> DeviceNames => Set<DeviceName>();

    internal DbSet<OwnerShortcuts> Shortcuts => Set<OwnerShortcuts>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);

        modelBuilder.Entity<Owner>(entity =>
        {
            entity.ToTable("owner", table => table.HasCheckConstraint("ck_owner_singleton", "singleton"));
            entity.Property(o => o.Id).ValueGeneratedNever();
            entity.Property(o => o.Singleton);
            entity.HasIndex(o => o.Singleton).IsUnique();
        });
        modelBuilder.Entity<OwnerPreferences>(entity =>
        {
            entity.ToTable("preferences");
            entity.HasKey(p => p.OwnerId);
            entity.HasOne<Owner>().WithOne().HasForeignKey<OwnerPreferences>(p => p.OwnerId);
            entity.Property(p => p.WeekStart).HasConversion<string>();
            entity.Property(p => p.Theme).HasConversion<string>();
        });
        modelBuilder.Entity<SecurityEvent>(entity =>
        {
            entity.ToTable("security_event");
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.HasIndex(e => e.OccurredAt);
        });

        modelBuilder.Entity<OwnerShortcuts>(entity =>
        {
            entity.ToTable("shortcuts");
            entity.HasKey(s => s.OwnerId);
            entity.HasOne<Owner>().WithOne().HasForeignKey<OwnerShortcuts>(s => s.OwnerId);
            entity.Property(s => s.Bindings).HasColumnType("jsonb")
                .HasConversion(
                    bindings => JsonSerializer.Serialize(bindings, JsonSerializerOptions.Default),
                    json => JsonSerializer.Deserialize<Dictionary<string, string>>(json, JsonSerializerOptions.Default)!,
                    new ValueComparer<Dictionary<string, string>>(
                        (a, b) => ReferenceEquals(a, b),
                        bindings => bindings.GetHashCode(),
                        bindings => new Dictionary<string, string>(bindings)));
        });

        modelBuilder.Entity<DeviceName>(entity =>
        {
            entity.ToTable("device_name");
            entity.HasKey(d => d.DeviceId);
            entity.Property(d => d.DeviceId).ValueGeneratedNever();
            entity.Property(d => d.Label).HasMaxLength(DeviceRegistry.LongestLabel);
        });

        modelBuilder.Entity<Credential>(entity =>
        {
            entity.ToTable("credential", SecretsSchema);
            entity.HasKey(c => c.OwnerId);
            entity.HasOne<Owner>().WithOne().HasForeignKey<Credential>(c => c.OwnerId);
        });
        modelBuilder.Entity<RecoveryCode>(entity =>
        {
            entity.ToTable("recovery_code", SecretsSchema);
            entity.Property(c => c.Id).ValueGeneratedNever();
            entity.HasOne<Owner>().WithMany().HasForeignKey(c => c.OwnerId);
        });
        modelBuilder.Entity<Session>(entity =>
        {
            entity.ToTable("session", SecretsSchema);
            entity.Property(s => s.Id).ValueGeneratedNever();
            entity.HasIndex(s => s.TokenHash).IsUnique();
            entity.HasOne<Owner>().WithMany().HasForeignKey(s => s.OwnerId);
        });
        modelBuilder.Entity<Device>(entity =>
        {
            entity.ToTable("device", SecretsSchema);
            entity.Property(d => d.Id).ValueGeneratedNever();
            entity.Property(d => d.Label).HasMaxLength(DeviceRegistry.LongestLabel);
            entity.HasIndex(d => d.AccessTokenHash).IsUnique();
            entity.HasOne<Owner>().WithMany().HasForeignKey(d => d.OwnerId);
        });
        modelBuilder.Entity<RevokedDevice>(entity =>
        {
            entity.ToTable("revoked_device", SecretsSchema);
            entity.HasKey(d => d.DeviceId);
            entity.Property(d => d.DeviceId).ValueGeneratedNever();
        });
        modelBuilder.Entity<DraftKey>(entity =>
        {
            entity.ToTable("draft_key", SecretsSchema);
            entity.HasKey(k => k.OwnerId);
            entity.HasOne<Owner>().WithOne().HasForeignKey<DraftKey>(k => k.OwnerId);
        });
        modelBuilder.Entity<HostCode>(entity =>
        {
            entity.ToTable("host_code", SecretsSchema);
            entity.HasKey(c => c.Purpose);
        });
        modelBuilder.Entity<AttemptThrottle>(entity =>
        {
            entity.ToTable("throttle", SecretsSchema);
            entity.HasKey(t => t.Scope);
        });
    }
}

/// <summary>Used only by <c>dotnet ef</c>; never connects when adding a migration.</summary>
internal sealed class IdentityDesignTimeFactory : IDesignTimeDbContextFactory<IdentityStoreContext>
{
    public IdentityStoreContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<IdentityStoreContext>();
        options.UseModuleDatabase("Host=127.0.0.1;Database=design", IdentityStoreContext.Schema);
        return new IdentityStoreContext(options.Options);
    }
}
