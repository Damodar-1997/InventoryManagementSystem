using Inventory.API.Diagnostics;
using Inventory.API.Infrastructure;
using Inventory.Application;
using Inventory.Infrastructure;
using Serilog;
using Serilog.Formatting.Compact;

Log.Logger = new LoggerConfiguration()
    .WriteTo.Console(new RenderedCompactJsonFormatter())
    .CreateBootstrapLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);

    builder.Services.AddSerilog((services, logger) => logger
        .ReadFrom.Configuration(builder.Configuration)
        .ReadFrom.Services(services)
        .Enrich.FromLogContext()
        .WriteTo.Console(new RenderedCompactJsonFormatter()));

    builder.Services.AddProblemDetails();
    builder.Services.AddOpenApi("v1", options => options.AddDocumentTransformer((document, _, _) =>
    {
        document.Info.Title = SystemInfo.Current.Name;
        document.Info.Version = SystemInfo.Current.Version.Split('+')[0];
        document.Info.Description = "Multi-tenant Inventory Management System. All business endpoints live under /api/v1.";
        return Task.CompletedTask;
    }));
    builder.Services.AddCorsPolicy(builder.Configuration);

    builder.Services.AddApplication();
    builder.Services.AddInfrastructure(builder.Configuration.GetConnectionString("Inventory"));

    var app = builder.Build();

    app.UseMiddleware<CorrelationIdMiddleware>();
    app.UseExceptionHandler();
    app.UseStatusCodePages();
    app.UseSerilogRequestLogging();
    app.UseSecurityHeaders();
    app.UseCors(CorsSetup.PolicyName);

    app.MapOpenApi("/openapi/{documentName}.json");
    if (app.Environment.IsDevelopment())
    {
        app.UseSwaggerUI(options =>
        {
            options.SwaggerEndpoint("/openapi/v1.json", "Inventory API v1");
            options.RoutePrefix = "swagger";
        });
    }

    app.MapHealthEndpoints();
    app.MapGroup("/api/v1").MapSystemEndpoints();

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
