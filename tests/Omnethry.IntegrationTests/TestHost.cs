using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NodaTime;
using Omnethry.Infrastructure.Database;
using Omnethry.Modules.Identity;

namespace Omnethry.IntegrationTests;

internal sealed class FakeClock : IClock
{
    // Starts at the real time, so that cookie expiry dates are still in the future. The odd tick is
    // finer than PostgreSQL stores, so anything that assumes a stored time is unchanged fails here.
    private Instant now = Instant.FromUnixTimeTicks(
        SystemClock.Instance.GetCurrentInstant().ToUnixTimeTicks() / 10 * 10 + 7);

    public Instant GetCurrentInstant() => now;

    public void Advance(Duration by) => now += by;

    /// <summary>Only forwards of the real time, or cookies would already have expired.</summary>
    public void Set(Instant at) => now = at;
}

internal sealed class CapturingLogs : ILoggerProvider, ILogger
{
    public ConcurrentQueue<string> Lines { get; } = new();

    public ILogger CreateLogger(string categoryName) => this;

    public IDisposable? BeginScope<TState>(TState state)
        where TState : notnull => null;

    public bool IsEnabled(LogLevel logLevel) => true;

    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
        Func<TState, Exception?, string> formatter) => Lines.Enqueue(formatter(state, exception) + exception);

    public void Dispose()
    {
    }
}

/// <summary>A migrated host on its own database, with a clock the test can move.</summary>
internal sealed class TestHost : IAsyncDisposable
{
    public const string UserName = "synthetic-owner";
    public const string Password = "synthetic passphrase 1";

    private TestHost(WebApplicationFactory<Program> factory, TestDatabase database, FakeClock clock, CapturingLogs logs)
    {
        Factory = factory;
        Database = database;
        Clock = clock;
        Logs = logs;
    }

    public WebApplicationFactory<Program> Factory { get; }

    public TestDatabase Database { get; }

    public FakeClock Clock { get; }

    public CapturingLogs Logs { get; }

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <param name="kestrel">A real server with sockets and TLS, instead of the in-memory one.</param>
    public static async Task<TestHost> StartAsync(
        PostgresFixture postgres, Action<IWebHostBuilder>? configure = null, bool kestrel = false)
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        var clock = new FakeClock();
        var logs = new CapturingLogs();
        var factory = HostFactory.Create(database.Runtime, database.Migrator, clock: clock, logs: logs, configure: configure);
        if (kestrel)
        {
            factory.UseKestrel(0);
            factory.StartServer();
        }
        await factory.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);
        return new TestHost(factory, database, clock, logs);
    }

    /// <summary>One browser, with its own cookie jar.</summary>
    public Browser NewBrowser() => new(Factory.CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri("http://localhost"),
    }));

    public async Task<T> FromHostConsoleAsync<T>(Func<OwnerService, Task<T>> action)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        return await action(scope.ServiceProvider.GetRequiredService<OwnerService>());
    }

    public Task<string> SetupCodeAsync() => FromHostConsoleAsync(o => o.IssueSetupCodeAsync(Cancel));

    public async Task<string> ResetCodeAsync() =>
        (await FromHostConsoleAsync(o => o.IssueResetCodeAsync(Cancel))).Code;

    /// <summary>A claimed host and the browser that claimed it.</summary>
    public async Task<Browser> ClaimAsync()
    {
        var browser = NewBrowser();
        var response = await browser.PostAsync("/api/v1/setup/claim",
            new { setupCode = await SetupCodeAsync(), userName = UserName, password = Password });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        return browser;
    }

    public async Task<Browser> SignInAsync(string password = Password)
    {
        var browser = NewBrowser();
        var response = await browser.SignInAsync(password);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        return browser;
    }

    public async ValueTask DisposeAsync() => await Factory.DisposeAsync();
}

/// <summary>Behaves as the web client does: same origin, antiforgery token, host epoch.</summary>
internal sealed class Browser(HttpClient client)
{
    public const string Origin = "http://localhost";

    /// <summary>A retry must repeat it, so commands share one unless a test says otherwise.</summary>
    public static readonly DateTimeOffset OccurredAt = DateTimeOffset.UtcNow;

    public HttpClient Client => client;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async Task<string> AntiforgeryAsync() =>
        (await GetAsync("/api/v1/auth/antiforgery")).GetProperty("token").GetString()!;

    public async Task<JsonElement> GetAsync(string path)
    {
        var response = await client.GetAsync(path, Cancel);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    public Task<JsonElement> SessionAsync() => GetAsync("/api/v1/auth/session");

    public async Task<string> StatusAsync() => (await SessionAsync()).GetProperty("status").GetString()!;

    public async Task<Guid> EpochAsync() => (await SessionAsync()).GetProperty("epoch").GetGuid();

    public async Task<HttpResponseMessage> PostAsync(string path, object body, Guid? epoch = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
        request.Headers.Add("Origin", client.BaseAddress!.GetLeftPart(UriPartial.Authority));
        request.Headers.Add("X-Omnethry-Antiforgery", await AntiforgeryAsync());
        if (epoch is not null)
        {
            request.Headers.Add("If-Omnethry-Epoch", epoch.ToString());
        }

        return await client.SendAsync(request, Cancel);
    }

    public Task<HttpResponseMessage> SignInAsync(string password, string userName = TestHost.UserName) =>
        PostAsync("/api/v1/auth/sign-in", new { userName, password });

    public async Task<HttpResponseMessage> CommandAsync(
        string type, object? payload = null, Guid? subjectId = null, long? expectedRevision = null,
        Guid? commandId = null, Guid? epoch = null, DateTimeOffset? occurredAt = null) =>
        await PostAsync("/api/v1/commands", new
        {
            commandId = commandId ?? Guid.NewGuid(),
            epoch = epoch ?? await EpochAsync(),
            type,
            version = 1,
            subjectId,
            expectedRevision,
            occurredAt = occurredAt ?? OccurredAt,
            payload = payload ?? new { },
        });

    public async Task<List<string>> GenerateRecoveryCodesAsync(string? password = null)
    {
        var response = await PostAsync("/api/v1/auth/recovery-codes", new { password }, await EpochAsync());
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        return [.. body.GetProperty("codes").EnumerateArray().Select(c => c.GetString()!)];
    }
}

internal static class Problems
{
    public static async Task<string> CodeAsync(this HttpResponseMessage response)
    {
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        return body.GetProperty("code").GetString()!;
    }

    public static async Task AssertAsync(this HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(code, await response.CodeAsync());
    }
}
