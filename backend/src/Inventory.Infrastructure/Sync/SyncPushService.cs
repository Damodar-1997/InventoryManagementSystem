using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Application.Sync;
using Inventory.Domain.Authorization;
using Inventory.Domain.Messaging;
using Inventory.Domain.Sync;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Sync;

/// <summary>
/// The phone's upload (docs/design/05 §4.2). Operations run in the phone's order, each in its own transaction, and
/// each is recorded once by its client transaction id: sending it again returns the stored outcome (duplicate), and
/// the same id with different content is refused. Nothing the phone made is dropped: it is applied, held for a
/// manager (conflict, with a notification) or rejected with the reason, and the phone shows which.
/// </summary>
internal sealed class SyncPushService(
    InventoryDbContext db,
    SyncOperationRunner runner,
    INotificationPublisher publisher,
    ITenantContext context,
    IClock clock) : ISyncPushService
{
    public const int MaxOperations = 100;
    private const int MaxPayloadLength = 200_000;

    public async Task<Result<SyncPushResult>> PushAsync(SyncPushRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var device = await DeviceAsync(request.DeviceId, cancellationToken).ConfigureAwait(false);
        if (device is null)
        {
            return FieldErrors.For("deviceId", "Register this phone for offline billing first.");
        }

        var operations = request.Operations ?? [];
        if (operations.Count > MaxOperations)
        {
            return FieldErrors.For("operations", $"Send at most {MaxOperations} operations at a time.");
        }

        var userId = context.UserId ?? throw new InvalidOperationException("Sync needs the signed-in user.");
        var results = new List<SyncOperationResult>(operations.Count);
        foreach (var op in operations.OrderBy(o => o.DeviceSequence ?? long.MaxValue))
        {
            results.Add(await PushOneAsync(op, device, userId, cancellationToken).ConfigureAwait(false));
        }

        db.ChangeTracker.Clear();
        var tracked = await db.Devices.FirstAsync(d => d.Id == device.Id, cancellationToken).ConfigureAwait(false);
        tracked.Seen(userId, string.IsNullOrWhiteSpace(request.DeviceName) ? null : Trim(request.DeviceName, Device.NameMaxLength),
            string.IsNullOrWhiteSpace(request.AppVersion) ? null : Trim(request.AppVersion, Device.AppVersionMaxLength), clock.UtcNow);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return new SyncPushResult(results, clock.UtcNow);
    }

    public async Task<Result<SyncPushResult>> StatusAsync(SyncStatusRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var device = await DeviceAsync(request.DeviceId, cancellationToken).ConfigureAwait(false);
        if (device is null)
        {
            return FieldErrors.For("deviceId", "Register this phone for offline billing first.");
        }

        var ids = (request.ClientTransactionIds ?? []).Distinct().Take(500).ToList();
        var rows = await db.SyncOperations.AsNoTracking().Where(o => o.DeviceId == device.Id && ids.Contains(o.ClientTransactionId))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return new SyncPushResult(rows.Select(r => ResultOf(r, repeat: false)).ToList(), clock.UtcNow);
    }

    private async Task<SyncOperationResult> PushOneAsync(SyncOperationRequest op, Device device, Guid userId, CancellationToken ct)
    {
        var id = op.ClientTransactionId ?? Guid.Empty;
        if (id == Guid.Empty || op.DeviceSequence is not { } sequence || op.DeviceCreatedAt is not { } createdAt
            || op.Operation is not { } type || !SyncOperationTypes.All.Contains(type) || op.Payload is not { ValueKind: JsonValueKind.Object } payload)
        {
            return Refused(id, SyncConflictTypes.Invalid, "The operation is missing its id, order, time, type or data.");
        }

        var text = payload.GetRawText();
        if (text.Length > MaxPayloadLength)
        {
            return Refused(id, SyncConflictTypes.Invalid, "The operation is too large.");
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(text));
        var row = await db.SyncOperations.FirstOrDefaultAsync(o => o.ClientTransactionId == id, ct).ConfigureAwait(false);
        if (row is null)
        {
            var subject = type == SyncOperationTypes.CustomerCreate && payload.TryGetProperty("id", out var sid) && sid.TryGetGuid(out var customerId) ? customerId : (Guid?)null;
            row = SyncOperation.Receive(device.Id, userId, id, type, sequence, text, hash, subject, createdAt, clock.UtcNow);
            db.SyncOperations.Add(row);
            try
            {
                await db.SaveChangesAsync(ct).ConfigureAwait(false);
            }
            catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_sync_transactions_client_txn"))
            {
                // The same operation arrived twice at the same moment: the other request records it.
                db.ChangeTracker.Clear();
                row = await db.SyncOperations.FirstAsync(o => o.ClientTransactionId == id, ct).ConfigureAwait(false);
            }
        }

        if (!row.PayloadHash.AsSpan().SequenceEqual(hash) || row.Operation != type || row.DeviceId != device.Id)
        {
            return Refused(id, SyncConflictTypes.ReusedId, "This transaction id was already used for different data, so it was not saved again.");
        }

        if (row.Status != SyncStatuses.Received)
        {
            row.Repeated();
            await db.SaveChangesAsync(ct).ConfigureAwait(false);
            return ResultOf(row, repeat: true);
        }

        // New, or left half-way by an earlier attempt: run it. The billing services are idempotent on the same id.
        var rowId = row.Id;
        var outcome = await runner.RunAsync(row, device, accepted: false, ct).ConfigureAwait(false);
        db.ChangeTracker.Clear();
        row = await db.SyncOperations.FirstAsync(o => o.Id == rowId, ct).ConfigureAwait(false);
        var now = clock.UtcNow;
        switch (outcome.Status)
        {
            case SyncStatuses.Applied:
                row.Applied(outcome.ResultJson(), now);
                break;
            case SyncStatuses.Conflict:
                row.Conflicted(outcome.ProblemType!, outcome.ProblemJson(), now);
                await NotifyAsync(row, device, outcome, ct).ConfigureAwait(false);
                break;
            default:
                row.Rejected(outcome.ProblemType!, outcome.ProblemJson(), now);
                break;
        }

        if (outcome.Status == SyncStatuses.Applied && outcome.Warnings.Any(w => w.Contains("below zero", StringComparison.Ordinal)))
        {
            await NotifyAsync(row, device, outcome, ct).ConfigureAwait(false);
        }

        await db.SaveChangesAsync(ct).ConfigureAwait(false);
        return ResultOf(row, repeat: false);
    }

    /// <summary>Managers who resolve sync conflicts hear about a conflict, and about offline sales that took stock below zero.</summary>
    private async Task NotifyAsync(SyncOperation row, Device device, RunOutcome outcome, CancellationToken ct)
    {
        var what = row.Operation switch
        {
            SyncOperationTypes.CustomerCreate => "A new customer",
            SyncOperationTypes.SalesPaymentCreate => "A payment",
            _ => "An offline bill",
        };
        var (title, body) = outcome.Status == SyncStatuses.Conflict
            ? ($"{what} from {device.Name} needs a decision", Trim(outcome.Message, 400))
            : ($"Offline bill {outcome.Number} took stock below zero", Trim(string.Join(" ", outcome.Warnings.Where(w => w.Contains("below zero", StringComparison.Ordinal))), 400));
        await publisher.PublishAsync(new NotificationMessage(
            NotificationTypes.SyncConflict, NotificationSeverities.Warning, Trim(title, 150), body, null, "sync_transaction", row.Id,
            [PermissionCodes.SyncConflictsResolve], DedupeKey: $"sync:{row.Id}"), ct).ConfigureAwait(false);
    }

    private async Task<Device?> DeviceAsync(Guid? id, CancellationToken ct) =>
        id is { } deviceId ? await db.Devices.AsNoTracking().FirstOrDefaultAsync(d => d.Id == deviceId, ct).ConfigureAwait(false) : null;

    private static SyncOperationResult Refused(Guid id, string type, string message) =>
        new(id, SyncStatuses.Rejected, null, new SyncProblem(type, message, null, null, null));

    /// <summary>The phone's view of a stored operation.</summary>
    internal static SyncOperationResult ResultOf(SyncOperation row, bool repeat)
    {
        var outcome = row.Result is { } result ? ReadOutcome(result) : null;
        var problem = row.Conflict is { } conflict ? ReadProblem(conflict, row) : null;
        if (problem is null && row.Status == SyncStatuses.Resolved)
        {
            problem = new SyncProblem(row.ConflictType ?? SyncConflictTypes.Invalid, "", null, row.Resolution, row.ResolutionNotes);
        }

        var status = row.Status == SyncStatuses.Applied && repeat ? SyncStatuses.Duplicate : row.Status;
        return new SyncOperationResult(row.ClientTransactionId, status, outcome, problem);
    }

    internal static SyncOutcome ReadOutcome(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var serverId = root.TryGetProperty("serverId", out var s) && s.ValueKind == JsonValueKind.String && s.TryGetGuid(out var g) ? g : (Guid?)null;
        var number = root.TryGetProperty("number", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
        var warnings = root.TryGetProperty("warnings", out var w) && w.ValueKind == JsonValueKind.Array
            ? w.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToList()
            : [];
        return new SyncOutcome(serverId, number, warnings);
    }

    internal static SyncProblem ReadProblem(string json, SyncOperation row)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var message = root.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString()! : "";
        var blockedBy = root.TryGetProperty("blockedBy", out var b) && b.ValueKind == JsonValueKind.String && b.TryGetGuid(out var g) ? g : (Guid?)null;
        return new SyncProblem(row.ConflictType ?? SyncConflictTypes.Invalid, message, blockedBy, row.Resolution, row.ResolutionNotes);
    }

    internal static IReadOnlyDictionary<string, object?>? ReadDetails(string? json)
    {
        if (json is null)
        {
            return null;
        }

        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.TryGetProperty("details", out var d) && d.ValueKind == JsonValueKind.Object
            ? JsonSerializer.Deserialize<Dictionary<string, object?>>(d.GetRawText(), OfflinePayloads.Json)
            : null;
    }

    private static string Trim(string value, int max) => value.Length <= max ? value : value[..max];
}
