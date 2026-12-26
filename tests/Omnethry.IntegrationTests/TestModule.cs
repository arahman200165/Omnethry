using System.Collections.Concurrent;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Omnethry.Kernel;

namespace Omnethry.IntegrationTests;

/// <summary>Lets a test stop the host at a named point.</summary>
internal sealed class ScriptedFaults : IFaultPoints
{
    private readonly ConcurrentDictionary<string, Exception> armed = new();

    /// <summary>The next time the point is reached, and only then.</summary>
    public void Arm(string point, Exception? fault = null) =>
        armed[point] = fault ?? new InvalidOperationException("Injected fault.");

    public Task ReachAsync(string point, CancellationToken cancellationToken) =>
        armed.TryRemove(point, out var fault) ? Task.FromException(fault) : Task.CompletedTask;
}

/// <summary>What the test jobs do, and what they were asked to do.</summary>
internal sealed class JobScript
{
    public Func<JobRun, IServiceProvider, CancellationToken, Task> Behaviour { get; set; } =
        (_, _, _) => Task.CompletedTask;

    public ConcurrentQueue<JobRun> Runs { get; } = new();

    public ConcurrentQueue<RecordedEvent> Events { get; } = new();
}

/// <summary>
/// A record kind that exists only in tests, so that the pipeline can be proved before there are
/// real records.
/// </summary>
internal static class TestModule
{
    public const string Kind = "test.item";
    public const string Create = "test.item.create";
    public const string Rename = "test.item.rename";
    public const string Transactional = "test.transactional";
    public const string Repeatable = "test.repeatable";
    public const string External = "test.external";
    public const string Listener = "test.listener";

    public static Action<IWebHostBuilder> Configure(
        JobScript? script = null, ScriptedFaults? faults = null, bool worker = false) =>
        builder =>
        {
            builder.UseSetting("Jobs:Enabled", worker ? "true" : "false");
            builder.ConfigureTestServices(services =>
            {
                var scripted = script ?? new JobScript();
                services.AddSingleton(new ModuleManifest("test")
                {
                    DependsOn = [new("records")],
                    RecordKinds = [new(Kind, Sensitivity.Private)],
                    Commands = [Create, Rename],
                    Jobs = [Transactional, Repeatable, External],
                    Subscribers = [Listener],
                });
                services.AddScoped<ICommandHandler, CreateItem>();
                services.AddScoped<ICommandHandler, RenameItem>();
                AddJob(services, scripted, Transactional, JobEffect.Transactional);
                AddJob(services, scripted, Repeatable, JobEffect.Repeatable);
                AddJob(services, scripted, External, JobEffect.External);
                services.AddSingleton<IEventSubscriber>(new TestListener(scripted));
                if (faults is not null)
                {
                    services.AddSingleton<IFaultPoints>(faults);
                }
            });
        };

    private static void AddJob(IServiceCollection services, JobScript script, string kind, JobEffect effect) =>
        services.AddScoped<IJobHandler>(provider => new ScriptedJob(kind, effect, script, provider));

    private sealed record ItemPayload(string Title, bool Explode = false);

    private sealed class CreateItem(IRecordRegistry records) : ICommandHandler
    {
        public string Type => Create;

        public async Task<CommandResult> ExecuteAsync(
            CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
        {
            var payload = command.PayloadAs<ItemPayload>();
            var revision = await records.CreateAsync(
                new NewRecord(command.SubjectId!.Value, Kind, payload.Title), context, cancellationToken);
            return payload.Explode
                ? throw new InvalidOperationException("The module failed after the record was written.")
                : new CommandResult(revision);
        }
    }

    private sealed class RenameItem(IRecordRegistry records) : ICommandHandler
    {
        public string Type => Rename;

        public async Task<CommandResult> ExecuteAsync(
            CommandEnvelope command, CommandContext context, CancellationToken cancellationToken) =>
            new(await records.ReviseAsync(
                command.SubjectId!.Value, Kind, command.ExpectedRevision!.Value,
                new RecordChange(command.PayloadAs<ItemPayload>().Title, []), context, cancellationToken));
    }

    private sealed class ScriptedJob(string kind, JobEffect effect, JobScript script, IServiceProvider services)
        : IJobHandler
    {
        public string Kind => kind;

        public JobEffect Effect => effect;

        public Task RunAsync(JobRun job, CancellationToken cancellationToken)
        {
            script.Runs.Enqueue(job);
            return script.Behaviour(job, services, cancellationToken);
        }
    }

    private sealed class TestListener(JobScript script) : IEventSubscriber
    {
        public string Name => Listener;

        public JobEffect Effect => JobEffect.Transactional;

        public bool Accepts(string eventKind) => eventKind == "record.created";

        public Task HandleAsync(RecordedEvent recorded, CancellationToken cancellationToken)
        {
            script.Events.Enqueue(recorded);
            return Task.CompletedTask;
        }
    }
}
