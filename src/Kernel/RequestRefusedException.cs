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

    public static RequestRefusedException Field(string field, params string[] codes) =>
        new("request.invalid_fields") { Errors = new Dictionary<string, string[]> { [field] = codes } };
}
