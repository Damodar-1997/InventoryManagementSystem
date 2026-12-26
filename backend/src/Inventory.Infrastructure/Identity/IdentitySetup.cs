using Inventory.Application.Abstractions;
using Inventory.Application.Identity;
using Inventory.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Identity;

/// <summary>ASP.NET Core Identity, token issuing and session services (docs/design/03 §2).</summary>
public static class IdentitySetup
{
    /// <summary>PBKDF2-HMAC-SHA512 iterations (OWASP 2023 guidance: at least 210,000).</summary>
    public const int PasswordHashIterations = 210_000;

    public static IServiceCollection AddIdentityServices(this IServiceCollection services, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var jwt = configuration.GetSection(JwtOptions.SectionName).Get<JwtOptions>() ?? new JwtOptions();
        var sessions = configuration.GetSection("Auth:Sessions").Get<SessionOptions>() ?? new SessionOptions();
        var bootstrap = configuration.GetSection(SuperAdminBootstrapOptions.SectionName).Get<SuperAdminBootstrapOptions>() ?? new SuperAdminBootstrapOptions();
        services.AddSingleton(jwt);
        services.AddSingleton(sessions);
        services.AddSingleton(bootstrap);
        services.AddSingleton(sp =>
        {
            var environment = sp.GetRequiredService<IHostEnvironment>();
            var allowEphemeral = environment.IsDevelopment() || environment.IsEnvironment("Testing");
            return new JwtSigningKey(jwt, allowEphemeral, sp.GetRequiredService<ILogger<JwtSigningKey>>());
        });
        services.AddSingleton<AccessTokenFactory>();

        services.Configure<PasswordHasherOptions>(o =>
        {
            o.CompatibilityMode = PasswordHasherCompatibilityMode.IdentityV3;
            o.IterationCount = PasswordHashIterations;
        });

        services.AddIdentityCore<AppUser>(o =>
            {
                o.Password.RequiredLength = 10;
                o.Password.RequireDigit = true;
                o.Password.RequireLowercase = true;
                o.Password.RequireUppercase = false;
                o.Password.RequireNonAlphanumeric = false;
                o.Password.RequiredUniqueChars = 4;
                o.Lockout.AllowedForNewUsers = true;
                o.Lockout.MaxFailedAccessAttempts = 5;
                o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
                o.User.RequireUniqueEmail = false; // enforced by the partial unique index ux_users_email
                o.User.AllowedUserNameCharacters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._@+";
            })
            .AddRoles<AppRole>()
            .AddEntityFrameworkStores<InventoryDbContext>()
            .AddDefaultTokenProviders();

        services.AddMemoryCache();
        services.AddSingleton<ISessionCache, SessionCache>();
        services.AddSingleton<ITenantAccessCache, TenantAccessCache>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IStartupSeeder, SuperAdminSeeder>();
        services.AddScoped<IStartupSeeder, EndSessionsOnStartup>();
        return services;
    }
}
