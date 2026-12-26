namespace Inventory.API.Infrastructure;

internal static class CorsSetup
{
    public const string PolicyName = "clients";

    /// <summary>
    /// Allow-list CORS from configuration (<c>Cors:AllowedOrigins</c>). Empty list = same-origin only,
    /// which is the production setup behind Caddy. Never "allow any origin" with credentials.
    /// </summary>
    public static IServiceCollection AddCorsPolicy(this IServiceCollection services, IConfiguration configuration)
    {
        var origins = configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
        services.AddCors(options => options.AddPolicy(PolicyName, policy =>
        {
            if (origins.Length > 0)
            {
                policy.WithOrigins(origins)
                      .AllowAnyHeader()
                      .AllowAnyMethod()
                      .AllowCredentials()
                      .WithExposedHeaders(CorrelationIdMiddleware.HeaderName, "X-Context-Version");
            }
        }));
        return services;
    }
}

internal static class SecurityHeaders
{
    /// <summary>Baseline headers for API responses. The SPA's CSP is set by Caddy.</summary>
    public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app) =>
        app.Use(async (context, next) =>
        {
            var headers = context.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "DENY";
            headers["Referrer-Policy"] = "no-referrer";
            await next(context);
        });
}
