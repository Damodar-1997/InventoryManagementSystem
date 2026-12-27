using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Billing;
using Inventory.Application.Features;
using Inventory.Application.Sync;
using Inventory.Domain.Authorization;
using Inventory.Domain.Documents;
using Inventory.Domain.Features;
using Inventory.Domain.Sync;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Sync;

/// <summary>What the phone sends for each kind of offline operation (camelCase JSON).</summary>
internal static class OfflinePayloads
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public sealed record Customer(Guid? Id, string? Name, string? Phone, string? Email, string? Gstin, string? StateCode, string? AddressLine1, string? City, string? PostalCode);

    /// <summary>ListPrice: the price the phone showed for the unit; UnitPrice: the price charged.</summary>
    public sealed record InvoiceLine(Guid ProductId, Guid? UnitId, decimal Quantity, decimal? UnitPrice, decimal? ListPrice, decimal? DiscountPercent, decimal? DiscountAmount);

    /// <summary>Total: the phone's grand total, for the conflict list only (the server computes the bill again).</summary>
    public sealed record Invoice(
        string? InvoiceNo,
        DateOnly? InvoiceDate,
        Guid? WarehouseId,
        Guid? CustomerId,
        string? CustomerName,
        string? CustomerPhone,
        string? CustomerEmail,
        IReadOnlyList<InvoiceLine>? Lines,
        decimal? InvoiceDiscount,
        IReadOnlyList<PaymentLineRequest>? Payments,
        bool? UseCredit,
        string? Notes,
        decimal? Total);

    public sealed record Payment(Guid? CustomerId, Guid? PaymentMethodId, decimal? Amount, string? Reference);
}

/// <summary>The outcome of running one offline operation.</summary>
internal sealed record RunOutcome(string Status, string? ProblemType, string Message, Guid? ServerId, string? Number, IReadOnlyList<string> Warnings, Guid? BlockedBy, IReadOnlyDictionary<string, object?>? Details)
{
    public static RunOutcome Applied(Guid id, string? number, IReadOnlyList<string> warnings) => new(SyncStatuses.Applied, null, "", id, number, warnings, null, null);

    public static RunOutcome Conflict(string type, string message, IReadOnlyDictionary<string, object?>? details = null, Guid? blockedBy = null) =>
        new(SyncStatuses.Conflict, type, message, null, null, [], blockedBy, details);

    public static RunOutcome Rejected(string type, string message, IReadOnlyDictionary<string, object?>? details = null) =>
        new(SyncStatuses.Rejected, type, message, null, null, [], null, details);

    public string ResultJson() => JsonSerializer.Serialize(new { serverId = ServerId, number = Number, warnings = Warnings }, OfflinePayloads.Json);

    public string ProblemJson() => JsonSerializer.Serialize(new { type = ProblemType, message = Message, blockedBy = BlockedBy, details = Details }, OfflinePayloads.Json);
}

