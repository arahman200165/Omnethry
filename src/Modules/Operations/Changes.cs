using System.Collections.Concurrent;
using System.Text.Json;
using System.Threading.Channels;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Hands notices to the clients connected to this process. It keeps none.</summary>
public sealed class ChangeHub
{
    /// <summary>A bulk command publishes up to one notice per record at once.</summary>
    private const int Backlog = 1024;

    private readonly ConcurrentDictionary<Guid, Channel<ChangeNotice>> listeners = new();

    public Subscription Subscribe()
    {
        var id = Guid.NewGuid();
        var channel = Channel.CreateBounded<ChangeNotice>(Backlog);
        listeners[id] = channel;
        return new Subscription(channel.Reader, () => listeners.TryRemove(id, out _));
    }

    public void Publish(ChangeNotice notice)
    {
        foreach (var (id, channel) in listeners)
        {
            // A listener that fell behind is closed. It reconnects and reads everything again.
            if (!channel.Writer.TryWrite(notice))
            {
                channel.Writer.TryComplete();
                listeners.TryRemove(id, out _);
            }
        }
    }

    public sealed class Subscription(ChannelReader<ChangeNotice> notices, Action close) : IDisposable
    {
        public ChannelReader<ChangeNotice> Notices => notices;

        public void Dispose() => close();
    }
}

internal sealed class ChangeNotices(IOutbox jobs) : IChangeNotices
{
    public const string JobKind = "changes.publish";

    public Task AnnounceAsync(ChangeNotice notice, CancellationToken cancellationToken) =>
        jobs.EnqueueAsync(
            new JobRequest(JobKind, $"{JobKind}:{Guid.NewGuid():N}", JsonSerializer.SerializeToElement(notice)),
            cancellationToken);
}

internal sealed class PublishChange(ChangeHub hub) : IJobHandler
{
    public string Kind => ChangeNotices.JobKind;

    public JobEffect Effect => JobEffect.Repeatable;

    public Task RunAsync(JobRun job, CancellationToken cancellationToken)
    {
        hub.Publish(job.Payload.Deserialize<ChangeNotice>()!);
        return Task.CompletedTask;
    }
}

internal sealed class RecordChangeRelay(ChangeHub hub) : IEventSubscriber
{
    public const string SubscriberName = "changes";

    public string Name => SubscriberName;

    public JobEffect Effect => JobEffect.Repeatable;

    public bool Accepts(string eventKind) => eventKind.StartsWith("record.", StringComparison.Ordinal);

    public Task HandleAsync(RecordedEvent recorded, CancellationToken cancellationToken)
    {
        hub.Publish(new ChangeNotice(ChangeTopics.Record, recorded.SubjectId, recorded.Revision));
        return Task.CompletedTask;
    }
}
