using Inventory.Application.Abstractions;
using Inventory.Application.Audit;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Application.Identity;
using Inventory.Domain.Audit;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Administration;

/// <inheritdoc cref="IMeService"/>
internal sealed class MeService(
    InventoryDbContext db,
    ITenantContext context,
    IPermissionService permissions,
    IFeatureGate features,
    ITenantAccessCache tenantAccess) : IMeService
{
    /// <summary>Owners and managers work in every branch; everybody else too with inventory.all_branches, else only in their assigned ones.</summary>
    private static readonly string[] AllBranchRoles = Stock.BranchAccessRules.AllBranchRoles;

    public async Task<Result> SetLanguageAsync(string? language, CancellationToken cancellationToken)
    {
        if (context.UserId is not { } userId)
        {
            return new Error(ErrorCodes.Unauthenticated, "Sign in first.", ErrorType.Unauthorized);
        }

        var code = (language ?? string.Empty).Trim().ToLowerInvariant();
        if (!Languages.All.Contains(code))
        {
            return Error.Validation("Choose English (en), Telugu (te) or Hindi (hi).", new Dictionary<string, object?> { ["field"] = "language" });
        }

        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        user.Language = code == "en" ? null : code;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Result.Success();
    }

    public async Task<Result<MeContext>> GetContextAsync(CancellationToken cancellationToken)
    {
        if (context.UserId is not { } userId)
        {
            return new Error(ErrorCodes.Unauthenticated, "Sign in first.", ErrorType.Unauthorized);
        }

        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        var effectivePermissions = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        var backupCodes = user.TwoFactorEnabled
            ? await db.Set<IdentityUserToken<Guid>>().AsNoTracking()
                .Where(t => t.UserId == userId && t.LoginProvider == Identity.BackupCodes.Provider && t.Name == Identity.BackupCodes.CodesName)
                .Select(t => t.Value).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false)
            : null;
        var me = new MeUser(user.Id, user.FullName, user.UserName!, user.Email, user.TenantId is null, user.TwoFactorEnabled, user.PhotoFileId,
            Identity.BackupCodes.CountStored(backupCodes), user.Language ?? "en");
        if (context.TenantId is not { } tenantId)
        {
            return new MeContext(me, null, [], null, [], effectivePermissions.Order(StringComparer.Ordinal).ToList(), 0);
        }

        var tenant = await db.TenantSet.AsNoTracking().FirstAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        var roleCodes = await db.UserRoles.Where(ur => ur.UserId == userId)
            .Join(db.Roles, ur => ur.RoleId, r => r.Id, (_, r) => r.Code)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var branches = db.BranchSet.AsNoTracking().Where(b => b.IsActive);
        if (!roleCodes.Any(AllBranchRoles.Contains) && !effectivePermissions.Contains(PermissionCodes.InventoryAllBranches))
        {
            var assigned = db.UserBranches.Where(ub => ub.UserId == userId).Select(ub => ub.BranchId);
            branches = branches.Where(b => assigned.Contains(b.Id));
        }

        var branchList = await branches.OrderByDescending(b => b.IsDefault).ThenBy(b => b.Name)
            .Select(b => new MeBranch(b.Id, b.Code, b.Name, b.IsDefault))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var enabled = await features.GetEffectiveAsync(tenantId, cancellationToken).ConfigureAwait(false);
        var version = (await tenantAccess.GetAsync(tenantId, cancellationToken).ConfigureAwait(false))?.ContextVersion ?? tenant.ContextVersion;

        return new MeContext(
            me,
            new MeTenant(tenant.Id, tenant.Code, tenant.DisplayName, tenant.LegalName, ValueMaps.ToDb(tenant.GstScheme), tenant.StateCode, tenant.CurrencyCode, tenant.TimeZone, tenant.LogoFileId, tenant.BusinessType),
            branchList,
            branchList.Any(b => b.Id == user.DefaultBranchId) ? user.DefaultBranchId : branchList.FirstOrDefault()?.Id,
            enabled.Order(StringComparer.Ordinal).ToList(),
            effectivePermissions.Order(StringComparer.Ordinal).ToList(),
            version);
    }
}

/// <inheritdoc cref="IAuditQueryService"/>
/// <remarks>sys.audit_logs is under RLS as well, so a tenant connection cannot read another tenant's rows even by mistake.</remarks>
internal sealed class AuditQueryService(InventoryDbContext db, ITenantContext context) : IAuditQueryService
{
    public Task<PagedResult<AuditLogItem>> ListOwnAsync(AuditLogQuery query, CancellationToken cancellationToken)
    {
        var tenantId = context.TenantId ?? throw new InvalidOperationException("The tenant audit log needs a tenant context.");
        return ListAsync(db.AuditLogSet.Where(a => a.TenantId == tenantId), query, cancellationToken);
    }

    public Task<PagedResult<AuditLogItem>> ListPlatformAsync(Guid? tenantId, AuditLogQuery query, CancellationToken cancellationToken)
    {
        if (!context.IsPlatformAdmin)
        {
            throw new InvalidOperationException("The platform audit log is for Super Admins.");
        }

        var logs = db.AuditLogSet.AsQueryable();
        if (tenantId is { } id)
        {
            logs = logs.Where(a => a.TenantId == id);
        }

        return ListAsync(logs, query, cancellationToken);
    }

    private async Task<PagedResult<AuditLogItem>> ListAsync(IQueryable<AuditLog> logs, AuditLogQuery query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        logs = logs.AsNoTracking();
        if (query.From is { } from)
        {
            logs = logs.Where(a => a.OccurredAt >= from);
        }

        if (query.To is { } to)
        {
            logs = logs.Where(a => a.OccurredAt < to);
        }

        if (!string.IsNullOrWhiteSpace(query.Action))
        {
            var action = query.Action.Trim();
            logs = action.EndsWith('.') ? logs.Where(a => a.Action.StartsWith(action)) : logs.Where(a => a.Action == action);
        }

        if (!string.IsNullOrWhiteSpace(query.EntityType))
        {
            var entityType = query.EntityType.Trim();
            logs = logs.Where(a => a.EntityType == entityType);
        }

        if (query.EntityId is { } entityId)
        {
            logs = logs.Where(a => a.EntityId == entityId);
        }

        if (query.UserId is { } userId)
        {
            logs = logs.Where(a => a.UserId == userId);
        }

        var total = await logs.LongCountAsync(ct).ConfigureAwait(false);
        var rows = await logs.OrderByDescending(a => a.OccurredAt).ThenByDescending(a => a.Id)
            .Skip(page.Skip).Take(page.PageSize)
            .GroupJoin(db.Users, a => a.UserId, u => (Guid?)u.Id, (a, u) => new { a, u })
            .SelectMany(x => x.u.DefaultIfEmpty(), (x, u) => new { x.a, UserName = u == null ? null : u.FullName })
            .ToListAsync(ct).ConfigureAwait(false);
        var items = rows.Select(r => new AuditLogItem(
                r.a.Id, r.a.OccurredAt, r.a.TenantId, r.a.UserId, r.UserName, r.a.ActingAs, r.a.Action, r.a.EntityType,
                r.a.EntityId, r.a.OldValues, r.a.NewValues, r.a.IpAddress, r.a.CorrelationId))
            .ToList();
        return new PagedResult<AuditLogItem>(items, page.Page, page.PageSize, total);
    }
}
