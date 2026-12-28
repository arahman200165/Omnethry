using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;
using Omnethry.Modules.Records;

namespace Omnethry.IntegrationTests;

internal sealed class FakeDisk : IDiskSpace
{
    public long Free { get; set; } = 1L << 40;

    public long AvailableBytes(string folder) => Free;
}

internal sealed class Hold : IBlobHold
{
    public bool On { get; set; }

    public Task<bool> HeldAsync(CancellationToken cancellationToken) => Task.FromResult(On);
}

internal sealed record SyntheticFile(Guid Id, string Name, string ContentType, byte[] Content)
{
    public static SyntheticFile Png(string name = "synthetic-canary.png", int seed = 1) =>
        new(Guid.CreateVersion7(), name, "image/png", SyntheticFiles.Png(seed: seed));

    public string Digest => SyntheticFiles.Digest(Content);

    public object Declaration => new
    {
        id = Id,
        name = Name,
        contentType = ContentType,
        bytes = Content.Length,
        digest = Digest,
    };
}

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class FileTests(PostgresFixture postgres)
{
    private const int PartBytes = 4096;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly ScriptedFaults faults = new();
    private readonly FakeDisk disk = new();
    private readonly Hold hold = new();

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres, builder =>
    {
        builder.UseSetting("Jobs:Enabled", "false");
        builder.UseSetting("Files:PartBytes", PartBytes.ToString(System.Globalization.CultureInfo.InvariantCulture));
        builder.UseSetting("Files:ReserveBytes", "1000000");
        builder.UseSetting("Files:CriticalBytes", "1000");
        builder.ConfigureTestServices(services =>
        {
            services.AddSingleton<IFaultPoints>(faults);
            services.AddSingleton<IDiskSpace>(disk);
            services.AddSingleton<IBlobHold>(hold);
        });
    });

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync(Cancel);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode} {text}");
        return JsonSerializer.Deserialize<JsonElement>(text);
    }

    private static async Task<Guid> CaptureAsync(Browser browser, string text, params SyntheticFile[] files)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", Capture(text, files), id));
        return id;
    }

    private static object Capture(string text, params SyntheticFile[] files) => new
    {
        text,
        source = "web",
        capturedAt = Browser.OccurredAt,
        files = files.Select(f => f.Declaration).ToArray(),
    };

    private static Task<HttpResponseMessage> ReserveAsync(Browser browser, Guid epoch, SyntheticFile file) =>
        browser.PostAsync(
            "/api/v1/uploads", new { attachmentId = file.Id, bytes = file.Content.Length, digest = file.Digest },
            epoch);

    private static async Task<HttpResponseMessage> PartAsync(
        Browser browser, Guid epoch, Guid upload, int number, byte[] part, string? digest = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/uploads/{upload}/parts/{number}")
        {
            Content = new ByteArrayContent(part),
        };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        request.Headers.Add("Origin", Browser.Origin);
        request.Headers.Add("X-Omnethry-Antiforgery", await browser.AntiforgeryAsync());
        request.Headers.Add("If-Omnethry-Epoch", epoch.ToString());
        request.Headers.Add("X-Omnethry-Part-Digest", digest ?? SyntheticFiles.Digest(part));
        return await browser.Client.SendAsync(request, Cancel);
    }

    private static Task<HttpResponseMessage> CompleteAsync(Browser browser, Guid epoch, Guid upload) =>
        browser.PostAsync($"/api/v1/uploads/{upload}/complete", new { }, epoch);

    private static byte[][] Parts(byte[] content) => [.. content.Chunk(PartBytes)];

    /// <summary>Reserves and sends every part, and returns the upload.</summary>
    private static async Task<Guid> SendPartsAsync(Browser browser, Guid epoch, SyntheticFile file)
    {
        var reserved = await BodyAsync(await ReserveAsync(browser, epoch, file));
        var upload = reserved.GetProperty("uploadId").GetGuid();
        var parts = Parts(file.Content);
        for (var i = 0; i < parts.Length; i++)
        {
            var response = await PartAsync(browser, epoch, upload, i + 1, parts[i]);
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }

        return upload;
    }

    private static async Task<JsonElement> UploadAsync(Browser browser, Guid epoch, SyntheticFile file)
    {
        var upload = await SendPartsAsync(browser, epoch, file);
        return await BodyAsync(await CompleteAsync(browser, epoch, upload));
    }

    private static async Task<JsonElement> FileAsync(Browser browser, Guid record, Guid file) =>
        (await browser.GetAsync($"/api/v1/records/{record}")).GetProperty("files").EnumerateArray()
            .Single(f => f.GetProperty("id").GetGuid() == file);

    private static async Task<string> StateAsync(Browser browser, Guid record, SyntheticFile file) =>
        (await FileAsync(browser, record, file.Id)).GetProperty("state").GetString()!;

    private static async Task<List<Guid>> FoundAsync(Browser browser, object request) =>
        [.. (await BodyAsync(await browser.PostAsync("/api/v1/search", request))).GetProperty("items")
            .EnumerateArray().Select(i => i.GetProperty("id").GetGuid())];

    private static object HasFile(string kind = "any") => new
    {
        filter = new { field = "file", values = new[] { kind } },
    };

    private static async Task<byte[]> DownloadAsync(Browser browser, Guid file)
    {
        var response = await browser.Client.GetAsync($"/api/v1/attachments/{file}/content", Cancel);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadAsByteArrayAsync(Cancel);
    }

    private static async Task SweepAsync(TestHost host)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        foreach (var task in scope.ServiceProvider.GetServices<IRetentionTask>())
        {
            await task.PruneAsync(Cancel);
        }
    }

    private static async Task<FileStore> StoreAsync(TestHost host)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<FileStores>().OpenAsync(Cancel);
    }

    [Fact]
    public async Task A_capture_of_a_file_alone_is_stored_previewed_and_found_by_its_name()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png("synthetic-receipt.png");
        var id = Guid.CreateVersion7();

        await BodyAsync(await browser.CommandAsync(
            "capture.create",
            new
            {
                text = "",
                title = "Photo",
                source = "web",
                capturedAt = Browser.OccurredAt,
                files = new[] { file.Declaration },
            },
            id));

        var record = await browser.GetAsync($"/api/v1/records/{id}");
        Assert.Equal("Photo", record.GetProperty("title").GetString());
        Assert.Equal("pending", await StateAsync(browser, id, file));
        await (await browser.Client.GetAsync($"/api/v1/attachments/{file.Id}/content", Cancel))
            .AssertAsync(HttpStatusCode.Conflict, "file.not_ready");
        Assert.True(file.Content.Length > PartBytes, "The test needs more than one part.");

        var done = await UploadAsync(browser, epoch, file);

        Assert.Equal("ready", done.GetProperty("state").GetString());
        var stored = await FileAsync(browser, id, file.Id);
        Assert.Equal("ready", stored.GetProperty("state").GetString());
        Assert.True(stored.GetProperty("hasPreview").GetBoolean());
        Assert.Equal(file.Content, await DownloadAsync(browser, file.Id));

        var preview = await browser.Client.GetAsync($"/api/v1/attachments/{file.Id}/preview", Cancel);
        Assert.Equal("image/jpeg", preview.Content.Headers.ContentType?.MediaType);

        var listed = (await browser.GetAsync("/api/v1/inbox")).GetProperty("items")[0];
        Assert.Equal(1, listed.GetProperty("fileCount").GetInt32());
        Assert.Equal(file.Id, listed.GetProperty("thumbnail").GetGuid());

        Assert.Equal([id], await FoundAsync(browser, new { query = "receipt" }));
        Assert.Equal([id], await FoundAsync(browser, HasFile()));
        Assert.Equal([id], await FoundAsync(browser, HasFile("image")));
        Assert.Empty(await FoundAsync(browser, HasFile("pdf")));

        // Nothing about the file's name or bytes is logged.
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains("synthetic-receipt", StringComparison.Ordinal)
            || line.Contains(file.Digest, StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("image/jpeg", "synthetic.jpg")]
    [InlineData("application/pdf", "synthetic.pdf")]
    public async Task Each_allowed_type_is_stored_with_a_preview(string type, string name)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = new SyntheticFile(
            Guid.CreateVersion7(), name, type, type == "image/jpeg" ? SyntheticFiles.Jpeg(900, 300) : SyntheticFiles.Pdf());
        var id = await CaptureAsync(browser, "Synthetic words", file);

        await UploadAsync(browser, epoch, file);

        Assert.True((await FileAsync(browser, id, file.Id)).GetProperty("hasPreview").GetBoolean());
    }

    [Fact]
    public async Task A_locked_pdf_is_kept_without_a_preview()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = new SyntheticFile(
            Guid.CreateVersion7(), "synthetic-locked.pdf", "application/pdf", SyntheticFiles.Pdf(locked: true));
        var id = await CaptureAsync(browser, "Synthetic words", file);

        await UploadAsync(browser, epoch, file);

        var stored = await FileAsync(browser, id, file.Id);
        Assert.Equal("ready", stored.GetProperty("state").GetString());
        Assert.False(stored.GetProperty("hasPreview").GetBoolean());
    }

    [Theory]
    [InlineData("type", "typeMismatch")]
    [InlineData("cut", "damaged")]
    [InlineData("huge", "tooManyPixels")]
    public async Task A_file_that_fails_the_checks_is_quarantined_until_discarded(string fault, string problem)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var content = fault switch
        {
            "type" => "<html>synthetic</html>"u8.ToArray(),
            "cut" => SyntheticFiles.Png()[..200],
            _ => SyntheticFiles.EnormousPng(),
        };
        var file = new SyntheticFile(Guid.CreateVersion7(), "synthetic-bad.png", "image/png", content);
        var id = await CaptureAsync(browser, "Synthetic words", file);

        var done = await UploadAsync(browser, epoch, file);

        Assert.Equal("quarantined", done.GetProperty("state").GetString());
        Assert.Equal(problem, done.GetProperty("problem").GetString());
        var listed = (await browser.GetAsync("/api/v1/files/quarantine")).GetProperty("items")[0];
        Assert.Equal(id, listed.GetProperty("recordId").GetGuid());
        Assert.Empty(await FoundAsync(browser, HasFile()));

        // It can be saved, and is never shown in place.
        var response = await browser.Client.GetAsync($"/api/v1/attachments/{file.Id}/content", Cancel);
        Assert.Equal("attachment", response.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Equal("application/octet-stream", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(content, await response.Content.ReadAsByteArrayAsync(Cancel));

        await BodyAsync(await browser.CommandAsync("attachment.discard", new { attachmentId = file.Id }, id));

        Assert.Empty((await browser.GetAsync("/api/v1/files/quarantine")).GetProperty("items").EnumerateArray());
        Assert.False((await StoreAsync(host)).HasQuarantined(file.Id));
    }

    [Fact]
    public async Task A_part_can_be_sent_again_but_not_changed()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);
        var parts = Parts(file.Content);
        var reserved = await BodyAsync(await ReserveAsync(browser, epoch, file));
        var upload = reserved.GetProperty("uploadId").GetGuid();

        Assert.Equal(HttpStatusCode.NoContent, (await PartAsync(browser, epoch, upload, 1, parts[0])).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await PartAsync(browser, epoch, upload, 1, parts[0])).StatusCode);

        var other = parts[0].ToArray();
        other[^1] ^= 1;
        await (await PartAsync(browser, epoch, upload, 1, other))
            .AssertAsync(HttpStatusCode.Conflict, "upload.part_conflict");
        await (await PartAsync(browser, epoch, upload, 2, parts[1], new string('0', 64)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "upload.part_digest");
        await (await PartAsync(browser, epoch, upload, 2, parts[1][..10]))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "upload.part_size");
        await (await CompleteAsync(browser, epoch, upload))
            .AssertAsync(HttpStatusCode.Conflict, "upload.incomplete");
        Assert.Equal("pending", await StateAsync(browser, id, file));

        // Asking again says what has arrived.
        var again = await BodyAsync(await ReserveAsync(browser, epoch, file));
        Assert.Equal(upload, again.GetProperty("uploadId").GetGuid());
        Assert.Equal([1], again.GetProperty("parts").EnumerateArray().Select(p => p.GetInt32()));

        await (await ReserveAsync(browser, Guid.NewGuid(), file))
            .AssertAsync(HttpStatusCode.Conflict, "epoch_mismatch");
    }

    [Fact]
    public async Task Parts_that_do_not_make_the_declared_file_are_thrown_away()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);
        var reserved = await BodyAsync(await ReserveAsync(browser, epoch, file));
        var upload = reserved.GetProperty("uploadId").GetGuid();
        var parts = Parts(file.Content);
        for (var i = 0; i < parts.Length; i++)
        {
            var sent = i == 0 ? new byte[parts[0].Length] : parts[i];
            Assert.Equal(HttpStatusCode.NoContent, (await PartAsync(browser, epoch, upload, i + 1, sent)).StatusCode);
        }

        await (await CompleteAsync(browser, epoch, upload))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "upload.digest_mismatch");

        Assert.Equal("pending", await StateAsync(browser, id, file));
        Assert.Equal("ready", (await UploadAsync(browser, epoch, file)).GetProperty("state").GetString());
    }

    [Fact]
    public async Task A_staging_file_still_open_does_not_fail_an_upload_that_was_stored()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);
        var upload = await SendPartsAsync(browser, epoch, file);
        var data = host.Factory.Services.GetRequiredService<IConfiguration>()["Data:Directory"]!;
        var folder = Assert.Single(
            Directory.EnumerateDirectories(data, upload.ToString("N"), SearchOption.AllDirectories));

        // As a part still being received from a phone that was stopped holds it.
        await using (var held = new FileStream(Path.Combine(folder, "held.tmp"), FileMode.Create,
            FileAccess.Write, FileShare.None))
        {
            var done = await BodyAsync(await CompleteAsync(browser, epoch, upload));
            Assert.Equal("ready", done.GetProperty("state").GetString());
        }

        Assert.Equal("ready", await StateAsync(browser, id, file));
    }

    public static TheoryData<string, string> Boundaries()
    {
        var data = new TheoryData<string, string>();
        foreach (var point in new[]
        {
            FaultPoints.FilePartBeforeRename, FaultPoints.FileAssembled, FaultPoints.FilePreview,
            FaultPoints.FileBeforePublish, FaultPoints.FilePublished, FaultPoints.FileBeforeCommit,
        })
        {
            data.Add(point, "full");
            data.Add(point, "forbidden");
            data.Add(point, "crash");
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(Boundaries))]
    public async Task A_disk_permission_or_crash_failure_never_leaves_a_file_ready(string point, string failure)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);
        var reserved = await BodyAsync(await ReserveAsync(browser, epoch, file));
        var upload = reserved.GetProperty("uploadId").GetGuid();
        var parts = Parts(file.Content);

        var crash = failure == "crash";
        Exception Fault() => failure switch
        {
            "full" => new IOException("Injected: no space left."),
            "forbidden" => new UnauthorizedAccessException("Injected: permission denied."),
            _ => new InvalidOperationException("Injected: the host stopped."),
        };

        // A disk failure twice over, which is as often as would quarantine a file that stopped the host.
        for (var attempt = 0; attempt < (crash ? 1 : 2); attempt++)
        {
            faults.Arm(point, Fault());
            var failed = point == FaultPoints.FilePartBeforeRename
                ? await PartAsync(browser, epoch, upload, 1, parts[0])
                : null;
            if (failed is null)
            {
                for (var i = 0; i < parts.Length; i++)
                {
                    Assert.Equal(
                        HttpStatusCode.NoContent, (await PartAsync(browser, epoch, upload, i + 1, parts[i])).StatusCode);
                }

                failed = await CompleteAsync(browser, epoch, upload);
            }

            if (crash)
            {
                Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
                // A host that stops cannot take back that it began to check the file.
                await using var scope = host.Factory.Services.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<RecordsDbContext>().Uploads
                    .ExecuteUpdateAsync(set => set.SetProperty(u => u.Checks, 1), Cancel);
            }
            else
            {
                await failed.AssertAsync(HttpStatusCode.ServiceUnavailable, "files.storage_failed");
            }

            Assert.Equal("pending", await StateAsync(browser, id, file));
            await (await browser.Client.GetAsync($"/api/v1/attachments/{file.Id}/content", Cancel))
                .AssertAsync(HttpStatusCode.Conflict, "file.not_ready");
        }

        var done = await UploadAsync(browser, epoch, file);

        Assert.Equal("ready", done.GetProperty("state").GetString());
        Assert.Equal(file.Content, await DownloadAsync(browser, file.Id));
    }

    [Fact]
    public async Task A_file_whose_checking_stopped_the_host_is_not_checked_a_third_time()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        await CaptureAsync(browser, "Synthetic words", file);
        var upload = await SendPartsAsync(browser, epoch, file);

        // As two crashes would leave it.
        await using (var scope = host.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<RecordsDbContext>().Uploads
                .ExecuteUpdateAsync(set => set.SetProperty(u => u.Checks, 2), Cancel);
        }

        var done = await BodyAsync(await CompleteAsync(browser, epoch, upload));

        Assert.Equal("quarantined", done.GetProperty("state").GetString());
        Assert.Equal("unreadable", done.GetProperty("problem").GetString());
    }

    [Fact]
    public async Task A_stored_file_that_has_gone_from_the_disk_is_no_longer_ready()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);
        await UploadAsync(browser, epoch, file);

        (await StoreAsync(host)).DeleteBlob(file.Digest);

        Assert.Equal("missing", await StateAsync(browser, id, file));
        await (await browser.Client.GetAsync($"/api/v1/attachments/{file.Id}/content", Cancel))
            .AssertAsync(HttpStatusCode.Conflict, "file.unavailable");
    }

    [Fact]
    public async Task Files_are_added_removed_and_put_back_and_history_names_them()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser, "Synthetic words");
        var files = Enumerable.Range(0, 10).Select(i => SyntheticFile.Png($"synthetic-{i}.png", i)).ToArray();
        var add = new { files = files.Select(f => f.Declaration).ToArray() };

        await BodyAsync(await browser.CommandAsync("attachment.add", add, id));
        var again = await BodyAsync(await browser.CommandAsync("attachment.add", add, id));
        Assert.Equal(2, again.GetProperty("revision").GetInt64());

        var eleventh = SyntheticFile.Png("synthetic-10.png", 10);
        await (await browser.CommandAsync("attachment.add", new { files = new[] { eleventh.Declaration } }, id))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        await BodyAsync(await browser.CommandAsync("attachment.remove", new { attachmentId = files[0].Id }, id));
        Assert.Equal(
            JsonValueKind.String, (await FileAsync(browser, id, files[0].Id)).GetProperty("removedAt").ValueKind);
        Assert.Empty(await FoundAsync(browser, new { query = "synthetic-0" }));
        await (await ReserveAsync(browser, await browser.EpochAsync(), files[0]))
            .AssertAsync(HttpStatusCode.Conflict, "file.removed");

        await BodyAsync(await browser.CommandAsync("attachment.restore", new { attachmentId = files[0].Id }, id));
        Assert.Equal([id], await FoundAsync(browser, new { query = "synthetic-0" }));

        var history = (await browser.GetAsync($"/api/v1/records/{id}/history")).GetProperty("items")[0];
        Assert.Equal("attachment.restore", history.GetProperty("action").GetString());
        var reference = history.GetProperty("references")[0];
        Assert.Equal("file", reference.GetProperty("type").GetString());
        Assert.Equal("synthetic-0.png", reference.GetProperty("title").GetString());

        await BodyAsync(await browser.CommandAsync("record.trash", subjectId: id, expectedRevision: 4));
        await (await browser.CommandAsync("attachment.remove", new { attachmentId = files[1].Id }, id))
            .AssertAsync(HttpStatusCode.Conflict, "record.trashed");
    }

    [Theory]
    [InlineData("image/heic", 10, "synthetic.heic")]
    [InlineData("image/png", 26214401, "synthetic.png")]
    [InlineData("image/png", 0, "synthetic.png")]
    [InlineData("image/png", 10, "../synthetic.png")]
    [InlineData("image/png", 10, "..")]
    public async Task A_file_that_could_never_be_accepted_is_refused_with_nothing_stored(
        string type, long bytes, string name)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();

        var response = await browser.CommandAsync(
            "capture.create",
            new
            {
                text = "Synthetic words",
                source = "web",
                capturedAt = Browser.OccurredAt,
                files = new[]
                {
                    new { id = Guid.CreateVersion7(), name, contentType = type, bytes, digest = new string('a', 64) },
                },
            },
            id);

        await response.AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        Assert.Equal(
            HttpStatusCode.NotFound, (await browser.Client.GetAsync($"/api/v1/records/{id}", Cancel)).StatusCode);
    }

    [Fact]
    public async Task A_repeated_capture_is_recognised_by_its_files_too()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var file = SyntheticFile.Png();
        var id = await CaptureAsync(browser, "Synthetic words", file);

        await BodyAsync(await browser.CommandAsync("capture.create", Capture("Synthetic words", file), id));

        await (await browser.CommandAsync(
                "capture.create", Capture("Synthetic words", SyntheticFile.Png(seed: 2)), id))
            .AssertAsync(HttpStatusCode.Conflict, "record.id_in_use");
    }

    [Fact]
    public async Task The_cap_and_the_reserve_refuse_uploads_and_keep_text()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var file = SyntheticFile.Png();
        await CaptureAsync(browser, "Synthetic words", file);

        await BodyAsync(await browser.CommandAsync(
            "files.set_settings", new { capBytes = 100, removeLocation = false }, expectedRevision: 0));
        await (await ReserveAsync(browser, epoch, file))
            .AssertAsync(HttpStatusCode.InsufficientStorage, "files.quota_exceeded");
        var overview = await browser.GetAsync("/api/v1/files");
        Assert.Equal(100, overview.GetProperty("capBytes").GetInt64());
        Assert.False(overview.GetProperty("removeLocation").GetBoolean());

        await BodyAsync(await browser.CommandAsync(
            "files.set_settings", new { capBytes = 1_000_000_000, removeLocation = true }, expectedRevision: 1));
        disk.Free = 500_000;
        await (await ReserveAsync(browser, epoch, file))
            .AssertAsync(HttpStatusCode.InsufficientStorage, "files.disk_reserve");
        Assert.Equal("full", (await browser.GetAsync("/api/v1/files")).GetProperty("state").GetString());
        await CaptureAsync(browser, "Synthetic words while full");
    }

    [Fact]
    public async Task With_a_critically_full_disk_the_host_only_reads_and_frees_space()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var bad = new SyntheticFile(Guid.CreateVersion7(), "synthetic.png", "image/png", "not a picture"u8.ToArray());
        var id = await CaptureAsync(browser, "Synthetic words", bad);
        await UploadAsync(browser, epoch, bad);
        var commandId = Guid.NewGuid();
        var file = SyntheticFile.Png();
        await BodyAsync(await browser.CommandAsync(
            "attachment.add", new { files = new[] { file.Declaration } }, id, commandId: commandId));

        disk.Free = 100;

        await (await browser.CommandAsync("capture.create", Capture("Synthetic words"), Guid.CreateVersion7()))
            .AssertAsync(HttpStatusCode.ServiceUnavailable, "storage.critical");
        await (await ReserveAsync(browser, epoch, file))
            .AssertAsync(HttpStatusCode.ServiceUnavailable, "storage.critical");
        Assert.Equal("critical", (await browser.GetAsync("/api/v1/files")).GetProperty("state").GetString());
        await browser.GetAsync($"/api/v1/records/{id}");

        // A command already applied still answers, quarantined files can be deleted, and locking works.
        await BodyAsync(await browser.CommandAsync(
            "attachment.add", new { files = new[] { file.Declaration } }, id, commandId: commandId));
        await BodyAsync(await browser.CommandAsync("attachment.discard", new { attachmentId = bad.Id }, id));
        var session = (await browser.SessionAsync()).GetProperty("sessionId").GetGuid();
        await BodyAsync(await browser.CommandAsync("session.lock", subjectId: session));
    }

    [Fact]
    public async Task The_sweep_removes_only_what_no_record_refers_to_and_only_after_a_while()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();
        var kept = SyntheticFile.Png(seed: 1);
        var given = SyntheticFile.Png(seed: 2);
        var id = await CaptureAsync(browser, "Synthetic words", kept, given);
        await UploadAsync(browser, epoch, kept);
        await BodyAsync(await browser.CommandAsync("attachment.remove", new { attachmentId = kept.Id }, id));
        var upload = await SendPartsAsync(browser, epoch, given);

        // Left by a change that was interrupted after the file was put in place.
        var store = await StoreAsync(host);
        var orphan = SyntheticFile.Png(seed: 3);
        var staged = await StagedAsync(store, orphan);
        await store.PublishAsync(staged, Cancel);
        var files = Path.GetDirectoryName(Path.GetDirectoryName(Path.GetDirectoryName(store.BlobFile(orphan.Digest))))!;
        var unfinished = Path.Combine(
            Directory.CreateDirectory(Path.Combine(files, "previews", "00")).FullName, "synthetic.tmp");
        await File.WriteAllBytesAsync(unfinished, orphan.Content, Cancel);

        await SweepAsync(host);
        Assert.True(store.HasBlob(orphan.Digest, orphan.Content.Length));
        Assert.True(File.Exists(unfinished));

        hold.On = true;
        host.Clock.Advance(Duration.FromHours(25));
        await SweepAsync(host);
        Assert.True(store.HasBlob(orphan.Digest, orphan.Content.Length));

        hold.On = false;
        await SweepAsync(host);
        Assert.False(File.Exists(unfinished));
        Assert.False(store.HasBlob(orphan.Digest, orphan.Content.Length));
        Assert.True(store.HasBlob(kept.Digest, kept.Content.Length), "A removed file can still be put back.");
        Assert.NotEmpty(store.Parts(upload));

        host.Clock.Advance(Duration.FromDays(7));
        await SweepAsync(host);
        Assert.Empty(store.Parts(upload));
    }

    private static async Task<Assembled> StagedAsync(FileStore store, SyntheticFile file)
    {
        var upload = Guid.NewGuid();
        using var content = new MemoryStream(file.Content);
        await store.WritePartAsync(upload, 1, content, file.Content.Length, file.Digest, Cancel);
        return await store.AssembleAsync(upload, 1, Cancel);
    }
}
