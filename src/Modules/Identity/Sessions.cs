using System.Buffers.Text;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>The token is given to the client once. Only its hash is kept.</summary>
public sealed record IssuedSession(Guid SessionId, string Token, DateTimeOffset ExpiresAt);

/// <param name="ProtectedUntil">Until when protected records are open, or none when they are closed.</param>
public sealed record SessionState(
    Guid SessionId, Guid OwnerId, bool Locked, Instant AuthenticatedAt, Instant? ProtectedUntil = null);

public sealed record SessionSummary(
    Guid Id, string Client, DateTimeOffset CreatedAt, DateTimeOffset LastActiveAt, bool Current, bool Locked);

/// <summary>Sessions live on the server, so ending one takes effect on the next request.</summary>
public sealed class Sessions
{
    public static readonly Duration IdleLock = Duration.FromMinutes(15);
    public static readonly Duration SlidingExpiry = Duration.FromDays(30);
    public static readonly Duration AbsoluteExpiry = Duration.FromDays(90);

    /// <summary>How long entering the password counts for a change that asks for it.</summary>
    public static readonly Duration RecentPassword = Duration.FromMinutes(15);

    /// <summary>How long protected records stay open without the owner doing anything.</summary>
    public static readonly Duration ProtectedIdle = Duration.FromMinutes(5);

    /// <summary>How long an approval waits for the change it was given for.</summary>
    public static readonly Duration ApprovalWindow = Duration.FromMinutes(2);

    private readonly IdentityStoreContext database;
    private readonly IClock clock;
    private readonly IChangeNotices notices;
    private readonly CredentialGate gate;
    private readonly IUnitOfWork unitOfWork;

    internal Sessions(
        IdentityStoreContext database, CredentialGate gate, IChangeNotices notices, IUnitOfWork unitOfWork,
        IClock clock)
    {
        this.database = database;
        this.gate = gate;
        this.unitOfWork = unitOfWork;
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

        var now = clock.GetCurrentInstant();
        var locked = IsLocked(session, now);
        return new SessionState(
            session.Id, session.OwnerId, locked, session.AuthenticatedAt,
            !locked && session.ProtectedUntil > now ? session.ProtectedUntil : null);
    }

    internal async Task<CredentialState?> StateAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var session = await database.Sessions.AsNoTracking()
            .SingleOrDefaultAsync(s => s.Id == sessionId, cancellationToken);
        return session is null || IsExpired(session, now)
            ? null
            : new CredentialState(
                IsLocked(session, now), now - session.AuthenticatedAt <= RecentPassword,
                !IsLocked(session, now) && session.ProtectedUntil > now);
    }

    internal Task ConfirmPasswordAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        return database.Sessions.Where(s => s.Id == sessionId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.AuthenticatedAt, now), cancellationToken);
    }

    internal async Task<Instant> OpenProtectedAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        Instant? until = clock.GetCurrentInstant() + ProtectedIdle;
        await database.Sessions.Where(s => s.Id == sessionId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.ProtectedUntil, until), cancellationToken);
        await AnnounceAsync(cancellationToken);
        return until.Value;
    }

    /// <summary>The owner is still using what they opened. What has closed stays closed.</summary>
    public async Task<Instant> KeepProtectedAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        Instant? until = now + ProtectedIdle;
        var kept = await database.Sessions
            .Where(s => s.Id == sessionId && s.LockedAt == null && s.ProtectedUntil > now)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.ProtectedUntil, until), cancellationToken);
        return kept > 0 ? until.Value : throw new RequestRefusedException("protected.closed", FailureKind.Forbidden);
    }

    public async Task CloseProtectedAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var closed = await database.Sessions.Where(s => s.Id == sessionId && s.ProtectedUntil != null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.ProtectedUntil, (Instant?)null), cancellationToken);
        if (closed > 0)
        {
            await AnnounceAsync(cancellationToken);
        }
    }

    internal async Task<Instant> ApproveAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        Instant? until = clock.GetCurrentInstant() + ApprovalWindow;
        await database.Sessions.Where(s => s.Id == sessionId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.ApprovedUntil, until), cancellationToken);
        return until.Value;
    }

    internal async Task<bool> SpendApprovalAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        return await database.Sessions.Where(s => s.Id == sessionId && s.ApprovedUntil > now)
            .ExecuteUpdateAsync(
                set => set.SetProperty(s => s.ApprovedUntil, (Instant?)null), cancellationToken) > 0;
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
            .ExecuteUpdateAsync(
                set => set.SetProperty(s => s.LockedAt, now).SetProperty(s => s.ProtectedUntil, (Instant?)null),
                cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    /// <summary>After the password has been checked again.</summary>
    internal async Task UnlockAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        await database.Sessions.Where(s => s.Id == sessionId).ExecuteUpdateAsync(
            set => set
                .SetProperty(s => s.LockedAt, (Instant?)null)
                .SetProperty(s => s.ProtectedUntil, (Instant?)null)
                .SetProperty(s => s.LastActiveAt, now)
                .SetProperty(s => s.AuthenticatedAt, now),
            cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    internal Task<bool> RevokeAsync(Guid sessionId, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await gate.ExclusiveAsync(cancel);
            var revoked = await database.Sessions.Where(s => s.Id == sessionId).ExecuteDeleteAsync(cancel) > 0;
            if (revoked)
            {
                await AnnounceAsync(cancel);
            }

            return revoked;
        }, cancellationToken);

    internal Task RevokeAllAsync(Guid? except, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await gate.ExclusiveAsync(cancel);
            await database.Sessions.Where(s => s.Id != except).ExecuteDeleteAsync(cancel);
            await AnnounceAsync(cancel);
            return true;
        }, cancellationToken);

    private Task AnnounceAsync(CancellationToken cancellationToken) =>
        notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Session), cancellationToken);

    internal static bool IsExpired(Session session, Instant now) =>
        now >= session.ExpiresAt || now - session.LastActiveAt >= SlidingExpiry;

    private static bool IsLocked(Session session, Instant now) =>
        session.LockedAt is not null || now - session.LastActiveAt >= IdleLock;

    private static byte[] Hash(string token) => Codes.Hash(token);
}
