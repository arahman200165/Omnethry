using System.Buffers.Text;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>The token is given to the client once. Only its hash is kept.</summary>
public sealed record IssuedSession(Guid SessionId, string Token, DateTimeOffset ExpiresAt);

public sealed record SessionState(Guid SessionId, Guid OwnerId, bool Locked, Instant AuthenticatedAt);

public sealed record SessionSummary(
    Guid Id, string Client, DateTimeOffset CreatedAt, DateTimeOffset LastActiveAt, bool Current, bool Locked);

/// <summary>Sessions live on the server, so ending one takes effect on the next request.</summary>
public sealed class Sessions
{
    public static readonly Duration IdleLock = Duration.FromMinutes(15);
    public static readonly Duration SlidingExpiry = Duration.FromDays(30);
    public static readonly Duration AbsoluteExpiry = Duration.FromDays(90);

    private readonly IdentityStoreContext database;
    private readonly IClock clock;
    private readonly IChangeNotices notices;

    public Sessions(IdentityStoreContext database, IChangeNotices notices, IClock clock)
    {
        this.database = database;
        this.notices = notices;
        this.clock = clock;
    }

    public async Task<SessionState?> ResolveAsync(string token, CancellationToken cancellationToken)
    {
        var hash = Hash(token);
        var session = await database.Sessions.AsNoTracking()
            .SingleOrDefaultAsync(s => s.TokenHash == hash, cancellationToken);
        if (session is null || IsExpired(session, clock.GetCurrentInstant()))
        {
            return null;
        }

        return new SessionState(
            session.Id, session.OwnerId, IsLocked(session, clock.GetCurrentInstant()), session.AuthenticatedAt);
    }

    /// <summary>The owner used this session. A locked session cannot be kept alive this way.</summary>
    public async Task ActivityAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var idleSince = now - IdleLock;
        var touched = await database.Sessions
            .Where(s => s.Id == sessionId && s.LockedAt == null && s.LastActiveAt > idleSince)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.LastActiveAt, now), cancellationToken);
        if (touched == 0)
        {
            throw new RequestRefusedException("session.locked", FailureKind.Locked);
        }
    }

    public async Task<IReadOnlyList<SessionSummary>> ListAsync(Guid current, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var sessions = await database.Sessions.AsNoTracking()
            .OrderByDescending(s => s.LastActiveAt)
            .ToListAsync(cancellationToken);
        return
        [
            .. sessions.Where(s => !IsExpired(s, now)).Select(s => new SessionSummary(
                s.Id, s.ClientLabel, s.CreatedAt.ToDateTimeOffset(), s.LastActiveAt.ToDateTimeOffset(),
                s.Id == current, IsLocked(s, now))),
        ];
    }

    internal async Task<IssuedSession> CreateAsync(
        Guid ownerId, string clientLabel, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var token = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
        var session = new Session
        {
            Id = OpaqueId.New(),
            OwnerId = ownerId,
            TokenHash = Hash(token),
            ClientLabel = clientLabel,
            CreatedAt = now,
            AuthenticatedAt = now,
            LastActiveAt = now,
            ExpiresAt = now + AbsoluteExpiry,
        };
        database.Sessions.Add(session);
        await database.SaveChangesAsync(cancellationToken);
        await AnnounceAsync(cancellationToken);
        return new IssuedSession(session.Id, token, session.ExpiresAt.ToDateTimeOffset());
    }

    internal async Task LockAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        Instant? now = clock.GetCurrentInstant();
        await database.Sessions.Where(s => s.Id == sessionId && s.LockedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.LockedAt, now), cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    /// <summary>After the password has been checked again.</summary>
    internal async Task UnlockAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        await database.Sessions.Where(s => s.Id == sessionId).ExecuteUpdateAsync(
            set => set
                .SetProperty(s => s.LockedAt, (Instant?)null)
                .SetProperty(s => s.LastActiveAt, now)
                .SetProperty(s => s.AuthenticatedAt, now),
            cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    internal async Task<bool> RevokeAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var revoked = await database.Sessions.Where(s => s.Id == sessionId)
            .ExecuteDeleteAsync(cancellationToken) > 0;
        if (revoked)
        {
            await AnnounceAsync(cancellationToken);
        }

        return revoked;
    }

    internal async Task RevokeAllAsync(Guid? except, CancellationToken cancellationToken)
    {
        await database.Sessions.Where(s => s.Id != except).ExecuteDeleteAsync(cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    private Task AnnounceAsync(CancellationToken cancellationToken) =>
        notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Session), cancellationToken);

    internal static bool IsExpired(Session session, Instant now) =>
        now >= session.ExpiresAt || now - session.LastActiveAt >= SlidingExpiry;

    private static bool IsLocked(Session session, Instant now) =>
        session.LockedAt is not null || now - session.LastActiveAt >= IdleLock;

    private static byte[] Hash(string token) => Codes.Hash(token);
}
