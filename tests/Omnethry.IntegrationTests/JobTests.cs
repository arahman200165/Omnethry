using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Kernel;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class JobTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly JobScript script = new();
    private readonly ScriptedFaults faults = new();

    // No background worker: each test decides when work runs.
    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres, TestModule.Configure(script, faults));

    private static async Task EnqueueAsync(TestHost host, string kind, string? effectKey = null)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<IOutbox>().EnqueueAsync(
            new JobRequest(kind, effectKey ?? Guid.NewGuid().ToString(), JsonSerializer.SerializeToElement(new { })),
            Cancel);
    }

    private static async Task<bool> RunNextAsync(TestHost host)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel);
    }

    private static async Task<List<StoredJob>> JobsAsync(TestHost host)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<OperationsDbContext>()
            .Jobs.AsNoTracking().OrderBy(j => j.CreatedAt).ToListAsync(Cancel);
    }

    private static async Task<StoredJob> JobAsync(TestHost host) => Assert.Single(await JobsAsync(host));

    /// <summary>A transactional job whose database effect is owing one more job.</summary>
    private void OwesAFollowUp() => script.Behaviour = async (_, services, cancel) =>
        await services.GetRequiredService<IOutbox>().EnqueueAsync(
            new JobRequest(TestModule.Repeatable, "follow-up", JsonSerializer.SerializeToElement(new { })), cancel);

    [Fact]
    public async Task A_job_runs_once_and_its_status_can_be_read()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        while (await RunNextAsync(host))
        {
        }

        await EnqueueAsync(host, TestModule.Repeatable, "one");
        await EnqueueAsync(host, TestModule.Repeatable, "one");
        Assert.True(await RunNextAsync(host));
        Assert.False(await RunNextAsync(host));

        Assert.Single(script.Runs);
        var job = Assert.Single(await JobsAsync(host), j => j.Kind == TestModule.Repeatable);
        var view = await browser.GetAsync($"/api/v1/jobs/{job.Id}");
        Assert.Equal("succeeded", view.GetProperty("state").GetString());
        Assert.Equal(1, view.GetProperty("attempts").GetInt32());
        Assert.False(view.GetProperty("cancellable").GetBoolean());
        await (await browser.Client.GetAsync($"/api/v1/jobs/{Guid.NewGuid()}", Cancel))
            .AssertAsync(HttpStatusCode.NotFound, "resource.not_found");
    }

    [Fact]
    public async Task A_crash_before_the_acknowledgment_undoes_the_effect_and_it_is_done_once()
    {
        await using var host = await StartAsync();
        OwesAFollowUp();
        await EnqueueAsync(host, TestModule.Transactional);
        // As when the host is stopped: nothing gets to record a failure.
        faults.Arm(FaultPoints.JobBeforeAcknowledge, new OperationCanceledException());

        await Assert.ThrowsAsync<OperationCanceledException>(() => RunNextAsync(host));

        Assert.Equal(JobStates.Running, (await JobAsync(host)).State);
        Assert.False(await RunNextAsync(host));
        host.Clock.Advance(JobRunner.Lease);
        Assert.True(await RunNextAsync(host));
        var jobs = await JobsAsync(host);
        Assert.Equal((JobStates.Succeeded, 2), (jobs[0].State, jobs[0].Attempts));
        Assert.Equal(["follow-up"], jobs.Skip(1).Select(j => j.EffectKey));
    }

    [Fact]
    public async Task A_failing_job_backs_off_and_stops_after_eight_attempts()
    {
        await using var host = await StartAsync();
        script.Behaviour = (_, _, _) => throw new InvalidOperationException("Synthetic canary failure");
        await EnqueueAsync(host, TestModule.Repeatable);

        for (var attempt = 1; attempt <= JobRunner.MaxAttempts; attempt++)
        {
            Assert.True(await RunNextAsync(host));
            Assert.False(await RunNextAsync(host));
            host.Clock.Advance(Duration.FromHours(2));
        }

        var job = await JobAsync(host);
        Assert.Equal((JobStates.Failed, JobRunner.MaxAttempts, "job.failed"),
            (job.State, job.Attempts, job.ErrorCode));
        Assert.False(await RunNextAsync(host));
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains("canary", StringComparison.Ordinal));
    }

    [Fact]
    public async Task An_external_effect_that_may_have_happened_is_never_repeated()
    {
        await using var host = await StartAsync();
        script.Behaviour = (_, _, _) => throw new TimeoutException();
        await EnqueueAsync(host, TestModule.External);

        Assert.True(await RunNextAsync(host));
        host.Clock.Advance(Duration.FromDays(1));
        Assert.False(await RunNextAsync(host));

        Assert.Equal((JobStates.Unknown, "job.outcome_unknown"),
            ((await JobAsync(host)).State, (await JobAsync(host)).ErrorCode));
        Assert.Single(script.Runs);
    }

    [Fact]
    public async Task An_external_effect_known_not_to_have_happened_is_retried()
    {
        await using var host = await StartAsync();
        script.Behaviour = (run, _, _) =>
            run.Attempt == 1 ? throw new EffectNotPerformedException() : Task.CompletedTask;
        await EnqueueAsync(host, TestModule.External);

        Assert.True(await RunNextAsync(host));
        host.Clock.Advance(Duration.FromMinutes(1));
        Assert.True(await RunNextAsync(host));

        Assert.Equal(JobStates.Succeeded, (await JobAsync(host)).State);
    }

    [Fact]
    public async Task A_crash_during_an_external_effect_leaves_it_unknown()
    {
        await using var host = await StartAsync();
        await EnqueueAsync(host, TestModule.External);
        faults.Arm(FaultPoints.JobBeforeAcknowledge, new OperationCanceledException());
        await Assert.ThrowsAsync<OperationCanceledException>(() => RunNextAsync(host));

        host.Clock.Advance(JobRunner.Lease);
        Assert.True(await RunNextAsync(host));

        Assert.Equal(JobStates.Unknown, (await JobAsync(host)).State);
        Assert.Single(script.Runs);
    }

    [Theory]
    [InlineData(TestModule.Repeatable)]
    [InlineData(TestModule.Transactional)]
    public async Task A_worker_that_lost_its_lease_cannot_acknowledge(string kind)
    {
        await using var host = await StartAsync();
        var (entered, release) = (new TaskCompletionSource(), new TaskCompletionSource());
        script.Behaviour = async (run, _, _) =>
        {
            if (run.Attempt == 1)
            {
                entered.SetResult();
                await release.Task;
                throw new InvalidOperationException("The slow worker gives up.");
            }
        };
        await EnqueueAsync(host, kind);

        var slow = RunNextAsync(host);
        await entered.Task;
        host.Clock.Advance(JobRunner.Lease);
        // A transactional job is also held by a row lock, so it is not taken at all.
        Assert.Equal(kind == TestModule.Repeatable, await RunNextAsync(host));
        release.SetResult();
        await slow;

        var job = await JobAsync(host);
        Assert.Equal(kind == TestModule.Repeatable ? JobStates.Succeeded : JobStates.Pending, job.State);
    }

    [Fact]
    public async Task A_renewed_lease_keeps_other_workers_away()
    {
        await using var host = await StartAsync();
        var (renewed, release) = (new TaskCompletionSource(), new TaskCompletionSource());
        script.Behaviour = async (run, _, cancel) =>
        {
            host.Clock.Advance(JobRunner.Lease - Duration.FromSeconds(1));
            await run.RenewLeaseAsync(cancel);
            renewed.SetResult();
            await release.Task;
        };
        await EnqueueAsync(host, TestModule.Repeatable);

        var long_ = RunNextAsync(host);
        await renewed.Task;
        host.Clock.Advance(Duration.FromSeconds(30));
        Assert.False(await RunNextAsync(host));
        release.SetResult();
        await long_;

        Assert.Equal(JobStates.Succeeded, (await JobAsync(host)).State);
    }

    [Fact]
    public async Task Workers_running_together_take_each_job_once()
    {
        await using var host = await StartAsync();
        for (var i = 0; i < 20; i++)
        {
            await EnqueueAsync(host, TestModule.Repeatable);
        }

        await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            while (await RunNextAsync(host))
            {
            }
        }));

        Assert.Equal(20, script.Runs.Select(r => r.Id).Distinct().Count());
        Assert.Equal(20, script.Runs.Count);
    }

    [Fact]
    public async Task A_subscriber_hears_of_a_committed_event_once()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var response = await browser.CommandAsync(TestModule.Create, new { title = "Synthetic item" }, id);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        while (await RunNextAsync(host))
        {
        }

        var heard = Assert.Single(script.Events);
        Assert.Equal(("record.created", id, 1L), (heard.Kind, heard.SubjectId, heard.Revision));
    }

    [Fact]
    public async Task Finished_jobs_are_pruned_after_thirty_days_and_unknown_ones_are_kept()
    {
        await using var host = await StartAsync();
        await EnqueueAsync(host, TestModule.Repeatable);
        Assert.True(await RunNextAsync(host));
        script.Behaviour = (_, _, _) => throw new TimeoutException();
        await EnqueueAsync(host, TestModule.External);
        Assert.True(await RunNextAsync(host));
        host.Clock.Advance(Duration.FromDays(31));

        await using (var scope = host.Factory.Services.CreateAsyncScope())
        {
            foreach (var task in scope.ServiceProvider.GetServices<IRetentionTask>())
            {
                await task.PruneAsync(Cancel);
            }
        }

        Assert.Equal(JobStates.Unknown, (await JobAsync(host)).State);
    }
}
