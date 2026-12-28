using Microsoft.Extensions.DependencyInjection;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public static class RecordsModule
{
    public const string CaptureKind = "capture";
    public const string NoteKind = "note";

    public static readonly ModuleManifest Manifest = new("records")
    {
        DependsOn = [new("operations"), new("search")],
        Schema = RecordsDbContext.Schema,
        RecordKinds =
        [
            new(CaptureKind, Sensitivity.Ordinary), new(NoteKind, Sensitivity.Ordinary) { HasText = true },
        ],
        Commands =
        [
            ArchiveRecord.Name, UnarchiveRecord.Name, TrashRecord.Name, RestoreRecord.Name, SetRecordSensitivity.Name,
            CreateCapture.Name, FileInboxEntry.Name, ReopenInboxEntry.Name, DeferInboxEntry.Name, ConvertRecord.Name,
            RenameRecord.Name, BulkRecords.Name, CreateNote.Name, SaveNote.Name, SaveNoteVersion.Name,
            RestoreNote.Name, AddRelation.Name, RemoveRelation.Name, TagRecord.Name, RenameTag.Name,
            DeleteTag.Name, SetLens.Name, AddAttachments.Name, RemoveAttachment.Name, RestoreAttachment.Name,
            DiscardAttachment.Name, SetFileSettings.Name, PurgeRecords.Name,
        ],
        Jobs = [PurgeFilesJob.JobKind],
        Events = RecordEvents.All,
    };

    public static IServiceCollection AddRecordsModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<RecordsDbContext>(RecordsDbContext.Schema);
        services.AddScoped<ISearchSource, RecordSearchSource>();
        services.AddScoped<RecordRegistry>();
        services.AddScoped<IRecordRegistry>(provider => provider.GetRequiredService<RecordRegistry>());
        services.AddScoped<IRecordReader, RecordReader>();
        services.AddScoped<IInboxSummary, InboxSummary>();
        services.AddScoped<IRecordContent, RecordContent>();
        services.AddScoped<LinkMasking>();
        services.AddScoped<Protection>();
        services.AddScoped<IRecordProtection>(provider => provider.GetRequiredService<Protection>());
        services.AddSingleton<TextKinds>();
        services.AddScoped<ICommandHandler, ArchiveRecord>();
        services.AddScoped<ICommandHandler, UnarchiveRecord>();
        services.AddScoped<ICommandHandler, TrashRecord>();
        services.AddScoped<ICommandHandler, RestoreRecord>();
        services.AddScoped<ICommandHandler, SetRecordSensitivity>();
        services.AddScoped<PurgeQueries>();
        services.AddScoped<ICommandHandler, PurgeRecords>();
        services.AddScoped<IJobHandler, PurgeFilesJob>();
        services.AddScoped<Inbox>();
        services.AddScoped<RecordQueries>();
        services.AddScoped<KnowledgeQueries>();
        services.AddScoped<HistoryQueries>();
        services.AddScoped<ICommandHandler, CreateCapture>();
        services.AddScoped<ICommandHandler, FileInboxEntry>();
        services.AddScoped<ICommandHandler, ReopenInboxEntry>();
        services.AddScoped<ICommandHandler, DeferInboxEntry>();
        services.AddScoped<ICommandHandler, ConvertRecord>();
        services.AddScoped<ICommandHandler, RenameRecord>();
        services.AddScoped<ICommandHandler, BulkRecords>();
        services.AddScoped<Notes>();
        services.AddScoped<Tags>();
        services.AddScoped<ICommandHandler, CreateNote>();
        services.AddScoped<ICommandHandler, SaveNote>();
        services.AddScoped<ICommandHandler, SaveNoteVersion>();
        services.AddScoped<ICommandHandler, RestoreNote>();
        services.AddScoped<ICommandHandler, AddRelation>();
        services.AddScoped<ICommandHandler, RemoveRelation>();
        services.AddScoped<ICommandHandler, TagRecord>();
        services.AddScoped<ICommandHandler, RenameTag>();
        services.AddScoped<ICommandHandler, DeleteTag>();
        services.AddScoped<ICommandHandler, SetLens>();
        services.AddScoped<Attachments>();
        services.AddScoped<FileQueries>();
        services.AddScoped<Uploads>();
        services.AddScoped<IRetentionTask, FileSweep>();
        services.AddScoped<IRetentionTask, RevisionCleanup>();
        services.AddScoped<ICommandHandler, AddAttachments>();
        services.AddScoped<ICommandHandler, RemoveAttachment>();
        services.AddScoped<ICommandHandler, RestoreAttachment>();
        services.AddScoped<ICommandHandler, DiscardAttachment>();
        services.AddScoped<ICommandHandler, SetFileSettings>();
        return services;
    }
}
