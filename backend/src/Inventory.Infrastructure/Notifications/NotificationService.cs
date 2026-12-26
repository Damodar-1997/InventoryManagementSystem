using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Notifications;

/// <summary>The signed-in user's own notifications (never anyone else's) and the business's notification settings.</summary>
internal sealed class NotificationService(
    InventoryDbContext db,
    NotificationSettingsStore settings,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : INotificationService
{
    public async Task<PagedResult<NotificationView>> ListAsync(NotificationQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var paging = new PageRequest(query.Page, query.PageSize);
        var mine = Mine();
        if (query.Unread == true)
        {
            mine = mine.Where(n => n.ReadAt == null);
        }

        var total = await mine.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var items = await mine.OrderByDescending(n => n.CreatedAt).ThenByDescending(n => n.Id)
            .Skip(paging.Skip).Take(paging.PageSize)
            .Select(n => new NotificationView(n.Id, n.Type, n.Severity, n.Title, n.Body, n.EntityType, n.EntityId, n.CreatedAt, n.ReadAt))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return new PagedResult<NotificationView>(items, paging.Page, paging.PageSize, total);
    }

    public async Task<UnreadCount> UnreadCountAsync(CancellationToken cancellationToken) =>
        new(await Mine().CountAsync(n => n.ReadAt == null, cancellationToken).ConfigureAwait(false));

    public async Task<Result<NotificationView>> MarkReadAsync(Guid id, CancellationToken cancellationToken)
    {
        var userId = context.UserId;
        var notification = await db.Notifications.FirstOrDefaultAsync(n => n.Id == id && n.UserId == userId, cancellationToken).ConfigureAwait(false);
        if (notification is null)
        {
            return Error.NotFound("Notification");
        }

        notification.MarkRead(clock.UtcNow);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return new NotificationView(
            notification.Id, notification.Type, notification.Severity, notification.Title, notification.Body, notification.EntityType, notification.EntityId,
            notification.CreatedAt, notification.ReadAt);
    }

    public async Task<UnreadCount> MarkAllReadAsync(CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        await Mine().Where(n => n.ReadAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAt, now), cancellationToken).ConfigureAwait(false);
        return new UnreadCount(0);
    }

    public Task<NotificationSettings> GetSettingsAsync(CancellationToken cancellationToken) => settings.GetAsync(cancellationToken);

    public async Task<Result<NotificationSettings>> UpdateSettingsAsync(NotificationSettings value, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(value);
        if (!TimeOnly.TryParseExact(value.DailySummaryTime?.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time))
        {
            return FieldErrors.For("dailySummaryTime", "Enter a time like 21:00.");
        }

        value = value with { DailySummaryTime = time.ToString("HH:mm", CultureInfo.InvariantCulture) };
        var before = await settings.GetAsync(cancellationToken).ConfigureAwait(false);
        await settings.SetAsync(value, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.NotificationSettingsUpdated, "tenant_setting", null, before, value);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return value;
    }

    private IQueryable<Domain.Messaging.Notification> Mine()
    {
        var userId = context.UserId;
        return db.Notifications.AsNoTracking().Where(n => n.UserId == userId);
    }
}
