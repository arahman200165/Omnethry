using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

internal sealed record RebuildStep(Guid Run, int Step);

/// <summary>
/// Fills the table that is not being read, a batch at a time so that other work gets its turn,
/// then reads it instead. Changes made meanwhile are written to both.
/// </summary>
internal sealed class IndexRebuild(
    SearchDbContext database,
    SearchIndexer indexer,
    ISearchSource source,
    IOutbox jobs,
    IChangeNotices notices,
    IClock clock)
{
    public const string JobKind = "search.rebuild";

    private const int BatchSize = 500;

    /// <summary>Starts again from nothing, replacing a rebuild that is already under way.</summary>
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await indexer.HoldAsync(exclusive: true, cancellationToken);
        var state = await database.State.SingleAsync(cancellationToken);
        var target = SearchIndexer.Table(SearchIndexer.Other(state.Active));
        await indexer.ExecuteAsync($"DELETE FROM {target}", cancellationToken);
        await indexer.ExecuteAsync(
            $"DELETE FROM {SearchIndexer.Words(SearchIndexer.Other(state.Active))}", cancellationToken);
        await indexer.ExecuteAsync("DELETE FROM search.tag", cancellationToken);
        await indexer.PutTagsAsync(await source.TagsAsync(cancellationToken), cancellationToken);
        state.State = IndexState.Building;
        state.RunId = Guid.CreateVersion7();
        state.Cursor = Guid.Empty;
        state.Done = 0;
        await database.SaveChangesAsync(cancellationToken);
        await EnqueueAsync(new RebuildStep(state.RunId, 0), cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Search), cancellationToken);
    }

    public async Task StepAsync(RebuildStep step, CancellationToken cancellationToken)
    {
        await indexer.HoldAsync(exclusive: true, cancellationToken);
        var state = await database.State.SingleAsync(cancellationToken);
        if (state.RunId != step.Run || state.State != IndexState.Building)
        {
            return;
        }

        var target = SearchIndexer.Other(state.Active);
        var ids = await source.IdsAfterAsync(state.Cursor, BatchSize, cancellationToken);
        if (ids.Count > 0)
        {
            await indexer.IndexAsync(ids, target, cancellationToken);
            state.Cursor = ids[^1];
            state.Done += ids.Count;
        }

        if (ids.Count == BatchSize)
        {
            await database.SaveChangesAsync(cancellationToken);
            await EnqueueAsync(step with { Step = step.Step + 1 }, cancellationToken);
            return;
        }

        // Every record must be there before anything is read from it.
        var indexed = await indexer.CountAsync(target, cancellationToken);
        if (indexed != await source.CountAsync(cancellationToken))
        {
            state.State = IndexState.Failed;
        }
        else
        {
            await indexer.ExecuteAsync($"DELETE FROM {SearchIndexer.Table(state.Active)}", cancellationToken);
            await indexer.ExecuteAsync($"DELETE FROM {SearchIndexer.Words(state.Active)}", cancellationToken);
            state.Active = target;
            state.State = IndexState.Idle;
            state.BuiltAt = clock.GetCurrentInstant();
        }

        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Search), cancellationToken);
    }

    private Task EnqueueAsync(RebuildStep step, CancellationToken cancellationToken) =>
        jobs.EnqueueAsync(
            new JobRequest(JobKind, $"{JobKind}:{step.Run:N}:{step.Step}", JsonSerializer.SerializeToElement(step)),
            cancellationToken);
}

internal sealed class RebuildSearch(IndexRebuild rebuild) : ICommandHandler
{
    public const string Name = "search.rebuild";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        await rebuild.StartAsync(cancellationToken);
        return new CommandResult();
    }
}

internal sealed class RebuildJob(IndexRebuild rebuild) : IJobHandler
{
    public string Kind => IndexRebuild.JobKind;

    public JobEffect Effect => JobEffect.Transactional;

    public Task RunAsync(JobRun job, CancellationToken cancellationToken) =>
        rebuild.StepAsync(job.Payload.Deserialize<RebuildStep>()!, cancellationToken);
}

/// <summary>Builds the index of records that were there before it was.</summary>
internal sealed class FirstBuild(
    SearchDbContext database, IndexRebuild rebuild, ISearchSource source, IUnitOfWork unitOfWork, IClock clock)
    : IRetentionTask
{
    public Task PruneAsync(CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            var state = await database.State.SingleAsync(cancel);
            if (state.BuiltAt is not null || state.State == IndexState.Building)
            {
                return false;
            }

            if (await source.CountAsync(cancel) == 0)
            {
                state.BuiltAt = clock.GetCurrentInstant();
                await database.SaveChangesAsync(cancel);
                return false;
            }

            await rebuild.StartAsync(cancel);
            return true;
        }, cancellationToken);
}
