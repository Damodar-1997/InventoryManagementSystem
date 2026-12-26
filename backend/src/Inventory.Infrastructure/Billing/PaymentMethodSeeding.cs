using Inventory.Application.Abstractions;
using Inventory.Application.Tenancy;
using Inventory.Domain.Billing;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Billing;

/// <summary>
/// Gives a business its money accounts (Counter cash, Bank) and payment methods (Cash, UPI, Card, Bank transfer),
/// inside the tenant-creation transaction. Finance (Phase 6) adds screens to manage them.
/// </summary>
internal sealed class PaymentMethodsProvisioningStep(InventoryDbContext db, IClock clock) : ITenantProvisioningStep
{
    public const string CashAccountName = "Counter cash";
    public const string BankAccountName = "Bank";

    public int Order => 20;

    public async Task ProvisionAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var accounts = await db.MoneyAccounts.ToListAsync(cancellationToken).ConfigureAwait(false);
        var cash = accounts.FirstOrDefault(a => a.Name == CashAccountName) ?? Add(MoneyAccount.Create(tenantId, MoneyAccountType.Cash, CashAccountName, null, now));
        var bank = accounts.FirstOrDefault(a => a.Name == BankAccountName) ?? Add(MoneyAccount.Create(tenantId, MoneyAccountType.Bank, BankAccountName, null, now));

        var existing = await db.PaymentMethods.Select(m => m.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
        (string Code, string Name, PaymentMethodType Type, MoneyAccount Account, bool Reference)[] methods =
        [
            ("CASH", "Cash", PaymentMethodType.Cash, cash, false),
            ("UPI", "UPI", PaymentMethodType.Upi, bank, false),
            ("CARD", "Card", PaymentMethodType.Card, bank, false),
            ("BANK", "Bank transfer", PaymentMethodType.Bank, bank, true),
        ];
        short order = 0;
        foreach (var m in methods)
        {
            order++;
            if (!existing.Contains(m.Code))
            {
                db.PaymentMethods.Add(PaymentMethod.Create(tenantId, m.Code, m.Name, m.Type, m.Account.Id, m.Reference, order, now));
            }
        }

        MoneyAccount Add(MoneyAccount account)
        {
            db.MoneyAccounts.Add(account);
            return account;
        }
    }
}

/// <summary>At startup, gives businesses created before billing existed their payment methods. Idempotent.</summary>
internal sealed partial class PaymentMethodsBackfill(
    InventoryDbContext db,
    ITenantContext context,
    PaymentMethodsProvisioningStep step,
    ILogger<PaymentMethodsBackfill> logger) : IStartupSeeder
{
    public async Task SeedAsync(CancellationToken cancellationToken)
    {
        var tenantIds = await db.TenantSet.Select(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var tenantId in tenantIds)
        {
            using (context.BeginTenantScope(tenantId))
            {
                if (await db.PaymentMethods.AnyAsync(cancellationToken).ConfigureAwait(false))
                {
                    continue;
                }

                await step.ProvisionAsync(tenantId, cancellationToken).ConfigureAwait(false);
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                LogAdded(tenantId);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Added default payment methods for tenant {TenantId}")]
    private partial void LogAdded(Guid tenantId);
}
