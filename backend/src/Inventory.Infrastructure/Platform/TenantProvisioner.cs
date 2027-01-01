using Inventory.Application.Abstractions;
using Inventory.Application.Tenancy;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Platform;

internal sealed record ProvisionTenant(
    string TenantCode,
    string LegalName,
    string DisplayName,
    string? PlanCode,
    TenantAdminInput Admin,
    TenantStatus Status,
    bool AdminMustChangePassword,
    string Source,
    string? BusinessType = null);

/// <summary>
/// Creates a tenant in one transaction (docs/design/03 §1.5): tenant row, default branch and warehouse, the six tenant
/// system roles with their default permissions, <c>tenant_features</c> copied from the plan (with history), the Tenant
/// Admin user, then every <see cref="ITenantProvisioningStep"/>. Any failure rolls everything back.
/// Must run in system scope.
/// </summary>
internal sealed class TenantProvisioner(
    InventoryDbContext db,
    TenantContext context,
    UserManager<AppUser> users,
    IEnumerable<ITenantProvisioningStep> steps,
    IAuditTrail audit,
    IClock clock)
{
    public async Task<Result<Tenant>> ProvisionAsync(ProvisionTenant input, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(input);
        if (!context.IsSystemScope)
        {
            throw new InvalidOperationException("Tenant provisioning runs in system scope.");
        }

        var code = TenantCode.Normalize(input.TenantCode);
        if (code is null)
        {
            return Error.Validation("The business code must be 3–30 letters, digits or single hyphens, starting with a letter.",
                new Dictionary<string, object?> { ["field"] = "tenantCode" });
        }

        if (string.IsNullOrWhiteSpace(input.DisplayName) || string.IsNullOrWhiteSpace(input.LegalName))
        {
            return Error.Validation("The business name is required.");
        }

        if (input.BusinessType is not null && BusinessTypes.Normalize(input.BusinessType) is null)
        {
            return Error.Validation("The business type must be general, grocery, food or electrical.",
                new Dictionary<string, object?> { ["field"] = "businessType" });
        }

        var admin = input.Admin;
        if (admin is null || string.IsNullOrWhiteSpace(admin.FullName) || string.IsNullOrWhiteSpace(admin.UserName))
        {
            return Error.Validation("The owner's name and user name are required.");
        }

        if (await db.TenantSet.AnyAsync(t => t.Code == code, cancellationToken).ConfigureAwait(false))
        {
            return Error.Conflict(ErrorCodes.DuplicateTenantCode, $"The business code {code} is already taken.");
        }

        var normalizedUserName = users.NormalizeName(admin.UserName.Trim());
        if (await db.Users.AnyAsync(u => u.NormalizedUserName == normalizedUserName, cancellationToken).ConfigureAwait(false))
        {
            return Error.Conflict(ErrorCodes.DuplicateUserName, "That user name is already taken.");
        }

        var planCode = input.PlanCode?.Trim().ToUpperInvariant();
        var plan = planCode is null
            ? await db.FeaturePlanSet.FirstOrDefaultAsync(p => p.IsDefault && p.IsActive, cancellationToken).ConfigureAwait(false)
            : await db.FeaturePlanSet.FirstOrDefaultAsync(p => p.Code == planCode && p.IsActive, cancellationToken).ConfigureAwait(false);
        if (plan is null)
        {
            return planCode is null ? Error.Rule("no_default_plan", "No default plan is configured.") : Error.NotFound("Plan");
        }

        try
        {
            return await db.InTransactionAsync(ct => CreateAsync(code, input, plan.Id, ct), cancellationToken).ConfigureAwait(false);
        }
        catch (RollbackException rollback)
        {
            return rollback.Error;
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_tenants_code"))
        {
            return Error.Conflict(ErrorCodes.DuplicateTenantCode, $"The business code {code} is already taken.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_users_normalized_user_name"))
        {
            return Error.Conflict(ErrorCodes.DuplicateUserName, "That user name is already taken.");
        }
    }

    private async Task<Tenant> CreateAsync(string code, ProvisionTenant input, Guid planId, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var tenant = Tenant.Create(code, input.LegalName, input.DisplayName, planId, now, input.Status);
        if (input.BusinessType is not null)
        {
            tenant.SetBusinessType(input.BusinessType);
        }

        db.TenantSet.Add(tenant);
        await db.SaveChangesAsync(ct).ConfigureAwait(false);

        using (context.BeginTenantScope(tenant.Id))
        {
            var branch = Branch.Create(tenant.Id, "MAIN", "Main branch", isDefault: true, now);
            db.BranchSet.Add(branch);
            db.WarehouseSet.Add(Warehouse.Create(branch, "MAIN", "Main warehouse", isDefault: true, now));

            var roles = await CreateRolesAsync(tenant.Id, ct).ConfigureAwait(false);
            await CopyPlanFeaturesAsync(tenant.Id, planId, now, ct).ConfigureAwait(false);
            await db.SaveChangesAsync(ct).ConfigureAwait(false);

            var admin = new AppUser
            {
                Id = Ids.New(now),
                TenantId = tenant.Id,
                UserName = input.Admin.UserName.Trim(),
                Email = Clean(input.Admin.Email),
                PhoneNumber = Clean(input.Admin.Phone),
                FullName = input.Admin.FullName.Trim(),
                IsActive = true,
                MustChangePassword = input.AdminMustChangePassword,
                DefaultBranchId = branch.Id,
                CreatedAt = now,
                CreatedBy = context.UserId,
            };
            var created = await users.CreateAsync(admin, input.Admin.Password ?? string.Empty).ConfigureAwait(false);
            if (!created.Succeeded)
            {
                throw new RollbackException(new Error(
                    ErrorCodes.PasswordRejected,
                    "The owner account could not be created.",
                    ErrorType.Validation,
                    new Dictionary<string, object?> { ["errors"] = created.Errors.Select(e => e.Description).ToArray() }));
            }

            db.UserRoles.Add(new IdentityUserRole<Guid> { UserId = admin.Id, RoleId = roles[SystemRoles.TenantAdmin] });

            foreach (var step in steps.OrderBy(s => s.Order))
            {
                await step.ProvisionAsync(tenant.Id, ct).ConfigureAwait(false);
            }

            audit.Record(AuditActions.TenantCreated, "tenant", tenant.Id,
                newValues: new { tenant.Code, tenant.DisplayName, status = TenantLifecycle.ToDbValue(tenant.Status), input.Source, adminUserName = admin.UserName },
                tenantId: tenant.Id);
            await db.SaveChangesAsync(ct).ConfigureAwait(false);
        }

        return tenant;
    }

    /// <summary>Each tenant gets its own copy of the system roles, so later custom edits stay per tenant.</summary>
    private async Task<Dictionary<string, Guid>> CreateRolesAsync(Guid tenantId, CancellationToken ct)
    {
        var permissionIds = await db.Permissions.Where(p => !p.IsPlatform).ToDictionaryAsync(p => p.Code, p => p.Id, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var ids = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var definition in SystemRoles.TenantRoles)
        {
            var role = new AppRole
            {
                Id = Ids.New(),
                TenantId = tenantId,
                Code = definition.Code,
                Name = definition.Name,
                NormalizedName = definition.Code,
                IsSystem = true,
                ConcurrencyStamp = Guid.NewGuid().ToString(),
            };
            db.Roles.Add(role);
            ids[definition.Code] = role.Id;
            foreach (var permission in definition.Permissions)
            {
                db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permissionIds[permission] });
            }
        }

        return ids;
    }

    private async Task CopyPlanFeaturesAsync(Guid tenantId, Guid planId, DateTimeOffset now, CancellationToken ct)
    {
        var included = await db.PlanFeatureSet.Where(pf => pf.PlanId == planId && pf.IsIncluded).Select(pf => pf.FeatureId)
            .ToListAsync(ct).ConfigureAwait(false);
        var features = await db.FeatureSet.Where(f => f.IsActive).ToListAsync(ct).ConfigureAwait(false);
        foreach (var feature in features)
        {
            var on = feature.IsCore || included.Contains(feature.Id);
            db.TenantFeatureSet.Add(TenantFeature.Create(tenantId, feature.Id, on, context.UserId, now));
            db.TenantFeatureHistorySet.Add(TenantFeatureHistory.Record(tenantId, feature.Id, null, on, FeatureChangeSource.TenantCreated, context.UserId, null, now));
        }
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
