using NodaTime;

namespace Omnethry.Kernel;

/// <summary>Why a request was refused. The host turns each kind into a status code.</summary>
public enum FailureKind
{
    Invalid,
    Unauthenticated,
    Forbidden,
    NotFound,
    Conflict,
    Locked,
    PreconditionRequired,
    Throttled,

    /// <summary>The host cannot do this now, but may later.</summary>
    Unavailable,

    /// <summary>There is no room for it.</summary>
    InsufficientStorage,
}

/// <summary>
/// An expected refusal with a stable machine code. It carries no record content, so it is safe
/// to return to a client.
/// </summary>
public sealed class RequestRefusedException(string code, FailureKind kind = FailureKind.Invalid) : Exception(code)
{
    public string Code { get; } = code;

    public FailureKind Kind { get; } = kind;

    /// <summary>Field names to error codes, never to the values that were refused.</summary>
    public IReadOnlyDictionary<string, string[]>? Errors { get; init; }

    public Duration? RetryAfter { get; init; }

    /// <summary>A value that would be accepted instead, such as the next time the clock shows.</summary>
    public string? Suggestion { get; init; }

    /// <summary>Record IDs that explain the refusal, such as the way round a forbidden cycle.</summary>
    public IReadOnlyList<Guid>? Path { get; init; }

    /// <summary>
    /// Identifies the revision a stale change collided with. Reading it is authorized separately.
    /// </summary>
    public string? ComparisonToken { get; init; }

    public static RequestRefusedException RevisionConflict(object subject, long currentRevision) =>
        new("revision_conflict", FailureKind.Conflict)
        {
            ComparisonToken = Convert.ToBase64String(
                    System.Text.Encoding.UTF8.GetBytes(FormattableString.Invariant($"{subject}:{currentRevision}")))
                .TrimEnd('=').Replace('+', '-').Replace('/', '_'),
        };

    public static RequestRefusedException Field(string field, params string[] codes) =>
        new("request.invalid_fields") { Errors = new Dictionary<string, string[]> { [field] = codes } };
}
