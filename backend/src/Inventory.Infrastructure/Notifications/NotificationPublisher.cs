using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Authorization;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Notifications;

/// <summary>Notification settings in platform.tenant_settings.</summary>
internal sealed class NotificationSettingsStore(TenantJsonSettings settings)
{
    public const string Key = "notifications";

    public Task<NotificationSettings> GetAsync(CancellationToken ct) => settings.GetAsync(Key, new NotificationSettings(), ct);

    public Task SetAsync(NotificationSettings value, CancellationToken ct) => settings.SetAsync(Key, value, ct);

    /// <summary>Whether the business wants this type (types without a switch are always on).</summary>
    public static bool Wants(NotificationSettings s, string type) => type switch
    {
        NotificationTypes.NewBill => s.NewBill,
        NotificationTypes.BillCancelled => s.BillCancelled,
        NotificationTypes.PaymentReceived => s.PaymentReceived,
        NotificationTypes.LowStock or NotificationTypes.OutOfStock => s.LowStock,
        NotificationTypes.DailySummary => s.DailySummary,
        _ => true,
    };
}

/// <inheritdoc cref="INotificationPublisher"/>
/// <remarks>
/// Recipients are worked out on the server from roles, user overrides and branch assignments, the same rules that
/// guard the screens, so nobody is told about a branch or a module they cannot open.
/// </remarks>
internal sealed class NotificationPublisher(
    InventoryDbContext db,
    PermissionService permissions,
    IFeatureGate features,
    NotificationSettingsStore settings,
    ITenantContext context,
    IClock clock) : INotificationPublisher
{
    private NotificationSettings? _settings;

    public async Task PublishAsync(NotificationMessage message, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);
        if (context.TenantId is not { } tenantId || !await features.IsEnabledAsync(FeatureCodes.Notifications, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        _settings ??= await settings.GetAsync(cancellationToken).ConfigureAwait(false);
        if (!NotificationSettingsStore.Wants(_settings, message.Type))
        {
            return;
        }

        var users = await db.Users.AsNoTracking()
            .Where(u => u.TenantId == tenantId && u.IsActive)
            .Where(u => message.OnlyUserId == null || u.Id == message.OnlyUserId)
            .Select(u => u.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (message.SkipActor && context.UserId is { } actor)
        {
            users.Remove(actor);
        }

        if (users.Count == 0)
        {
            return;
        }

        var everyBranch = (await db.UserRoles.AsNoTracking().Where(ur => users.Contains(ur.UserId))
            .Join(db.Roles, ur => ur.RoleId, r => r.Id, (ur, r) => new { ur.UserId, r.Code })
            .ToListAsync(cancellationToken).ConfigureAwait(false))
            .Where(x => BranchAccessRules.AllBranchRoles.Contains(x.Code))
            .Select(x => x.UserId)
            .ToHashSet();
        var inBranch = message.BranchId is { } branchId && !message.AllBranchesOnly
            ? (await db.UserBranches.AsNoTracking().Where(ub => ub.BranchId == branchId && users.Contains(ub.UserId)).Select(ub => ub.UserId)
                .ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet()
            : [];
        var alreadyTold = message.DedupeKey is { } key
            ? (await db.Notifications.AsNoTracking().Where(n => n.DedupeKey == key && n.ReadAt == null && users.Contains(n.UserId)).Select(n => n.UserId)
                .ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet()
            : [];

        var now = clock.UtcNow;
        foreach (var userId in users)
        {
            if (alreadyTold.Contains(userId))
            {
                continue;
            }

            // inventory.all_branches lets a user work in every branch, so branch news reaches them too; messages
            // meant only for owners and managers (AllBranchesOnly) still go by role.
            var granted = await permissions.ForUserAsync(userId, tenantId, cancellationToken).ConfigureAwait(false);
            var reaches = everyBranch.Contains(userId)
                || (!message.AllBranchesOnly
                    && (message.BranchId is null || inBranch.Contains(userId) || granted.Contains(PermissionCodes.InventoryAllBranches)));
            if (!reaches || !granted.Contains(PermissionCodes.NotificationsView) || !message.RequiredPermissions.All(granted.Contains))
            {
                continue;
            }

            db.Notifications.Add(Notification.Create(
                userId, message.BranchId, message.Type, message.Severity, message.Title, message.Body, message.EntityType, message.EntityId, message.DedupeKey, now));
        }
    }
}
