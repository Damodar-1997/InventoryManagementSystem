using System.Data.Common;
using Inventory.Application.Abstractions;
using Inventory.Domain.Audit;
using Inventory.Domain.Billing;
using Inventory.Domain.Common;
using Inventory.Domain.Features;
using Inventory.Domain.Stock;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Inventory.Infrastructure.Persistence;

/// <summary>Thrown when code tries to write across tenants. Always a bug, never a user error, so it is not a Result.</summary>
public sealed class TenantIsolationException(string message) : InvalidOperationException(message);

/// <summary>
/// Runs on every SaveChanges (docs/design/03 §1.3, layer 2):
/// stamps TenantId on new tenant-owned rows, refuses rows of another tenant, refuses changing TenantId,
/// refuses updating or deleting append-only rows, and fills created/updated audit columns.
/// </summary>
internal sealed class TenantGuardInterceptor(ITenantContext tenant, IClock clock) : SaveChangesInterceptor
{
    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        Guard(eventData.Context);
        return result;
    }

    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        Guard(eventData.Context);
        return ValueTask.FromResult(result);
    }

    private void Guard(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        var now = clock.UtcNow;
        foreach (var entry in context.ChangeTracker.Entries())
        {
            if (entry.State is EntityState.Modified or EntityState.Deleted && entry.Entity is AuditLog or TenantFeatureHistory or StockTransaction or PartyLedgerEntry or PaymentTransaction)
            {
                throw new InvalidOperationException($"{entry.Metadata.ClrType.Name} is append-only.");
            }

            if (entry.Entity is ITenantOwned)
            {
                GuardTenant(entry);
            }

            if (entry.Entity is IAuditable)
            {
                Stamp(entry, now);
            }
        }
    }

    private void GuardTenant(EntityEntry entry)
    {
        var property = entry.Property(nameof(ITenantOwned.TenantId));
        var current = tenant.TenantId;

        switch (entry.State)
        {
            case EntityState.Added:
                var value = (Guid)property.CurrentValue!;
                if (value == Guid.Empty)
                {
                    property.CurrentValue = current ?? throw new TenantIsolationException(
                        $"Cannot insert {entry.Metadata.ClrType.Name} without a tenant context.");
                }
                else if (value != current)
                {
                    throw new TenantIsolationException(
                        $"Cannot insert {entry.Metadata.ClrType.Name} for tenant {value} while scoped to {current?.ToString() ?? "no tenant"}.");
                }

                break;

            case EntityState.Modified:
            case EntityState.Deleted:
                var original = (Guid)property.OriginalValue!;
                if (original != current)
                {
                    throw new TenantIsolationException($"Cannot change {entry.Metadata.ClrType.Name} of tenant {original}.");
                }

                if (property.IsModified && (Guid)property.CurrentValue! != original)
                {
                    throw new TenantIsolationException($"Cannot move {entry.Metadata.ClrType.Name} to another tenant.");
                }

                break;
        }
    }

    private void Stamp(EntityEntry entry, DateTimeOffset now)
    {
        if (entry.State == EntityState.Added)
        {
            var created = entry.Property(nameof(IAuditable.CreatedAt));
            if ((DateTimeOffset)created.CurrentValue! == default)
            {
                created.CurrentValue = now;
            }

            entry.Property(nameof(IAuditable.CreatedBy)).CurrentValue ??= tenant.UserId;
        }
        else if (entry.State == EntityState.Modified)
        {
            entry.Property(nameof(IAuditable.UpdatedAt)).CurrentValue = now;
            entry.Property(nameof(IAuditable.UpdatedBy)).CurrentValue = tenant.UserId;
        }
    }
}

/// <summary>
/// Layer 4 (RLS): tells PostgreSQL which tenant this connection serves, on every physical open.
/// Npgsql runs DISCARD ALL when a pooled connection is returned, so the value never leaks to the next request.
/// With no tenant the setting is empty and RLS hides every tenant row.
/// </summary>
internal sealed class TenantConnectionInterceptor(ITenantContext tenant) : DbConnectionInterceptor
{
    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
    {
        using var command = CreateCommand(connection);
        command.ExecuteNonQuery();
    }

    public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken cancellationToken = default)
    {
        var command = CreateCommand(connection);
        await using (command.ConfigureAwait(false))
        {
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    private DbCommand CreateCommand(DbConnection connection)
    {
        var command = connection.CreateCommand();
        command.CommandText = "SELECT set_config('app.tenant_id', @tenant_id, false)";
        var parameter = command.CreateParameter();
        parameter.ParameterName = "tenant_id";
        parameter.Value = tenant.TenantId?.ToString() ?? string.Empty;
        command.Parameters.Add(parameter);
        return command;
    }
}
