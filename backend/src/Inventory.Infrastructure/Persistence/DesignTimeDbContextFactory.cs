using Inventory.Application.Abstractions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// Used only by <c>dotnet ef migrations add</c>, which builds the model without connecting.
/// Run from backend/: <c>dotnet ef migrations add Name -p src/Inventory.Infrastructure -s src/Inventory.Infrastructure -o Persistence/Migrations</c>.
/// </summary>
internal sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<InventoryDbContext>
{
    public InventoryDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<InventoryDbContext>()
            .UseNpgsql("Host=localhost;Database=inventory_design_time", DependencyInjection.Npgsql)
            .UseSnakeCaseNamingConvention()
            .Options;
        var tenant = new TenantContext();
        tenant.EnterSystemScope();
        return new InventoryDbContext(options, tenant);
    }
}
