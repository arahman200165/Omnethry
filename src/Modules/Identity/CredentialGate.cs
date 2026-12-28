using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>
/// Commands hold this shared and anything that ends a session or a device holds it alone, so a
/// credential cannot end between the moment a command checks it and the moment the command commits.
/// Both locks last until the transaction ends, and may only be taken inside one.
/// </summary>
internal sealed class CredentialGate(IdentityStoreContext database)
{
    private const string Key = "omnethry.credentials";

    public Task SharedAsync(CancellationToken cancellationToken) => database.Database.ExecuteSqlAsync(
        $"SELECT pg_advisory_xact_lock_shared(hashtextextended({Key}, 0))", cancellationToken);

    public Task ExclusiveAsync(CancellationToken cancellationToken) => database.Database.ExecuteSqlAsync(
        $"SELECT pg_advisory_xact_lock(hashtextextended({Key}, 0))", cancellationToken);
}

internal sealed class CredentialCheck(CredentialGate gate, Sessions sessions, DeviceRegistry devices) : ICredentialCheck
{
    public async Task<CredentialState> HoldAsync(
        CommandContext context, bool exclusive, CancellationToken cancellationToken)
    {
        await (exclusive ? gate.ExclusiveAsync(cancellationToken) : gate.SharedAsync(cancellationToken));
        var state = context.SessionId is { } sessionId
            ? await sessions.StateAsync(sessionId, cancellationToken)
            : await devices.StateAsync(context.DeviceId, cancellationToken);
        return state ?? throw new RequestRefusedException("auth.required", FailureKind.Unauthenticated);
    }
}

internal sealed class Approval(Sessions sessions, DeviceRegistry devices) : IApproval
{
    public async Task SpendAsync(CommandContext context, CancellationToken cancellationToken)
    {
        var approved = context.SessionId is { } sessionId
            ? await sessions.SpendApprovalAsync(sessionId, cancellationToken)
            : await devices.SpendApprovalAsync(context.DeviceId, cancellationToken);
        if (!approved)
        {
            throw new RequestRefusedException("auth.approval_required", FailureKind.Forbidden);
        }
    }
}
