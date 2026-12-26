using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using NodaTime;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class ChangeStreamTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static object Values(string currency) => new
    {
        language = "en",
        region = "en-US",
        timeZone = "UTC",
        weekStart = "monday",
        currency,
        theme = "system",
    };

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres, builder =>
    {
        TestModule.Configure(worker: true)(builder);
        builder.UseSetting("Changes:HeartbeatSeconds", "0.2");
    });

    /// <summary>Reads the stream as a browser would, without the heartbeats.</summary>
    private sealed class Listener(HttpResponseMessage response, StreamReader reader) : IDisposable
    {
        public static async Task<Listener> OpenAsync(Browser browser)
        {
            var response = await browser.Client.GetAsync(
                "/api/v1/changes", HttpCompletionOption.ResponseHeadersRead, Cancel);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("text/event-stream", response.Content.Headers.ContentType!.MediaType);
            var listener = new Listener(response, new StreamReader(await response.Content.ReadAsStreamAsync(Cancel)));
            // The first ping says the host is now listening.
            Assert.Equal("ping", (await listener.ReadAsync())!.Value.GetProperty("topic").GetString());
            return listener;
        }

        private async Task<JsonElement?> ReadAsync()
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(Cancel);
            limit.CancelAfter(TimeSpan.FromSeconds(15));
            while (await reader.ReadLineAsync(limit.Token) is { } line)
            {
                if (line.StartsWith("data: ", StringComparison.Ordinal))
                {
                    return JsonDocument.Parse(line["data: ".Length..]).RootElement.Clone();
                }
            }

            return null;
        }

        /// <returns>The next notice, or null when the host has closed the stream.</returns>
        public async Task<JsonElement?> NextAsync()
        {
            while (await ReadAsync() is { } notice)
            {
                if (notice.GetProperty("topic").GetString() != "ping")
                {
                    return notice;
                }
            }

            return null;
        }

        public async Task<string?> TopicAsync() => (await NextAsync())?.GetProperty("topic").GetString();

        public async Task UntilAsync(string topic)
        {
            while (await TopicAsync() is { } heard)
            {
                if (heard == topic)
                {
                    return;
                }
            }

            Assert.Fail($"The stream closed before a '{topic}' notice.");
        }

        public void Dispose()
        {
            reader.Dispose();
            response.Dispose();
        }
    }

    private static async Task CommandAsync(
        Browser browser, string type, object? payload = null, Guid? subjectId = null, long? revision = null)
    {
        var response = await browser.CommandAsync(type, payload, subjectId, revision);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static async Task<Guid> SessionIdAsync(Browser browser) =>
        (await browser.SessionAsync()).GetProperty("sessionId").GetGuid();

    [Fact]
    public async Task Listeners_hear_what_changed_and_never_its_content()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var other = await host.SignInAsync();
        using var listener = await Listener.OpenAsync(browser);
        var id = Guid.CreateVersion7();

        await CommandAsync(other, TestModule.Create, new { title = "Synthetic canary title" }, id);
        var notice = (await listener.NextAsync())!.Value;
        while (notice.GetProperty("topic").GetString() != "record")
        {
            notice = (await listener.NextAsync())!.Value;
        }

        Assert.Equal(id, notice.GetProperty("id").GetGuid());
        Assert.Equal(1, notice.GetProperty("revision").GetInt64());
        Assert.DoesNotContain("canary", notice.ToString(), StringComparison.Ordinal);

        await CommandAsync(other, "preferences.update", Values("EUR"), revision: 1);
        await listener.UntilAsync("preferences");
    }

    [Fact]
    public async Task A_bulk_change_is_heard_as_one_notice_that_names_no_record()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var other = await host.SignInAsync();
        var items = new List<object>();
        for (var i = 0; i < 20; i++)
        {
            items.Add(new { id = await CreateItemAsync(other), revision = 1 });
        }

        // Past the notices for the creations.
        using var listener = await Listener.OpenAsync(browser);
        await CommandAsync(other, "preferences.update", Values("EUR"), revision: 1);
        await listener.UntilAsync("preferences");

        await CommandAsync(other, "record.bulk", new { action = "archive", items });
        var notice = (await listener.NextAsync())!.Value;
        while (notice.GetProperty("topic").GetString() != "record")
        {
            notice = (await listener.NextAsync())!.Value;
        }

        Assert.Equal(JsonValueKind.Null, notice.GetProperty("id").ValueKind);
    }

    [Fact]
    public async Task A_locked_session_hears_only_about_sessions()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var other = await host.SignInAsync();
        using var listener = await Listener.OpenAsync(browser);

        await CommandAsync(browser, "session.lock", subjectId: await SessionIdAsync(browser));
        await listener.UntilAsync("session");
        await CommandAsync(other, "preferences.update", Values("EUR"), revision: 1);
        await CommandAsync(other, "record.archive", subjectId: await CreateItemAsync(other), revision: 1);
        await CommandAsync(other, "session.revoke_all");

        // Everything up to the end of the stream.
        var heard = new List<string>();
        while (await listener.TopicAsync() is { } topic)
        {
            heard.Add(topic);
        }

        Assert.NotEmpty(heard);
        Assert.All(heard, topic => Assert.Equal("session", topic));
    }

    private static async Task<Guid> CreateItemAsync(Browser browser)
    {
        var id = Guid.CreateVersion7();
        await CommandAsync(browser, TestModule.Create, new { title = "Synthetic item" }, id);
        return id;
    }

    [Fact]
    public async Task Signing_out_everywhere_tells_a_listener_and_closes_its_stream()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var other = await host.SignInAsync();
        using var listener = await Listener.OpenAsync(browser);

        await CommandAsync(other, "session.revoke_all");

        await listener.UntilAsync("session");
        Assert.Null(await listener.NextAsync());
        Assert.Equal("signedOut", await browser.StatusAsync());
    }

    [Fact]
    public async Task Listening_does_not_hold_off_the_idle_lock()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        using var listener = await Listener.OpenAsync(browser);

        host.Clock.Advance(Duration.FromMinutes(16));

        await listener.UntilAsync("session");
        Assert.Equal("locked", await browser.StatusAsync());
    }

    [Fact]
    public async Task A_console_reset_reaches_the_running_host()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        using var listener = await Listener.OpenAsync(browser);

        await host.ResetCodeAsync();

        await listener.UntilAsync("session");
    }

    [Fact]
    public async Task The_stream_needs_a_session()
    {
        await using var host = await StartAsync();

        var response = await host.NewBrowser().Client.GetAsync("/api/v1/changes", Cancel);

        await response.AssertAsync(HttpStatusCode.Unauthorized, "auth.required");
    }
}
