using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using NodaTime;
using Omnethry.Host;
using Omnethry.Infrastructure.Database;
using Omnethry.Modules.Operations;

var builder = WebApplication.CreateBuilder(args);
var configuration = builder.Configuration;

// The build runs this program only to read the API description; there is no database then.
var describingApi = Assembly.GetEntryAssembly()?.GetName().Name == "GetDocument.Insider";

builder.Services.AddSingleton(new DatabaseOptions(
    configuration.GetConnectionString("Runtime")
        ?? (describingApi ? "Host=unused" : throw new InvalidOperationException("ConnectionStrings:Runtime is required.")),
    configuration.GetConnectionString("Migrator")));
builder.Services.AddSingleton<IClock>(SystemClock.Instance);
builder.Services.AddSingleton<DatabaseMigrator>();
builder.Services.AddSingleton<DatabaseReadiness>();
builder.Services.AddOperationsModule();
builder.Services.AddApiErrors();
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
builder.Services.AddOpenApi("v1", options => options.AddDocumentTransformer((document, _, _) =>
{
    document.Info.Title = "Omnethry owner API";
    document.Info.Version = "1";
    // The listening address is deployment detail and must not leak into the snapshot.
    document.Servers?.Clear();
    return Task.CompletedTask;
}));

var app = builder.Build();

if (args is ["migrate"])
{
    await app.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync();
    return;
}

if (!describingApi && configuration.GetValue<bool>("Database:MigrateOnStartup"))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync();
}

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseWebClient(configuration["Web:RootPath"]);
app.MapHealth();
app.MapWebClientFallback();

await app.RunAsync();

/// <summary>Public so integration tests can start the host.</summary>
public partial class Program;
