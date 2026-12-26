using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

internal sealed record DeviceLabel(string Label);

/// <summary>A paired device may look after itself; touching another one takes the password.</summary>
internal sealed class RenameDevice(DeviceRegistry devices) : ICommandHandler
{
    public const string Name = "device.rename";

    public string Type => Name;

    public bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) =>
        context.FromPairedDevice && command.SubjectId != context.DeviceId;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "device.required");
        var label = DeviceRegistry.Label(command.PayloadAs<DeviceLabel>().Label);
        return await devices.RenameAsync(subject, label, cancellationToken)
            ? new CommandResult()
            : throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
    }
}

internal sealed class RevokeDevice(DeviceRegistry devices, SecurityLog log) : ICommandHandler
{
    public const string Name = "device.revoke";

    public string Type => Name;

    public bool EndsCredentials => true;

    public bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) =>
        context.FromPairedDevice && command.SubjectId != context.DeviceId;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "device.required");

        // Before the row goes, while its label can still be read.
        await log.RecordAsync(
            subject == context.DeviceId ? SecurityEventTypes.DeviceUnpairedItself : SecurityEventTypes.DeviceRevoked,
            SecurityLog.Owner, context.SessionId, await devices.LabelAsync(subject, cancellationToken),
            cancellationToken);
        return await devices.RevokeAsync(subject, context.DeviceId, cancellationToken)
            ? new CommandResult()
            : throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
    }
}
