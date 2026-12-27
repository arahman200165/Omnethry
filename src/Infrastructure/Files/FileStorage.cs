using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Omnethry.Kernel;

namespace Omnethry.Infrastructure.Files;

/// <param name="Root">Where files are kept. Each installation has its own folder inside.</param>
/// <param name="ReserveBytes">No new upload is accepted that would leave less free than this.</param>
/// <param name="CriticalBytes">With less free than this the host only reads.</param>
/// <param name="PartBytes">How an upload is cut up.</param>
public sealed record FileStorageOptions(string Root, long ReserveBytes, long CriticalBytes, int PartBytes)
{
    public const long Gibibyte = 1024L * 1024 * 1024;

    public const int DefaultPartBytes = 4 * 1024 * 1024;

    public static FileStorageOptions From(IConfiguration configuration)
    {
        var data = configuration["Data:Directory"] is { Length: > 0 } configured
            ? configured
            : Path.Combine(
                Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolderOption.Create),
                "Omnethry");
        return new FileStorageOptions(
            Path.GetFullPath(configuration["Files:Directory"] is { Length: > 0 } files
                ? files
                : Path.Combine(data, "files")),
            configuration.GetValue<long?>("Files:ReserveBytes") ?? 5 * Gibibyte,
            configuration.GetValue<long?>("Files:CriticalBytes") ?? Gibibyte,
            configuration.GetValue<int?>("Files:PartBytes") is { } part and > 0 and <= DefaultPartBytes
                ? part
                : DefaultPartBytes);
    }
}

/// <summary>The free space on the disk that holds a folder.</summary>
public interface IDiskSpace
{
    long AvailableBytes(string folder);
}

internal sealed class DiskSpace : IDiskSpace
{
    public long AvailableBytes(string folder)
    {
        // The drive is asked about the nearest folder that exists.
        var existing = folder;
        while (!Directory.Exists(existing) && Path.GetDirectoryName(existing) is { Length: > 0 } parent)
        {
            existing = parent;
        }

        return new DriveInfo(existing).AvailableFreeSpace;
    }
}

internal sealed class StorageGuard(FileStorageOptions options, IDiskSpace disk) : IStorageGuard
{
    public bool Critical
    {
        get
        {
            try
            {
                return disk.AvailableBytes(options.Root) < options.CriticalBytes;
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException
                or ArgumentException)
            {
                // Not knowing must not stop the owner working. Writing a file will fail by itself.
                return false;
            }
        }
    }
}

public static class FileStorageRegistration
{
    public static IServiceCollection AddFileStorage(this IServiceCollection services)
    {
        services.AddSingleton(provider => FileStorageOptions.From(provider.GetRequiredService<IConfiguration>()));
        services.TryAddSingleton<IDiskSpace, DiskSpace>();
        services.AddSingleton<IStorageGuard, StorageGuard>();
        services.AddSingleton<FileGate>();
        services.AddScoped<FileStores>();
        return services;
    }
}

/// <summary>Inspecting a large image takes much memory, so only one upload is finished at a time.</summary>
public sealed class FileGate : IDisposable
{
    private readonly SemaphoreSlim gate = new(1, 1);

    public async Task<IDisposable> EnterAsync(CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        return new Releaser(gate);
    }

    public void Dispose() => gate.Dispose();

    private sealed class Releaser(SemaphoreSlim held) : IDisposable
    {
        public void Dispose() => held.Release();
    }
}

/// <summary>The store of this installation.</summary>
public sealed class FileStores(FileStorageOptions options, IInstallationIdentity installation, IFaultPoints faults)
{
    private FileStore? store;

    public async Task<FileStore> OpenAsync(CancellationToken cancellationToken) =>
        store ??= new FileStore(
            Path.Combine(options.Root, (await installation.InstallationIdAsync(cancellationToken)).ToString("N")),
            faults);
}
