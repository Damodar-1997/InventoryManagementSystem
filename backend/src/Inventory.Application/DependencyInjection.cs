using Inventory.Application.Abstractions;
using Inventory.Shared;
using Microsoft.Extensions.DependencyInjection;

namespace Inventory.Application;

/// <summary>Registers application-layer services (use-case handlers, validators, pipeline behaviours).</summary>
public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddSingleton<IClock, SystemClock>();
        services.AddScoped<TenantContext>();
        services.AddScoped<ITenantContext>(sp => sp.GetRequiredService<TenantContext>());
        return services;
    }
}

/// <summary>Marker used for assembly scanning and architecture tests.</summary>
public static class AssemblyReference
{
}
