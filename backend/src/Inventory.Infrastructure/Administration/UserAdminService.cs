using Inventory.Application.Abstractions;
using Inventory.Application.Administration;
using Inventory.Application.Features;
using Inventory.Application.Identity;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Authorization;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Administration;

/// <inheritdoc cref="IUserAdminService"/>
/// <remarks>
/// Works on the current tenant only: the account query filter hides other tenants' users, and every lookup also names
/// the tenant explicitly. A Super Admin reaches it through <see cref="ITenantContext.BeginTenantScope"/>.
/// </remarks>
internal sealed partial class UserAdminService(
    InventoryDbContext db,
    ITenantContext context,
    UserManager<AppUser> users,
    PermissionService permissions,
    IFeatureGate features,
    IAuthService auth,
    ITenantAccessCache tenantAccess,
    IAuditTrail audit,
    IClock clock) : IUserAdminService
{
    public async Task<PagedResult<UserSummary>> ListAsync(UserListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var tenantId = RequireTenant();
        var q = db.Users.AsNoTracking().Where(u => u.TenantId == tenantId);
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = $"%{query.Search.Trim()}%";
            q = q.Where(u => EF.Functions.ILike(u.FullName, term) || EF.Functions.ILike(u.UserName!, term) || (u.Email != null && EF.Functions.ILike(u.Email, term)));
        }

        if (query.IsActive is { } active)
        {
            q = q.Where(u => u.IsActive == active);
        }

        var total = await q.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await q.OrderBy(u => u.FullName).Skip(page.Skip).Take(page.PageSize).ToListAsync(cancellationToken).ConfigureAwait(false);
        var roles = await RoleCodesAsync(rows.Select(r => r.Id).ToList(), cancellationToken).ConfigureAwait(false);
        var now = clock.UtcNow;
        var items = rows.Select(u => new UserSummary(
                u.Id, u.FullName, u.UserName!, u.Email, u.IsActive, u.MustChangePassword, IsLocked(u, now),
                roles.TryGetValue(u.Id, out var r) ? r : [], u.LastLoginAt, u.PhotoFileId))
            .ToList();
        return new PagedResult<UserSummary>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<UserDetail>> GetAsync(Guid userId, CancellationToken cancellationToken)
    {
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        return user is null ? Error.NotFound("User") : await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<UserDetail>> CreateAsync(CreateUserRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenantId = RequireTenant();
        if (string.IsNullOrWhiteSpace(request.FullName) || string.IsNullOrWhiteSpace(request.UserName))
        {
            return Error.Validation("Name and user name are required.");
        }

        var roleCodes = Normalize(request.Roles);
        if (roleCodes.Count == 0)
        {
            return Error.Validation("Choose at least one role.");
        }

        var roleCheck = await CheckRolesAsync(roleCodes, cancellationToken).ConfigureAwait(false);
        if (roleCheck.IsFailure)
        {
            return roleCheck.Error!;
        }

        var branchIds = request.BranchIds?.Distinct().ToList() ?? [];
        var branchCheck = await CheckBranchesAsync(branchIds, cancellationToken).ConfigureAwait(false);
        if (branchCheck is not null)
        {
            return branchCheck;
        }

        var now = clock.UtcNow;
        var user = new AppUser
        {
            Id = Ids.New(now),
            TenantId = tenantId,
            UserName = request.UserName.Trim(),
            Email = Clean(request.Email),
            PhoneNumber = Clean(request.Phone),
            FullName = request.FullName.Trim(),
            IsActive = true,
            MustChangePassword = true,
            DefaultBranchId = branchIds.Count > 0 ? branchIds[0] : null,
            CreatedAt = now,
            CreatedBy = context.UserId,
        };

        try
        {
            return await db.InTransactionAsync(async ct =>
            {
                var created = await users.CreateAsync(user, request.TemporaryPassword ?? string.Empty).ConfigureAwait(false);
                if (!created.Succeeded)
                {
                    throw new RollbackException(IdentityError(created));
                }

                foreach (var roleId in roleCheck.Value.Values)
                {
                    db.UserRoles.Add(new IdentityUserRole<Guid> { UserId = user.Id, RoleId = roleId });
                }

                db.UserBranches.AddRange(branchIds.Select(b => new UserBranch { TenantId = tenantId, UserId = user.Id, BranchId = b }));
                audit.Record(AuditActions.UserCreated, "user", user.Id, newValues: new { user.UserName, user.FullName, user.Email, roles = roleCodes, branches = branchIds });
                await db.SaveChangesAsync(ct).ConfigureAwait(false);
                return Result<UserDetail>.Success(await ToDetailAsync(user, ct).ConfigureAwait(false));
            }, cancellationToken).ConfigureAwait(false);
        }
        catch (RollbackException rollback)
        {
            return rollback.Error;
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_users_normalized_user_name"))
        {
            return Error.Conflict(ErrorCodes.DuplicateUserName, "That user name is already taken.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_users_email"))
        {
            return Error.Conflict(ErrorCodes.DuplicateUserName, "That email address is already used by another account.");
        }
    }

    public async Task<Result<UserDetail>> UpdateAsync(Guid userId, UpdateUserRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        if (string.IsNullOrWhiteSpace(request.FullName))
        {
            return Error.Validation("Name is required.");
        }

        if (request.DefaultBranchId is { } branchId && await CheckBranchesAsync([branchId], cancellationToken).ConfigureAwait(false) is { } branchError)
        {
            return branchError;
        }

        var before = new { user.FullName, user.Email, user.PhoneNumber, user.DefaultBranchId };
        user.FullName = request.FullName.Trim();
        user.Email = Clean(request.Email);
        user.NormalizedEmail = user.Email is null ? null : users.NormalizeEmail(user.Email);
        user.PhoneNumber = Clean(request.Phone);
        user.DefaultBranchId = request.DefaultBranchId;
        user.UpdatedAt = clock.UtcNow;
        user.UpdatedBy = context.UserId;
        audit.Record(AuditActions.UserUpdated, "user", user.Id, oldValues: before, newValues: new { user.FullName, user.Email, user.PhoneNumber, user.DefaultBranchId });
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_users_email"))
        {
            return Error.Conflict(ErrorCodes.DuplicateUserName, "That email address is already used by another account.");
        }

        return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<UserDetail>> SetActiveAsync(Guid userId, bool isActive, CancellationToken cancellationToken)
    {
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        if (userId == context.UserId)
        {
            return CannotChangeSelf;
        }

        if (user.IsActive == isActive)
        {
            return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
        }

        if (!isActive && await IsTenantAdminAsync(userId, cancellationToken).ConfigureAwait(false))
        {
            var remaining = await CountActiveTenantAdminsAsync(cancellationToken).ConfigureAwait(false) - 1;
            if (RoleAssignmentRules.CanRemoveTenantAdmin(remaining) != RoleAssignmentViolation.None)
            {
                return LastTenantAdmin;
            }
        }

        user.IsActive = isActive;
        user.UpdatedAt = clock.UtcNow;
        user.UpdatedBy = context.UserId;
        audit.Record(isActive ? AuditActions.UserActivated : AuditActions.UserDeactivated, "user", user.Id);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        if (!isActive)
        {
            await auth.RevokeAllSessionsAsync(user.Id, "deactivated", cancellationToken).ConfigureAwait(false);
        }

        return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<UserDetail>> SetRolesAsync(Guid userId, SetRolesRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        if (userId == context.UserId)
        {
            return CannotChangeSelf;
        }

        var wanted = Normalize(request.Roles);
        if (wanted.Count == 0)
        {
            return Error.Validation("Choose at least one role.");
        }

        var current = (await RoleCodesAsync([userId], cancellationToken).ConfigureAwait(false)).GetValueOrDefault(userId) ?? [];
        var added = wanted.Except(current, StringComparer.Ordinal).ToList();
        var removed = current.Except(wanted, StringComparer.Ordinal).ToList();

        var check = await CheckRolesAsync(added, cancellationToken).ConfigureAwait(false);
        if (check.IsFailure)
        {
            return check.Error!;
        }

        if (removed.Contains(SystemRoles.TenantAdmin) && user.IsActive)
        {
            var remaining = await CountActiveTenantAdminsAsync(cancellationToken).ConfigureAwait(false) - 1;
            if (RoleAssignmentRules.CanRemoveTenantAdmin(remaining) != RoleAssignmentViolation.None)
            {
                return LastTenantAdmin;
            }
        }

        var roleIds = await TenantRoleIdsAsync(cancellationToken).ConfigureAwait(false);
        var existing = await db.UserRoles.Where(ur => ur.UserId == userId).ToListAsync(cancellationToken).ConfigureAwait(false);
        db.UserRoles.RemoveRange(existing.Where(ur => roleIds.Where(kv => removed.Contains(kv.Key)).Any(kv => kv.Value == ur.RoleId)));
        foreach (var code in added)
        {
            db.UserRoles.Add(new IdentityUserRole<Guid> { UserId = userId, RoleId = roleIds[code] });
        }

        audit.Record(AuditActions.UserRolesChanged, "user", userId, oldValues: new { roles = current }, newValues: new { roles = wanted });
        await BumpContextAsync(cancellationToken).ConfigureAwait(false);
        return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<UserDetail>> SetOverridesAsync(Guid userId, SetOverridesRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        if (userId == context.UserId)
        {
            return CannotChangeSelf;
        }

        var wanted = (request.Overrides ?? [])
            .GroupBy(o => (o.Code ?? string.Empty).Trim().ToLowerInvariant(), StringComparer.Ordinal)
            .Select(g => new PermissionOverrideView(g.Key, g.Last().IsGranted))
            .ToList();
        var ids = await db.Permissions.Where(p => !p.IsPlatform).ToDictionaryAsync(p => p.Code, p => p.Id, StringComparer.Ordinal, cancellationToken).ConfigureAwait(false);
        var existing = await db.UserPermissions.Where(up => up.UserId == userId).ToListAsync(cancellationToken).ConfigureAwait(false);
        var codeById = ids.ToDictionary(kv => kv.Value, kv => kv.Key);

        // Clients send the whole list back, so a grant that is already stored is kept as it is. Only a new grant has to
        // be within the actor's own permissions; otherwise switching a feature off would freeze every user who holds
        // one of its permissions.
        var alreadyGranted = existing.Where(e => e.IsGranted).Select(e => codeById.GetValueOrDefault(e.PermissionId)).ToHashSet(StringComparer.Ordinal);
        var actor = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        foreach (var item in wanted)
        {
            if (item.IsGranted && alreadyGranted.Contains(item.Code))
            {
                continue;
            }

            var violation = RoleAssignmentRules.CanOverridePermission(item.Code, item.IsGranted, actor);
            if (violation != RoleAssignmentViolation.None)
            {
                return ToError(violation, item.Code);
            }
        }
        var before = existing.Select(e => new PermissionOverrideView(codeById.GetValueOrDefault(e.PermissionId, "?"), e.IsGranted)).ToList();
        db.UserPermissions.RemoveRange(existing);
        var now = clock.UtcNow;
        foreach (var item in wanted)
        {
            db.UserPermissions.Add(new UserPermission { UserId = userId, PermissionId = ids[item.Code], IsGranted = item.IsGranted, GrantedBy = context.UserId, GrantedAt = now });
        }

        audit.Record(AuditActions.UserPermissionsChanged, "user", userId, oldValues: new { overrides = before }, newValues: new { overrides = wanted });
        await BumpContextAsync(cancellationToken).ConfigureAwait(false);
        return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<UserDetail>> SetBranchesAsync(Guid userId, SetBranchesRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenantId = RequireTenant();
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        var wanted = (request.BranchIds ?? []).Distinct().ToList();
        if (await CheckBranchesAsync(wanted, cancellationToken).ConfigureAwait(false) is { } branchError)
        {
            return branchError;
        }

        var existing = await db.UserBranches.Where(ub => ub.UserId == userId).ToListAsync(cancellationToken).ConfigureAwait(false);
        db.UserBranches.RemoveRange(existing);
        db.UserBranches.AddRange(wanted.Select(b => new UserBranch { TenantId = tenantId, UserId = userId, BranchId = b }));
        audit.Record(AuditActions.UserUpdated, "user", userId, oldValues: new { branches = existing.Select(e => e.BranchId) }, newValues: new { branches = wanted });
        await BumpContextAsync(cancellationToken).ConfigureAwait(false);
        return await ToDetailAsync(user, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result> ResetPasswordAsync(Guid userId, ResetPasswordRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        if (userId == context.UserId)
        {
            return Error.Rule(ErrorCodes.CannotChangeSelf, "Use Change password for your own account.");
        }

        var token = await users.GeneratePasswordResetTokenAsync(user).ConfigureAwait(false);
        var reset = await users.ResetPasswordAsync(user, token, request.TemporaryPassword ?? string.Empty).ConfigureAwait(false);
        if (!reset.Succeeded)
        {
            return IdentityError(reset);
        }

        user.MustChangePassword = true;
        user.LockoutEnd = null;
        user.AccessFailedCount = 0;
        audit.Record(AuditActions.PasswordReset, "user", user.Id, newValues: new { byAdmin = true });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await auth.RevokeAllSessionsAsync(user.Id, "password_reset", cancellationToken).ConfigureAwait(false);
        return Result.Success();
    }

    public async Task<Result> UnlockAsync(Guid userId, CancellationToken cancellationToken)
    {
        var user = await FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        user.LockoutEnd = null;
        user.AccessFailedCount = 0;
        audit.Record(AuditActions.UserUpdated, "user", user.Id, newValues: new { unlocked = true });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Result.Success();
    }

    public async Task<Result<PagedResult<LoginHistoryItem>>> GetLoginHistoryAsync(Guid userId, PageRequest page, CancellationToken cancellationToken)
    {
        if (await FindAsync(userId, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("User");
        }

        var q = db.LoginHistory.AsNoTracking().Where(h => h.UserId == userId);
        var total = await q.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await q.OrderByDescending(h => h.OccurredAt).Skip(page.Skip).Take(page.PageSize).ToListAsync(cancellationToken).ConfigureAwait(false);
        return new PagedResult<LoginHistoryItem>(
            rows.Select(h => new LoginHistoryItem(h.OccurredAt, h.Succeeded, h.FailureReason, h.ClientType, h.IpAddress?.ToString(), h.UserAgent)).ToList(),
            page.Page, page.PageSize, total);
    }

    public async Task<IReadOnlyList<RoleView>> ListRolesAsync(CancellationToken cancellationToken)
    {
        var tenantId = RequireTenant();
        var roles = await db.Roles.AsNoTracking().Where(r => r.TenantId == tenantId && r.ArchivedAt == null)
            .OrderByDescending(r => r.IsSystem).ThenBy(r => r.Name).ToListAsync(cancellationToken).ConfigureAwait(false);
        var roleIds = roles.Select(r => r.Id).ToList();
        var grants = await db.RolePermissions.AsNoTracking().Where(rp => roleIds.Contains(rp.RoleId))
            .Join(db.Permissions, rp => rp.PermissionId, p => p.Id, (rp, p) => new { rp.RoleId, p.Code })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var holders = await db.UserRoles.AsNoTracking().Where(ur => roleIds.Contains(ur.RoleId))
            .GroupBy(ur => ur.RoleId).Select(g => new { RoleId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.RoleId, g => g.Count, cancellationToken).ConfigureAwait(false);
        return roles.Select(r => new RoleView(
                r.Code,
                r.Name!,
                r.IsSystem ? SystemRoles.TenantRoles.FirstOrDefault(d => d.Code == r.Code)?.Description : r.Description,
                r.IsSystem,
                grants.Where(g => g.RoleId == r.Id).Select(g => g.Code).Order(StringComparer.Ordinal).ToList(),
                holders.GetValueOrDefault(r.Id)))
            .ToList();
    }

    public async Task<IReadOnlyList<PermissionView>> ListPermissionsAsync(CancellationToken cancellationToken)
    {
        var effective = await features.GetEffectiveAsync(RequireTenant(), cancellationToken).ConfigureAwait(false);
        return PermissionCatalog.All.Where(p => !p.IsPlatform)
            .Select(p => new PermissionView(
                p.Code, p.FeatureCode, p.Description, p.FeatureCode is null || effective.Contains(p.FeatureCode), DepartmentOf(p),
                p.Code.EndsWith(".view", StringComparison.Ordinal)))
            .ToList();
    }

    private static readonly Error CannotChangeSelf = Error.Rule(ErrorCodes.CannotChangeSelf, "You cannot change your own roles, permissions or status.");

    private static readonly Error LastTenantAdmin = Error.Rule(ErrorCodes.LastTenantAdmin, "The business must keep at least one active Owner (Tenant Admin).");

    private Guid RequireTenant() =>
        context.TenantId ?? throw new InvalidOperationException("User administration needs a tenant context.");

    private Task<AppUser?> FindAsync(Guid userId, CancellationToken ct)
    {
        var tenantId = RequireTenant();
        return db.Users.FirstOrDefaultAsync(u => u.Id == userId && u.TenantId == tenantId, ct);
    }

    private async Task<Dictionary<Guid, IReadOnlyList<string>>> RoleCodesAsync(List<Guid> userIds, CancellationToken ct)
    {
        var rows = await db.UserRoles.AsNoTracking().Where(ur => userIds.Contains(ur.UserId))
            .Join(db.Roles, ur => ur.RoleId, r => r.Id, (ur, r) => new { ur.UserId, r.Code })
            .ToListAsync(ct).ConfigureAwait(false);
        return rows.GroupBy(r => r.UserId).ToDictionary(g => g.Key, g => (IReadOnlyList<string>)g.Select(x => x.Code).Order(StringComparer.Ordinal).ToList());
    }

    private async Task<Dictionary<string, Guid>> TenantRoleIdsAsync(CancellationToken ct)
    {
        var tenantId = RequireTenant();
        return await db.Roles.Where(r => r.TenantId == tenantId).ToDictionaryAsync(r => r.Code, r => r.Id, StringComparer.Ordinal, ct).ConfigureAwait(false);
    }

    /// <summary>Every role must exist in this tenant and be within what the actor may grant.</summary>
    private async Task<Result<Dictionary<string, Guid>>> CheckRolesAsync(IReadOnlyCollection<string> roleCodes, CancellationToken ct)
    {
        var tenantId = RequireTenant();
        var actor = await permissions.GetEffectiveAsync(ct).ConfigureAwait(false);
        var effectiveFeatures = await features.GetEffectiveAsync(tenantId, ct).ConfigureAwait(false);

        // The business's copy of each role decides, built-in or its own: what the role gives today is what counts.
        var codes = roleCodes.ToList();
        var tenantRoles = await db.Roles.AsNoTracking().Where(r => r.TenantId == tenantId && r.ArchivedAt == null && codes.Contains(r.Code))
            .ToDictionaryAsync(r => r.Code, r => r.Id, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var roleIds = tenantRoles.Values.ToList();
        var grants = (await db.RolePermissions.AsNoTracking().Where(rp => roleIds.Contains(rp.RoleId))
                .Join(db.Permissions, rp => rp.PermissionId, p => p.Id, (rp, p) => new { rp.RoleId, p.Code })
                .ToListAsync(ct).ConfigureAwait(false))
            .ToLookup(g => g.RoleId, g => g.Code);
        var chosen = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var code in roleCodes)
        {
            var violation = tenantRoles.TryGetValue(code, out var roleId)
                ? RoleAssignmentRules.CanGrantAll(grants[roleId], actor, effectiveFeatures)
                : SystemRoles.All.Any(r => r.Code == code && r.IsPlatform) ? RoleAssignmentViolation.PlatformScope : RoleAssignmentViolation.UnknownRole;

            if (violation != RoleAssignmentViolation.None)
            {
                return ToError(violation, code);
            }

            chosen[code] = tenantRoles[code];
        }

        return chosen;
    }

    private async Task<Error?> CheckBranchesAsync(List<Guid> branchIds, CancellationToken ct)
    {
        if (branchIds.Count == 0)
        {
            return null;
        }

        // Branches are tenant-owned: the query filter and RLS hide other tenants' branches, so they count as unknown.
        var found = await db.BranchSet.CountAsync(b => branchIds.Contains(b.Id) && b.IsActive, ct).ConfigureAwait(false);
        return found == branchIds.Count ? null : Error.Validation("One or more branches do not exist.", new Dictionary<string, object?> { ["field"] = "branchIds" });
    }

    private Task<bool> IsTenantAdminAsync(Guid userId, CancellationToken ct) =>
        db.UserRoles.Where(ur => ur.UserId == userId)
            .Join(db.Roles, ur => ur.RoleId, r => r.Id, (_, r) => r.Code)
            .AnyAsync(code => code == SystemRoles.TenantAdmin, ct);

    private Task<int> CountActiveTenantAdminsAsync(CancellationToken ct)
    {
        var tenantId = RequireTenant();
        return db.Users.Where(u => u.TenantId == tenantId && u.IsActive)
            .Join(db.UserRoles, u => u.Id, ur => ur.UserId, (u, ur) => new { u.Id, ur.RoleId })
            .Join(db.Roles.Where(r => r.Code == SystemRoles.TenantAdmin && r.TenantId == tenantId), x => x.RoleId, r => r.Id, (x, _) => x.Id)
            .Distinct()
            .CountAsync(ct);
    }

    /// <summary>Role, override and branch changes alter what /me/context returns, so the tenant's context version moves.</summary>
    private async Task BumpContextAsync(CancellationToken ct)
    {
        var tenantId = RequireTenant();
        var tenant = await db.TenantSet.FirstAsync(t => t.Id == tenantId, ct).ConfigureAwait(false);
        tenant.BumpContextVersion();
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
        tenantAccess.Invalidate(tenantId);
    }

    private async Task<UserDetail> ToDetailAsync(AppUser user, CancellationToken ct)
    {
        var roles = (await RoleCodesAsync([user.Id], ct).ConfigureAwait(false)).GetValueOrDefault(user.Id) ?? [];
        var overrides = await db.UserPermissions.AsNoTracking().Where(up => up.UserId == user.Id)
            .Join(db.Permissions, up => up.PermissionId, p => p.Id, (up, p) => new PermissionOverrideView(p.Code, up.IsGranted))
            .ToListAsync(ct).ConfigureAwait(false);
        var branches = await db.UserBranches.AsNoTracking().Where(ub => ub.UserId == user.Id).Select(ub => ub.BranchId).ToListAsync(ct).ConfigureAwait(false);
        var effective = await permissions.ForUserAsync(user.Id, user.TenantId, ct).ConfigureAwait(false);
        return new UserDetail(
            user.Id, user.FullName, user.UserName!, user.Email, user.PhoneNumber, user.IsActive, user.MustChangePassword,
            IsLocked(user, clock.UtcNow), user.DefaultBranchId, roles, overrides, branches,
            effective.Order(StringComparer.Ordinal).ToList(), user.LastLoginAt, user.CreatedAt, user.PhotoFileId);
    }

    private static Error ToError(RoleAssignmentViolation violation, string code) => violation switch
    {
        RoleAssignmentViolation.PlatformScope => Error.Forbidden(ErrorCodes.PlatformScope, $"{code} is a platform role or permission and cannot be given to business users."),
        RoleAssignmentViolation.ExceedsOwnPermissions => Error.Forbidden(ErrorCodes.ExceedsOwnPermissions, $"You cannot grant {code}: it includes permissions you do not hold.",
            new Dictionary<string, object?> { ["target"] = code }),
        RoleAssignmentViolation.LastTenantAdmin => LastTenantAdmin,
        RoleAssignmentViolation.UnknownRole => Error.Validation($"There is no role {code}.", new Dictionary<string, object?> { ["field"] = "roles" }),
        RoleAssignmentViolation.UnknownPermission => Error.Validation($"There is no permission {code}.", new Dictionary<string, object?> { ["field"] = "overrides" }),
        _ => Error.Validation("The change is not allowed."),
    };

    private static Error IdentityError(IdentityResult result) => new(
        ErrorCodes.PasswordRejected,
        "The password or user name was not accepted.",
        ErrorType.Validation,
        new Dictionary<string, object?> { ["errors"] = result.Errors.Select(e => e.Description).ToArray() });

    private static List<string> Normalize(IReadOnlyList<string>? codes) =>
        (codes ?? []).Where(c => !string.IsNullOrWhiteSpace(c)).Select(c => c.Trim().ToUpperInvariant()).Distinct(StringComparer.Ordinal).ToList();

    private static bool IsLocked(AppUser user, DateTimeOffset now) => user.LockoutEnd is { } end && end > now;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
