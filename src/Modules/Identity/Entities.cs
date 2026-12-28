using NodaTime;

namespace Omnethry.Modules.Identity;

// Two schemas. `identity` is part of a backup. `identity_secrets` holds what a restore must not
// bring back: password and code verifiers, sessions and attempt counters.

/// <summary>The one owner. Enrollment stays closed as long as this row exists.</summary>
internal sealed class Owner
{
    public required Guid Id { get; init; }

    public bool Singleton { get; private set; } = true;

    public required string UserName { get; set; }

    public required string NormalizedUserName { get; set; }

    public required Instant ClaimedAt { get; init; }

    public Instant? RecoveryCodesConfirmedAt { get; set; }

    public Instant? SetupCompletedAt { get; set; }
}

internal sealed class OwnerPreferences
{
    public required Guid OwnerId { get; init; }

    public required string Language { get; set; }

    public required string Region { get; set; }

    public required string TimeZone { get; set; }

    public required WeekDay WeekStart { get; set; }

    public required string Currency { get; set; }

    public required ThemeChoice Theme { get; set; }

    public long Revision { get; set; } = 1;

    public required Instant UpdatedAt { get; set; }
}

/// <summary>Identifiers only, so that the log can never leak content.</summary>
internal sealed class SecurityEvent
{
    public required Guid Id { get; init; }

    public required Instant OccurredAt { get; init; }

    public required string Type { get; init; }

    public required string Actor { get; init; }

    public Guid? SessionId { get; init; }

    public string? ClientLabel { get; init; }
}

internal sealed class Credential
{
    public required Guid OwnerId { get; init; }

    public required string PasswordHash { get; set; }
}

internal sealed class RecoveryCode
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required byte[] CodeHash { get; init; }

    public required Instant CreatedAt { get; init; }

    public Instant? UsedAt { get; set; }
}

internal sealed class Session
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required byte[] TokenHash { get; init; }

    public required string ClientLabel { get; init; }

    public required Instant CreatedAt { get; init; }

    public required Instant AuthenticatedAt { get; set; }

    public required Instant LastActiveAt { get; set; }

    public Instant? LockedAt { get; set; }

    /// <summary>Until when protected records are open here, or none when they are closed.</summary>
    public Instant? ProtectedUntil { get; set; }

    /// <summary>Until when one change that needs approval may be made, or none.</summary>
    public Instant? ApprovedUntil { get; set; }

    public required Instant ExpiresAt { get; init; }
}

/// <summary>A paired phone or tablet. A restore leaves these behind, so each pairs again.</summary>
internal sealed class Device
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Label { get; set; }

    /// <summary>SubjectPublicKeyInfo of the key that never leaves the device.</summary>
    public required byte[] PublicKey { get; init; }

    public required Instant PairedAt { get; init; }

    public required Instant LastContactAt { get; set; }

    /// <summary>When the owner last entered the password on this device.</summary>
    public Instant? AuthenticatedAt { get; set; }

    /// <summary>Until when protected records are open here, or none when they are closed.</summary>
    public Instant? ProtectedUntil { get; set; }

    /// <summary>Until when one change that needs approval may be made, or none.</summary>
    public Instant? ApprovedUntil { get; set; }

    /// <summary>
    /// The public half of a key that the phone uses only after its owner's fingerprint, or none. It
    /// was added with the password.
    /// </summary>
    public byte[]? FingerprintKey { get; set; }

    /// <summary>What the phone may sign once to prove the fingerprint, and until when.</summary>
    public string? Challenge { get; set; }

    public Instant? ChallengeUntil { get; set; }

    public required byte[] RefreshTokenHash { get; set; }

    public byte[]? PreviousRefreshTokenHash { get; set; }

    public required byte[] AccessTokenHash { get; set; }

    public required Instant AccessExpiresAt { get; set; }

    /// <summary>How many captures the device last said it had not sent.</summary>
    public int? PendingCaptures { get; set; }

    public Instant? PendingReportedAt { get; set; }
}

/// <summary>
/// What a device was called. It outlives the pairing, so that history can still say which phone
/// did something, and it is backed up where the pairing is not.
/// </summary>
internal sealed class DeviceName
{
    public required Guid DeviceId { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Label { get; set; }
}

/// <summary>
/// A device the owner unpaired from elsewhere. Its key is kept so that the host can tell it so, and
/// only it: a device that is told this deletes what it had not sent.
/// </summary>
internal sealed class RevokedDevice
{
    public required Guid DeviceId { get; init; }

    public required byte[] PublicKey { get; init; }

    public required Instant RevokedAt { get; init; }
}

/// <summary>
/// A one-use code: issued at the host console to claim it or reset the password, or from a signed-in
/// session to pair a device.
/// </summary>
internal sealed class HostCode
{
    public required string Purpose { get; init; }

    public required byte[] CodeHash { get; set; }

    public required Instant ExpiresAt { get; set; }

    public int FailedAttempts { get; set; }
}

internal sealed class AttemptThrottle
{
    public required string Scope { get; init; }

    public int Failures { get; set; }

    public Instant? BlockedUntil { get; set; }
}
