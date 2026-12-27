using Inventory.API.Development;
using Inventory.API.Diagnostics;
using Inventory.API.Infrastructure;
using Inventory.Application;
using Inventory.Infrastructure;
using Inventory.Infrastructure.Persistence;
using Inventory.API.Endpoints;
using Inventory.API.Security;
using Serilog;
using Serilog.Formatting.Compact;

Log.Logger = new LoggerConfiguration()
    .WriteTo.Console(new RenderedCompactJsonFormatter())
    .CreateBootstrapLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);

    // JSON lines for log collectors on servers; plain readable lines on a developer's console.
    var readableConsole = builder.Environment.IsDevelopment();
    builder.Services.AddSerilog((services, logger) =>
    {
        logger
            .ReadFrom.Configuration(builder.Configuration)
            .ReadFrom.Services(services)
            .Enrich.FromLogContext();
        if (readableConsole)
        {
            logger.WriteTo.Console(outputTemplate: "[{Timestamp:HH:mm:ss} {Level:u3}] {Message:lj} <{SourceContext}>{NewLine}{Exception}", formatProvider: System.Globalization.CultureInfo.InvariantCulture);
        }
        else
        {
            logger.WriteTo.Console(new RenderedCompactJsonFormatter());
        }
    });

    builder.Services.AddProblemDetails();
    // Enums travel as camelCase strings ("clientType": "mobile"), never as numbers.
    builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter(System.Text.Json.JsonNamingPolicy.CamelCase)));
    builder.Services.AddOpenApi("v1", options => options.AddDocumentTransformer((document, _, _) =>
    {
        document.Info.Title = SystemInfo.Current.Name;
        document.Info.Version = SystemInfo.Current.Version.Split('+')[0];
        document.Info.Description = "Multi-tenant Smart Inventory Management System. All business endpoints live under /api/v1.";
        return Task.CompletedTask;
    }));
    builder.Services.AddCorsPolicy(builder.Configuration);

    builder.Services.AddApplication();
    builder.Services.AddInfrastructure(builder.Configuration);
    builder.Services.AddApiSecurity(builder.Configuration);
    if (builder.Environment.IsDevelopment()) builder.Services.AddHostedService<PhoneAppLauncher>(); // "phone" launch profile only

    var app = builder.Build();

    // Migrations (when enabled), catalogue sync and bootstrap data, before the first request.
    await app.Services.InitializeDatabaseAsync();

    app.UseMiddleware<CorrelationIdMiddleware>();
    app.UseExceptionHandler();
    app.UseStatusCodePages();
    app.UseSerilogRequestLogging();
    app.UseSecurityHeaders();
    app.UseCors(CorsSetup.PolicyName);
    app.UseRateLimiter();
    app.UseAuthentication();
    app.UseMiddleware<TenantContextMiddleware>();
    app.UseAuthorization();
    app.UseMiddleware<EndpointGateMiddleware>();

    app.MapOpenApi("/openapi/{documentName}.json").AllowAnonymous();
    if (app.Environment.IsDevelopment())
    {
        app.UseSwaggerUI(options =>
        {
            options.SwaggerEndpoint("/openapi/v1.json", "Inventory API v1");
            options.RoutePrefix = "swagger";
        });
    }

    app.MapHealthEndpoints();
    var api = app.MapGroup("/api/v1");
    api.MapSystemEndpoints();
    api.MapAuthEndpoints();
    api.MapTenantEndpoints();
    api.MapCatalogEndpoints();
    api.MapInventoryEndpoints();
    api.MapSalesEndpoints();
    api.MapReportEndpoints();
    api.MapNotificationEndpoints();
    api.MapPictureEndpoints();
    api.MapSyncEndpoints();
    api.MapExportEndpoints();
    api.MapPlatformEndpoints();

    await app.RunAsync();
}
catch (Exception ex) when (ex is not HostAbortedException)
{
    Log.Fatal(ex, "API terminated unexpectedly");
    throw;
}
finally
{
    await Log.CloseAndFlushAsync();
}

/// <summary>Entry point; public so WebApplicationFactory can host the API in integration tests.</summary>
public partial class Program;
