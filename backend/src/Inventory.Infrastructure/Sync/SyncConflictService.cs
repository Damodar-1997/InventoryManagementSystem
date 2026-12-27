using System.Globalization;
using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Application.Sync;
using Inventory.Domain.Sync;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Sync;

/// <summary>
/// Offline work held for a manager (docs/design/05 §5): the web's Sync problems screen. Accepting posts it with the
/// manager's override; refusing posts nothing. Either way the decision, who made it and the notes are kept on the
/// operation and in the audit log, and the phone shows them. The server never changes offline work on its own.
/// </summary>
internal sealed class SyncConflictService(
    InventoryDbContext db,
    SyncOperationRunner runner,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : ISyncConflictService
{
    private static readonly CultureInfo India = CultureInfo.GetCultureInfo("en-IN");

    public async Task<PagedResult<SyncConflictListItem>> ListAsync(SyncConflictQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var rows = db.SyncOperations.AsNoTracking();
        rows = query.Status?.Trim().ToLowerInvariant() switch
        {
            "resolved" => rows.Where(o => o.Status == SyncStatuses.Resolved),
            "rejected" => rows.Where(o => o.Status == SyncStatuses.Rejected),
            "all" => rows.Where(o => o.Status == SyncStatuses.Conflict || o.Status == SyncStatuses.Resolved || o.Status == SyncStatuses.Rejected),
            _ => rows.Where(o => o.Status == SyncStatuses.Conflict),
        };
        if (query.DeviceId is { } deviceId)
        {
            rows = rows.Where(o => o.DeviceId == deviceId);
        }

        var total = await rows.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var list = await rows.OrderBy(o => o.Status == SyncStatuses.Conflict ? 0 : 1).ThenByDescending(o => o.ReceivedAt).ThenBy(o => o.DeviceSequence)
            .Skip(page.Skip).Take(page.PageSize).ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = await DescribeAsync(list, cancellationToken).ConfigureAwait(false);
        return new PagedResult<SyncConflictListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<SyncConflictView>> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var row = await db.SyncOperations.AsNoTracking().FirstOrDefaultAsync(o => o.Id == id, cancellationToken).ConfigureAwait(false);
        return row is null || row.Status is SyncStatuses.Applied or SyncStatuses.Received
            ? Error.NotFound("The sync problem")
            : await ViewAsync(row, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<SyncConflictView>> AcceptAsync(Guid id, ResolveConflictRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (row, notes, problem) = await OpenAsync(id, request, cancellationToken).ConfigureAwait(false);
        if (problem is not null)
        {
            return problem;
        }

        var device = await db.Devices.AsNoTracking().FirstAsync(d => d.Id == row!.DeviceId, cancellationToken).ConfigureAwait(false);
        var outcome = await runner.RunAsync(row!, device, accepted: true, cancellationToken).ConfigureAwait(false);
        if (outcome.Status != SyncStatuses.Applied)
        {
            // Still cannot be posted (a new customer to decide first, or invalid data): nothing changes.
            return Error.Rule(ErrorCodes.Conflict, outcome.Message);
        }

        db.ChangeTracker.Clear();
        var tracked = await db.SyncOperations.FirstAsync(o => o.Id == id, cancellationToken).ConfigureAwait(false);
        tracked.AcceptedBy(context.UserId!.Value, outcome.ResultJson(), notes, clock.UtcNow);
        audit.Record(AuditActions.SyncConflictAccepted, "sync_transaction", tracked.Id, newValues: new
        {
            tracked.Operation,
            tracked.ConflictType,
            tracked.DeviceId,
            CreatedBy = tracked.UserId,
            outcome.ServerId,
            outcome.Number,
            outcome.Warnings,
            Notes = notes,
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return await ViewAsync(tracked, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<SyncConflictView>> RejectAsync(Guid id, ResolveConflictRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (row, notes, problem) = await OpenAsync(id, request, cancellationToken).ConfigureAwait(false);
        if (problem is not null)
        {
            return problem;
        }

        var tracked = await db.SyncOperations.FirstAsync(o => o.Id == row!.Id, cancellationToken).ConfigureAwait(false);
        tracked.RejectedBy(context.UserId!.Value, notes, clock.UtcNow);
        audit.Record(AuditActions.SyncConflictRejected, "sync_transaction", tracked.Id, newValues: new
        {
            tracked.Operation,
            tracked.ConflictType,
            tracked.DeviceId,
            CreatedBy = tracked.UserId,
            Notes = notes,
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return await ViewAsync(tracked, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(SyncOperation? Row, string? Notes, Error? Problem)> OpenAsync(Guid id, ResolveConflictRequest request, CancellationToken ct)
    {
        var notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();
        if (notes?.Length > SyncOperation.ResolutionNotesMaxLength)
        {
            return (null, null, FieldErrors.For("notes", $"Use at most {SyncOperation.ResolutionNotesMaxLength} characters."));
        }

        var row = await db.SyncOperations.AsNoTracking().FirstOrDefaultAsync(o => o.Id == id, ct).ConfigureAwait(false);
        if (row is null || row.Status is SyncStatuses.Applied or SyncStatuses.Received)
        {
            return (null, null, Error.NotFound("The sync problem"));
        }

        return row.Status != SyncStatuses.Conflict
            ? (null, null, Error.Conflict(ErrorCodes.InvalidStatusTransition, "This was already decided."))
            : (row, notes, null);
    }

    private async Task<SyncConflictView> ViewAsync(SyncOperation row, CancellationToken ct)
    {
        var item = (await DescribeAsync([row], ct).ConfigureAwait(false))[0];
        using var doc = JsonDocument.Parse(row.Payload);
        var warnings = row.Result is { } result ? SyncPushService.ReadOutcome(result).Warnings : [];
        return new SyncConflictView(item, doc.RootElement.Clone(), SyncPushService.ReadDetails(row.Conflict), warnings);
    }

    private async Task<List<SyncConflictListItem>> DescribeAsync(List<SyncOperation> rows, CancellationToken ct)
    {
        var deviceIds = rows.Select(r => r.DeviceId).Distinct().ToList();
        var devices = await db.Devices.AsNoTracking().Where(d => deviceIds.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct).ConfigureAwait(false);
        var userIds = rows.Select(r => r.UserId).Concat(rows.Where(r => r.ResolvedBy != null).Select(r => r.ResolvedBy!.Value)).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct).ConfigureAwait(false);

        // Names of the customers the operations are for (saved ones, or the new customer's payload).
        var payloads = rows.ToDictionary(r => r.Id, r => JsonDocument.Parse(r.Payload));
        try
        {
            var customerIds = payloads.Values.Select(p => GuidOf(p.RootElement, "customerId")).OfType<Guid>().Distinct().ToList();
            var names = await db.Customers.AsNoTracking().Where(c => customerIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name, ct).ConfigureAwait(false);
            var pending = await db.SyncOperations.AsNoTracking().Where(o => o.SubjectId != null && customerIds.Contains(o.SubjectId.Value))
                .Select(o => new { o.SubjectId, o.Payload }).ToListAsync(ct).ConfigureAwait(false);
            foreach (var p in pending.Where(p => !names.ContainsKey(p.SubjectId!.Value)))
            {
                using var doc = JsonDocument.Parse(p.Payload);
                names[p.SubjectId!.Value] = TextOf(doc.RootElement, "name") ?? "New customer";
            }

            return rows.Select(r =>
            {
                var payload = payloads[r.Id].RootElement;
                var problem = r.Conflict is { } c ? SyncPushService.ReadProblem(c, r) : null;
                var outcome = r.Result is { } res ? SyncPushService.ReadOutcome(res) : null;
                var device = devices.GetValueOrDefault(r.DeviceId);
                var (summary, amount) = Summarise(r.Operation, payload, names);
                return new SyncConflictListItem(
                    r.Id, r.ClientTransactionId, r.Operation, r.Status, r.ConflictType, problem?.Message ?? "", summary, amount,
                    r.DeviceId, device?.Name ?? "—", device?.SeriesCode ?? "—", users.GetValueOrDefault(r.UserId) ?? "—",
                    r.DeviceCreatedAt, r.ReceivedAt, problem?.BlockedBy, r.Resolution, r.ResolutionNotes,
                    r.ResolvedBy is { } by ? users.GetValueOrDefault(by) : null, r.ResolvedAt, outcome?.Number);
            }).ToList();
        }
        finally
        {
            foreach (var doc in payloads.Values)
            {
                doc.Dispose();
            }
        }
    }

    private static (string Summary, decimal? Amount) Summarise(string operation, JsonElement p, Dictionary<Guid, string> names)
    {
        var customer = GuidOf(p, "customerId") is { } cid ? names.GetValueOrDefault(cid) : null;
        switch (operation)
        {
            case SyncOperationTypes.CustomerCreate:
                var phone = TextOf(p, "phone");
                return ($"New customer {TextOf(p, "name") ?? "—"}{(phone is null ? "" : " · " + phone)}", null);
            case SyncOperationTypes.SalesPaymentCreate:
                var paid = DecimalOf(p, "amount");
                return ($"Payment {Money(paid)} from {customer ?? "a customer"}", paid);
            default:
                var total = DecimalOf(p, "total");
                var lines = p.TryGetProperty("lines", out var l) && l.ValueKind == JsonValueKind.Array ? l.GetArrayLength() : 0;
                var who = customer ?? TextOf(p, "customerName") ?? "Walk-in customer";
                return ($"Bill {TextOf(p, "invoiceNo") ?? "—"} · {who} · {lines} {(lines == 1 ? "item" : "items")}", total);
        }
    }

    private static string Money(decimal? amount) => amount is { } a ? "₹" + a.ToString("#,##0.00", India) : "—";

    private static string? TextOf(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString() is { Length: > 0 } s ? s : null;

    private static Guid? GuidOf(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.TryGetGuid(out var g) ? g : null;

    private static decimal? DecimalOf(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var d) ? d : null;
}
