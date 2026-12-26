using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>
/// Slows repeated guessing with a delay that grows and is capped, so no one can be locked out
/// for good. An attempt is counted before it is checked, so parallel guesses cannot slip through.
/// </summary>
internal sealed class Throttle(IdentityStoreContext database, IUnitOfWork unitOfWork, IClock clock)
{
    public const string Password = "password";
    public const string Recovery = "recovery";
    public const string Setup = "setup";
    public const string Pairing = "pairing";

    /// <summary>
    /// Kept apart, so that guessing from the home network never delays the owner at the computer.
    /// </summary>
    public const string NetworkPassword = "password.network";

    private const int FreeAttempts = 4;
    private static readonly Duration Cap = Duration.FromMinutes(5);

    public static Duration Delay(int failures) => failures <= FreeAttempts
        ? Duration.Zero
        : Duration.Min(Cap, Duration.FromSeconds(Math.Pow(2, Math.Min(failures - FreeAttempts, 16))));

    /// <summary>Commits on its own, so a failed request still counts.</summary>
    public Task ReserveAsync(string scope, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            // The update on conflict changes nothing but locks the row, so that another request
            // succeeding cannot delete it before it is read.
            await database.Database.ExecuteSqlAsync(
                $"INSERT INTO identity_secrets.throttle (scope, failures) VALUES ({scope}, 0) ON CONFLICT (scope) DO UPDATE SET scope = excluded.scope",
                cancel);
            var current = (await database.Throttles
                .FromSql($"SELECT * FROM identity_secrets.throttle WHERE scope = {scope} FOR UPDATE")
                .AsNoTracking()
                .ToListAsync(cancel)).Single();

            var now = clock.GetCurrentInstant();
            if (current.BlockedUntil > now)
            {
                throw new RequestRefusedException("rate_limited", FailureKind.Throttled)
                {
                    RetryAfter = current.BlockedUntil.Value - now,
                };
            }

            var failures = current.Failures + 1;
            var delay = Delay(failures);
            Instant? blockedUntil = delay == Duration.Zero ? null : now + delay;
            await database.Throttles.Where(t => t.Scope == scope).ExecuteUpdateAsync(
                set => set.SetProperty(t => t.Failures, failures).SetProperty(t => t.BlockedUntil, blockedUntil),
                cancel);
            return true;
        }, cancellationToken);

    public Task ResetAsync(string scope, CancellationToken cancellationToken) =>
        database.Throttles.Where(t => t.Scope == scope).ExecuteDeleteAsync(cancellationToken);
}
