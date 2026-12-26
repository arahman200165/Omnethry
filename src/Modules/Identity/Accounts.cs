using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Omnethry.Modules.Identity;

/// <summary>The owner as ASP.NET Core Identity sees it.</summary>
internal sealed class OwnerAccount
{
    public Guid Id { get; init; }

    public string UserName { get; set; } = "";

    public string NormalizedUserName { get; set; } = "";

    /// <summary>Absent after a restore, until the password is reset at the host.</summary>
    public string? PasswordHash { get; set; }
}

internal sealed class OwnerStore(IdentityStoreContext database, IClock clock) : IUserPasswordStore<OwnerAccount>
{
    public async Task<IdentityResult> CreateAsync(OwnerAccount user, CancellationToken cancellationToken)
    {
        database.Owners.Add(new Owner
        {
            Id = user.Id,
            UserName = user.UserName,
            NormalizedUserName = user.NormalizedUserName,
            ClaimedAt = clock.GetCurrentInstant(),
        });
        database.Credentials.Add(new Credential { OwnerId = user.Id, PasswordHash = user.PasswordHash! });
        await database.SaveChangesAsync(cancellationToken);
        return IdentityResult.Success;
    }

    public async Task<IdentityResult> UpdateAsync(OwnerAccount user, CancellationToken cancellationToken)
    {
        var owner = await database.Owners.SingleAsync(o => o.Id == user.Id, cancellationToken);
        owner.UserName = user.UserName;
        owner.NormalizedUserName = user.NormalizedUserName;

        var credential = await database.Credentials.SingleOrDefaultAsync(c => c.OwnerId == user.Id, cancellationToken);
        if (user.PasswordHash is null)
        {
            if (credential is not null)
            {
                database.Credentials.Remove(credential);
            }
        }
        else if (credential is null)
        {
            database.Credentials.Add(new Credential { OwnerId = user.Id, PasswordHash = user.PasswordHash });
        }
        else
        {
            credential.PasswordHash = user.PasswordHash;
        }

        await database.SaveChangesAsync(cancellationToken);
        return IdentityResult.Success;
    }

    public Task<OwnerAccount?> FindByNameAsync(string normalizedUserName, CancellationToken cancellationToken) =>
        FindAsync(database.Owners.Where(o => o.NormalizedUserName == normalizedUserName), cancellationToken);

    public Task<OwnerAccount?> FindByIdAsync(string userId, CancellationToken cancellationToken)
    {
        var id = Guid.Parse(userId);
        return FindAsync(database.Owners.Where(o => o.Id == id), cancellationToken);
    }

    private async Task<OwnerAccount?> FindAsync(IQueryable<Owner> owners, CancellationToken cancellationToken) =>
        await (from owner in owners
               join c in database.Credentials on owner.Id equals c.OwnerId into credentials
               from credential in credentials.DefaultIfEmpty()
               select new OwnerAccount
               {
                   Id = owner.Id,
                   UserName = owner.UserName,
                   NormalizedUserName = owner.NormalizedUserName,
                   PasswordHash = credential == null ? null : credential.PasswordHash,
               })
            .AsNoTracking()
            .SingleOrDefaultAsync(cancellationToken);

    public Task<string> GetUserIdAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        Task.FromResult(user.Id.ToString());

    public Task<string?> GetUserNameAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        Task.FromResult<string?>(user.UserName);

    public Task SetUserNameAsync(OwnerAccount user, string? userName, CancellationToken cancellationToken)
    {
        user.UserName = userName ?? "";
        return Task.CompletedTask;
    }

    public Task<string?> GetNormalizedUserNameAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        Task.FromResult<string?>(user.NormalizedUserName);

    public Task SetNormalizedUserNameAsync(
        OwnerAccount user, string? normalizedName, CancellationToken cancellationToken)
    {
        user.NormalizedUserName = normalizedName ?? "";
        return Task.CompletedTask;
    }

    public Task SetPasswordHashAsync(OwnerAccount user, string? passwordHash, CancellationToken cancellationToken)
    {
        user.PasswordHash = passwordHash;
        return Task.CompletedTask;
    }

    public Task<string?> GetPasswordHashAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        Task.FromResult(user.PasswordHash);

    public Task<bool> HasPasswordAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        Task.FromResult(user.PasswordHash is not null);

    public Task<IdentityResult> DeleteAsync(OwnerAccount user, CancellationToken cancellationToken) =>
        throw new NotSupportedException("The owner cannot be deleted.");

    public void Dispose()
    {
        // The context belongs to the request scope.
    }
}

/// <summary>No composition rules; only passwords that would be guessed first are refused.</summary>
internal sealed class GuessablePasswordValidator : IPasswordValidator<OwnerAccount>
{
    public const int MaximumLength = 128;

    public Task<IdentityResult> ValidateAsync(
        UserManager<OwnerAccount> manager, OwnerAccount user, string? password)
    {
        var errors = new List<IdentityError>();
        var value = password ?? "";

        if (value.Length > MaximumLength)
        {
            errors.Add(new IdentityError { Code = "PasswordTooLong" });
        }
        else if (CommonPasswords.Contains(value)
            || value.Distinct().Count() <= 1
            || string.Equals(value, user.UserName, StringComparison.OrdinalIgnoreCase))
        {
            errors.Add(new IdentityError { Code = "PasswordTooCommon" });
        }

        return Task.FromResult(errors.Count == 0 ? IdentityResult.Success : IdentityResult.Failed([.. errors]));
    }
}
