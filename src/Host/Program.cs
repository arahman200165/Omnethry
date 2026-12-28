using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using NodaTime;
using Omnethry.Host;
using Omnethry.Host.Api;
using Omnethry.Host.Network;
using Omnethry.Host.Security;
using Omnethry.Infrastructure.Database;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;
using Omnethry.Modules.Planning;
using Omnethry.Modules.Records;
using Omnethry.Modules.Search;

var builder = WebApplication.CreateBuilder(args);
var configuration = builder.Configuration;

// The build runs this program only to read the API description; there is no database then.
var describingApi = Assembly.GetEntryAssembly()?.GetName().Name == "GetDocument.Insider";

// The home-network endpoint comes and goes at runtime; the configured addresses stay as they are.
var listeners = new ListenerConfiguration();
builder.Services.AddSingleton(listeners);
builder.Services.AddSingleton<HostCertificate>();
builder.Services.AddSingleton<INetworkAdapters, NetworkAdapters>();
builder.Services.AddSingleton<LanListener>();

// Commands and upload parts raise this for themselves.
builder.WebHost.ConfigureKestrel(kestrel =>
{
    kestrel.Limits.MaxRequestBodySize = DeviceEndpoints.MaximumRequestBytes;
    kestrel.AddServerHeader = false;
    kestrel.ConfigureHttpsDefaults(https => https.ServerCertificateSelector =
        (_, _) => kestrel.ApplicationServices.GetRequiredService<HostCertificate>().Current);
    kestrel.Configure(listeners.Root.GetSection("Kestrel"), reloadOnChange: true);
});

builder.Services.AddSingleton(new DatabaseOptions(
    configuration.GetConnectionString("Runtime")
        ?? (describingApi ? "Host=unused" : throw new InvalidOperationException("ConnectionStrings:Runtime is required.")),
    configuration.GetConnectionString("Migrator")));
builder.Services.AddSingleton<IClock>(SystemClock.Instance);
builder.Services.AddSingleton<DatabaseMigrator>();
builder.Services.AddSingleton<DatabaseReadiness>();
builder.Services.AddFileStorage();
builder.Services.AddScoped<ProtectedAccess>();
builder.Services.AddOperationsModule();
builder.Services.AddSearchModule();
builder.Services.AddRecordsModule();
builder.Services.AddPlanningModule();
builder.Services.AddIdentityModule();
builder.Services.AddApiErrors();
builder.Services.AddWebSecurity();
builder.Services.AddSessionAuthentication();
builder.Services.AddDataProtection().SetApplicationName("Omnethry");
if (!describingApi)
{
    builder.Services.AddHostedService<RetentionService>();
    builder.Services.AddHostedService(services => services.GetRequiredService<LanListener>());
    if (configuration.GetValue("Jobs:Enabled", true))
    {
        builder.Services.AddHostedService<JobWorker>();
    }
}

builder.Services.ConfigureHttpJsonOptions(options =>
{
    var json = options.SerializerOptions;
    json.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false));
    json.NumberHandling = JsonNumberHandling.Strict;
    json.RespectNullableAnnotations = true;
    json.RespectRequiredConstructorParameters = true;
});
builder.Services.AddOpenApi("v1", options => options.AddDocumentTransformer((document, _, _) =>
{
    document.Info.Title = "Omnethry owner API";
    document.Info.Version = "1";
    // The listening address is deployment detail and must not leak into the snapshot.
    document.Servers?.Clear();
    return Task.CompletedTask;
}));

var app = builder.Build();

// Before the database is touched: modules that contradict each other must not migrate it.
Composition.Verify(app.Services);

if (args is ["migrate"])
{
    await app.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync();
    return 0;
}

if (!describingApi && configuration.GetValue<bool>("Database:MigrateOnStartup"))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync();
}

if (args is [HostCommands.SetupCode or HostCommands.ResetCode])
{
    return await HostCommands.RunAsync(app.Services, args[0]);
}

app.Lifetime.ApplicationStarted.Register(() =>
{
    // The configured addresses serve plain HTTP, so they stay on this computer. The network is
    // reached only through the listener the owner turns on, which has TLS.
    var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()?.Addresses;
    if (addresses is not null && !addresses.All(WebSecurity.IsLoopbackAddress))
    {
        StartupLog.NotLoopback(app.Logger);
        Environment.ExitCode = 1;
        app.Lifetime.StopApplication();
        return;
    }

    app.Services.GetRequiredService<LanListener>().Allow();
});

app.UseSecurityHeaders();
app.UseReach();
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseWebClient(configuration["Web:RootPath"]);
app.UseSameOrigin();
app.UseAuthentication();
app.UseAntiforgeryCheck();
app.UseAuthorization();

app.MapHealth();
var api = app.MapGroup("/api/v1");
api.MapAuth();
api.MapOwner();
api.MapDevices();
api.MapRecords();
api.MapPlanning();
api.MapFiles();
api.MapSearch();
api.MapHistory();
api.MapChanges();
app.MapWebClientFallback();

await app.RunAsync();
return Environment.ExitCode;

/// <summary>Public so integration tests can start the host.</summary>
public partial class Program;

internal static partial class StartupLog
{
    [LoggerMessage(EventId = 2003, Level = LogLevel.Critical,
        Message = "Stopping: the host may listen on loopback addresses only")]
    public static partial void NotLoopback(ILogger logger);
}
