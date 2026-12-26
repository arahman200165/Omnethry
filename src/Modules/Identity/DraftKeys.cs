using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;

namespace Omnethry.Modules.Identity;

/// <summary>A key is a secret of the host, so it is kept with the other ones and left out of backups.</summary>
public sealed class DraftKey
{
    public required Guid OwnerId { get; init; }

    public required byte[] Value { get; init; }
}

/// <param name="Key">32 bytes, base64. It is held in memory only, and asked for again after a lock.</param>
public sealed record DraftKeyReply(string Key);

/// <summary>
/// The key a browser encrypts its drafts with, if the owner chose to keep them there. Only an
/// unlocked browser session can ask for it, so stored drafts are unreadable without one.
/// </summary>
public sealed class DraftKeys(IdentityStoreContext database)
{
    public async Task<DraftKeyReply> GetAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var fresh = RandomNumberGenerator.GetBytes(32);

        // Two tabs asking at once must be given the same key.
        await database.Database.ExecuteSqlAsync(
            $"INSERT INTO identity_secrets.draft_key (owner_id, value) VALUES ({ownerId}, {fresh}) ON CONFLICT DO NOTHING",
            cancellationToken);
        var stored = await database.DraftKeys.AsNoTracking()
            .SingleAsync(k => k.OwnerId == ownerId, cancellationToken);
        return new DraftKeyReply(Convert.ToBase64String(stored.Value));
    }
}