/// <summary>
/// Runs one offline operation through the normal billing services, so every online rule applies (docs/design/05 §4.2,
/// §5). A business problem a manager can decide (short stock when that is not allowed offline, a credit limit, a
/// price or discount the user may not give, a bill number already used, a switched-off feature or permission, a
/// phone switched off afterwards, a new customer still waiting) becomes a conflict; invalid data is rejected. With
/// <c>accepted</c> (a manager accepted the conflict) the limits are overridden and the operation is posted.
/// </summary>
internal sealed class SyncOperationRunner(
    InventoryDbContext db,
    IInvoiceService invoices,
    IPaymentService payments,
    CustomerService customers,
    IPermissionService permissions,
    IFeatureGate features,
    OfflineSettingsStore settingsStore,
    TenantTime time,
    ITenantContext context)
{
    public async Task<RunOutcome> RunAsync(SyncOperation op, Device device, bool accepted, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(op);
        ArgumentNullException.ThrowIfNull(device);
        var warnings = new List<string>();
        if (!accepted && device.RevokedAt is { } revokedAt)
        {
            return op.DeviceCreatedAt < revokedAt
                ? RunOutcome.Conflict(SyncConflictTypes.DeviceRevoked, "The phone was switched off for offline billing after this was made.")
                : RunOutcome.Rejected(SyncConflictTypes.DeviceRevoked, "The phone was switched off for offline billing before this was made.");
        }

        if (!accepted)
        {
            var gate = await GateAsync(op, warnings, ct).ConfigureAwait(false);
            if (gate is not null)
            {
                return gate;
            }
        }

        try
        {
            return op.Operation switch
            {
                SyncOperationTypes.CustomerCreate => await CustomerAsync(op, ct).ConfigureAwait(false),
                SyncOperationTypes.SalesInvoiceCreate => await InvoiceAsync(op, device, accepted, warnings, ct).ConfigureAwait(false),
                SyncOperationTypes.SalesPaymentCreate => await PaymentAsync(op, warnings, ct).ConfigureAwait(false),
                _ => RunOutcome.Rejected(SyncConflictTypes.Invalid, "This app sent an operation the server does not know."),
            };
        }
        catch (JsonException)
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, "The phone sent data the server cannot read.");
        }
    }

    /// <summary>
    /// Offline Billing and the user's permission, now. Work made before Offline Billing was switched off is still
    /// accepted (with a warning); later work, or a permission taken away, waits for a manager.
    /// </summary>
    private async Task<RunOutcome?> GateAsync(SyncOperation op, List<string> warnings, CancellationToken ct)
    {
        var offlineOn = await features.IsEnabledAsync(FeatureCodes.OfflineBilling, ct).ConfigureAwait(false);
        if (!offlineOn)
        {
            var tenantId = context.TenantId;
            var offAt = await db.TenantFeatureHistorySet.AsNoTracking()
                .Where(h => h.TenantId == tenantId && !h.NewStatus && db.FeatureSet.Any(f => f.Id == h.FeatureId && f.Code == FeatureCodes.OfflineBilling))
                .OrderByDescending(h => h.ModifiedAt).Select(h => (DateTimeOffset?)h.ModifiedAt).FirstOrDefaultAsync(ct).ConfigureAwait(false);
            if (offAt is null || op.DeviceCreatedAt >= offAt)
            {
                return RunOutcome.Conflict(SyncConflictTypes.FeatureOff, "Offline Billing was switched off for this business when this was made.");
            }

            warnings.Add("Made before Offline Billing was switched off.");
        }

        var needed = op.Operation switch
        {
            SyncOperationTypes.CustomerCreate => PermissionCodes.CustomersManage,
            SyncOperationTypes.SalesPaymentCreate => PermissionCodes.SalesPaymentCollect,
            // Offline permissions disappear with the feature, so work from before the switch-off needs billing only.
            _ => offlineOn ? PermissionCodes.SalesOfflineCreate : PermissionCodes.SalesInvoiceCreate,
        };
        return await permissions.HasAsync(needed, ct).ConfigureAwait(false)
            ? null
            : RunOutcome.Conflict(SyncConflictTypes.NoPermission, $"The user may no longer do this ({needed}).", new Dictionary<string, object?> { ["permission"] = needed });
    }

    private async Task<RunOutcome> CustomerAsync(SyncOperation op, CancellationToken ct)
    {
        var p = JsonSerializer.Deserialize<OfflinePayloads.Customer>(op.Payload, OfflinePayloads.Json);
        if (p?.Id is not { } id || id == Guid.Empty)
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, "The new customer has no id.");
        }

        var on = await features.EnsureAsync(FeatureCodes.Customers, ct).ConfigureAwait(false);
        if (on.IsFailure)
        {
            return RunOutcome.Conflict(SyncConflictTypes.FeatureOff, on.Error!.Message);
        }

        var created = await customers.CreateOfflineAsync(
            new CustomerRequest(null, p.Name, p.Phone, p.Email, p.Gstin, p.StateCode, p.AddressLine1, null, p.City, p.PostalCode, null, null, null, true, null),
            id, ct).ConfigureAwait(false);
        return created.IsFailure ? Classify(created.Error!, hasCustomer: true) : RunOutcome.Applied(created.Value.Customer.Id, created.Value.Customer.Code, []);
    }

    private async Task<RunOutcome> InvoiceAsync(SyncOperation op, Device device, bool accepted, List<string> warnings, CancellationToken ct)
    {
        var p = JsonSerializer.Deserialize<OfflinePayloads.Invoice>(op.Payload, OfflinePayloads.Json);
        if (p is null || p.InvoiceNo is not { Length: > 0 } invoiceNo || p.InvoiceDate is not { } date)
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, "The offline bill has no number or date.");
        }

        var today = await time.TodayAsync(ct).ConfigureAwait(false);
        if (date > today.AddDays(1))
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, $"The bill is dated {date:dd MMM yyyy}, in the future. Check the phone's date.");
        }

        if (DocumentNumbers.DeviceNumberOf(invoiceNo, device.SeriesCode, FiscalYears.Of(date)) is null)
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, $"{invoiceNo} is not a number of this phone's series ({DocumentNumbers.DevicePrefix(device.SeriesCode, FiscalYears.Of(date))}…).");
        }

        if (await BlockedAsync(p.CustomerId, ct).ConfigureAwait(false) is { } blocked)
        {
            return blocked;
        }

        var settings = await settingsStore.GetAsync(ct).ConfigureAwait(false);
        var renumber = accepted && op.ConflictType == SyncConflictTypes.NumberTaken;
        var lines = p.Lines ?? [];
        var request = new CreateInvoiceRequest(
            op.ClientTransactionId, p.WarehouseId, p.CustomerId, p.CustomerName, p.CustomerPhone,
            lines.Select(l => new InvoiceLineRequest(l.ProductId, l.UnitId, null, l.Quantity, l.UnitPrice, l.DiscountPercent, l.DiscountAmount)).ToList(),
            p.InvoiceDiscount, p.Payments, p.UseCredit, p.Notes, p.CustomerEmail);
        var offline = new OfflineSale(
            device.Id, device.SeriesCode, renumber ? null : invoiceNo, renumber ? invoiceNo : null, date, op.DeviceCreatedAt,
            lines.Select(l => l.ListPrice).ToList(), settings.AllowNegativeStock, accepted);
        var created = await invoices.CreateOfflineAsync(request, offline, ct).ConfigureAwait(false);
        if (created.IsFailure)
        {
            return Classify(created.Error!, hasCustomer: p.CustomerId is not null);
        }

        var invoice = created.Value!;
        warnings.AddRange(invoice.Warnings ?? []);
        return RunOutcome.Applied(invoice.Invoice.Id, invoice.Invoice.InvoiceNo, warnings);
    }

    private async Task<RunOutcome> PaymentAsync(SyncOperation op, List<string> warnings, CancellationToken ct)
    {
        var p = JsonSerializer.Deserialize<OfflinePayloads.Payment>(op.Payload, OfflinePayloads.Json);
        if (p is null)
        {
            return RunOutcome.Rejected(SyncConflictTypes.Invalid, "The payment has no data.");
        }

        if (await BlockedAsync(p.CustomerId, ct).ConfigureAwait(false) is { } blocked)
        {
            return blocked;
        }

        var collected = await payments.CollectAsync(new CollectPaymentRequest(op.ClientTransactionId, p.CustomerId, p.PaymentMethodId, p.Amount, p.Reference, null), ct)
            .ConfigureAwait(false);
        return collected.IsFailure
            ? Classify(collected.Error!, hasCustomer: true)
            : RunOutcome.Applied(collected.Value!.Payment.Id, collected.Value.Payment.ReceiptNo, warnings);
    }

    /// <summary>
    /// A bill or payment for a customer the phone added offline waits while that customer is held for a manager
    /// (or was refused): it is never posted to a customer who does not exist.
    /// </summary>
    private async Task<RunOutcome?> BlockedAsync(Guid? customerId, CancellationToken ct)
    {
        if (customerId is not { } id || await db.Customers.AsNoTracking().AnyAsync(c => c.Id == id, ct).ConfigureAwait(false))
        {
            return null;
        }

        var creator = await db.SyncOperations.AsNoTracking()
            .Where(o => o.SubjectId == id && o.Operation == SyncOperationTypes.CustomerCreate)
            .Select(o => new { o.Id, o.Status, o.Resolution }).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return creator is null
            ? null
            : RunOutcome.Conflict(SyncConflictTypes.Blocked,
                creator.Status == SyncStatuses.Rejected || (creator.Status == SyncStatuses.Resolved && creator.Resolution == SyncResolutions.Rejected)
                    ? "The new customer it is for was refused, so it cannot be posted to them."
                    : "It is for a new customer added on the phone, who is waiting for a manager's decision. Decide on the customer first.",
                blockedBy: creator.Id);
    }

    /// <summary>Business problems a manager can decide are conflicts; anything else is invalid and rejected.</summary>
    private static RunOutcome Classify(Error error, bool hasCustomer) => error.Code switch
    {
        ErrorCodes.InsufficientStock => RunOutcome.Conflict(SyncConflictTypes.InsufficientStock,
            "The server has less stock than this sale. The business does not allow stock below zero for offline sales.", error.Details),
        ErrorCodes.CreditLimitExceeded => RunOutcome.Conflict(SyncConflictTypes.CreditLimit, error.Message, error.Details),
        ErrorCodes.CreditNotAllowed when hasCustomer => RunOutcome.Conflict(SyncConflictTypes.CreditLimit, error.Message, error.Details),
        ErrorCodes.PermissionDenied => RunOutcome.Conflict(SyncConflictTypes.PriceOrDiscount, error.Message, error.Details),
        ErrorCodes.InvoiceNumberTaken => RunOutcome.Conflict(SyncConflictTypes.NumberTaken, error.Message + " Accept it to give it the next online number.", error.Details),
        ErrorCodes.FeatureDisabled => RunOutcome.Conflict(SyncConflictTypes.FeatureOff, error.Message, error.Details),
        _ => RunOutcome.Rejected(SyncConflictTypes.Invalid, error.Message, error.Details),
    };
}
