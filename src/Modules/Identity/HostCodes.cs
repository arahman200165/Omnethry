using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

internal sealed class HostCodes(IdentityStoreContext database, IUnitOfWork unitOfWork, IClock clock)
{
    public const string Setup = "setup";
    public const string Reset = "reset";
    public const string Pairing = "pairing";
    public const int MaximumAttempts = 5;
    public static readonly Duration Lifetime = Duration.FromMinutes(15);

    /// <summary>A new code replaces the previous one of the same purpose.</summary>
    public Task<string> IssueAsync(string purpose, CancellationToken cancellationToken) =>
        IssueAsync(purpose, Codes.HostCodeLength, Lifetime, cancellationToken);

    public async Task<string> IssueAsync(
        string purpose, int length, Duration lifetime, CancellationToken cancellationToken)
    {
        var code = Codes.Generate(length);
        await database.HostCodes.Where(c => c.Purpose == purpose).ExecuteDeleteAsync(cancellationToken);
        database.HostCodes.Add(new HostCode
        {
            Purpose = purpose,
            CodeHash = Codes.Hash(Codes.Normalize(code)),
            ExpiresAt = clock.GetCurrentInstant() + lifetime,
        });
        await database.SaveChangesAsync(cancellationToken);
        database.ChangeTracker.Clear();
        return code;
    }

    /// <summary>
    /// Checks without spending, and commits on its own so that a wrong guess is counted. The code
    /// is burned after <see cref="MaximumAttempts"/> wrong guesses.
    /// </summary>
    public Task<bool> MatchAsync(string purpose, string input, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            var code = (await database.HostCodes
                .FromSql($"SELECT * FROM identity_secrets.host_code WHERE purpose = {purpose} FOR UPDATE")
                .AsNoTracking()
                .ToListAsync(cancel)).SingleOrDefault();
            if (code is null || code.ExpiresAt <= clock.GetCurrentInstant())
            {
                return false;
            }

            if (CryptographicOperations.FixedTimeEquals(code.CodeHash, Codes.Hash(input)))
            {
                return true;
            }

            var current = database.HostCodes.Where(c => c.Purpose == purpose);
            if (code.FailedAttempts + 1 >= MaximumAttempts)
            {
                await current.ExecuteDeleteAsync(cancel);
            }
            else
            {
                await current.ExecuteUpdateAsync(
                    set => set.SetProperty(c => c.FailedAttempts, c => c.FailedAttempts + 1), cancel);
            }

            return false;
        }, cancellationToken);

    /// <summary>Call inside the transaction that acts on the code. Only one caller can win.</summary>
    public async Task<bool> ConsumeAsync(string purpose, string input, CancellationToken cancellationToken)
    {
        var hash = Codes.Hash(input);
        var now = clock.GetCurrentInstant();
        return await database.HostCodes
            .Where(c => c.Purpose == purpose && c.CodeHash == hash && c.ExpiresAt > now)
            .ExecuteDeleteAsync(cancellationToken) == 1;
    }
}
