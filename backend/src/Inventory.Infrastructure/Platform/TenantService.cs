using Inventory.Application.Abstractions;
using Inventory.Application.Tenancy;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace Inventory.Infrastructure.Platform;

/// <inheritdoc cref="ITenantService"/>
internal sealed class TenantService(
    InventoryDbContext db,
    ITenantContext context,
    TenantProvisioner provisioner,
    ITenantAccessCache tenantAccess,
    IAuditTrail audit,
    IConfiguration configuration,
    IBusinessStarter starter) : ITenantService
{
    public async Task<Result<RegistrationResult>> RegisterAsync(RegisterTenantRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var autoApprove = configuration.GetValue<bool>("Tenancy:AutoApproveRegistrations");
        var result = await provisioner.ProvisionAsync(
            new ProvisionTenant(
                request.TenantCode,
                string.IsNullOrWhiteSpace(request.LegalName) ? request.BusinessName : request.LegalName,
                request.BusinessName,
                PlanCode: null,
                request.Admin,
                autoApprove ? TenantStatus.Active : TenantStatus.Pending,
                AdminMustChangePassword: false,
                Source: "self_registration"),
            cancellationToken).ConfigureAwait(false);
        return result.IsSuccess
            ? new RegistrationResult(result.Value.Id, result.Value.Code, TenantLifecycle.ToDbValue(result.Value.Status))
            : result.Error!;
    }

    public async Task<Result<TenantDetail>> CreateAsync(CreateTenantRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var result = await provisioner.ProvisionAsync(
            new ProvisionTenant(request.TenantCode, request.LegalName, request.DisplayName, request.PlanCode, request.Admin,
                TenantStatus.Active, AdminMustChangePassword: true, Source: "super_admin", BusinessType: request.BusinessType),
            cancellationToken).ConfigureAwait(false);
        return result.IsSuccess ? await GetAsync(result.Value.Id, cancellationToken).ConfigureAwait(false) : result.Error!;
    }

    public async Task<PagedResult<TenantSummary>> ListAsync(TenantListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var tenants = db.TenantSet.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = $"%{query.Search.Trim()}%";
            tenants = tenants.Where(t => EF.Functions.ILike(t.Code, term) || EF.Functions.ILike(t.DisplayName, term) || EF.Functions.ILike(t.LegalName, term));
        }

        if (ParseStatus(query.Status) is { } status)
        {
            tenants = tenants.Where(t => t.Status == status);
        }

        var total = await tenants.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await tenants
            .OrderByDescending(t => t.CreatedAt)
            .Skip(page.Skip).Take(page.PageSize)
            .Select(t => new
            {
                Tenant = t,
                PlanCode = db.FeaturePlanSet.Where(p => p.Id == t.PlanId).Select(p => p.Code).FirstOrDefault(),
                UserCount = db.Users.Count(u => u.TenantId == t.Id),
                LastLoginAt = db.Users.Where(u => u.TenantId == t.Id).Max(u => u.LastLoginAt),
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var items = rows.Select(r => new TenantSummary(
                r.Tenant.Id, r.Tenant.Code, r.Tenant.DisplayName, r.Tenant.LegalName, TenantLifecycle.ToDbValue(r.Tenant.Status),
                r.PlanCode, r.UserCount, r.Tenant.CreatedAt, r.LastLoginAt))
            .ToList();
        return new PagedResult<TenantSummary>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<TenantDetail>> GetAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var tenant = await db.TenantSet.AsNoTracking().FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var planCode = await db.FeaturePlanSet.Where(p => p.Id == tenant.PlanId).Select(p => p.Code).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return ToDetail(tenant, planCode);
    }

    public async Task<Result<TenantDetail>> UpdateProfileAsync(Guid tenantId, UpdateBusinessProfileRequest request, CancellationToken cancellationToken)
    {
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var updated = ApplyProfile(tenant, request);
        if (updated.IsFailure)
        {
            return updated.Error!;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return await GetAsync(tenantId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<TenantDetail>> ChangeStatusAsync(Guid tenantId, ChangeTenantStatusRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (ParseStatus(request.Status) is not { } to)
        {
            return Error.Validation("Status must be pending, active, suspended or deactivated.");
        }

        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var from = tenant.Status;
        var changed = tenant.ChangeStatus(to, request.Reason);
        if (changed.IsFailure)
        {
            return changed.Error!;
        }

        audit.Record(AuditActions.TenantStatusChanged, "tenant", tenantId,
            oldValues: new { status = TenantLifecycle.ToDbValue(from) },
            newValues: new { status = TenantLifecycle.ToDbValue(to), reason = request.Reason },
            tenantId: tenantId);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        // Suspension takes effect on the next request, not after the cache TTL.
        tenantAccess.Invalidate(tenantId);
        return await GetAsync(tenantId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<TenantDetail>> ChangeBusinessTypeAsync(Guid tenantId, ChangeBusinessTypeRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var from = tenant.BusinessType;
        var changed = tenant.SetBusinessType(request.BusinessType);
        if (changed.IsFailure)
        {
            return changed.Error!;
        }

        if (from != tenant.BusinessType)
        {
            audit.Record(AuditActions.TenantBusinessTypeChanged, "tenant", tenantId,
                oldValues: new { businessType = from }, newValues: new { businessType = tenant.BusinessType }, tenantId: tenantId);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            // The new type's missing units (and categories, if it has none yet); nothing is removed or renamed.
            await starter.ApplyAsync(tenantId, tenant.BusinessType, cancellationToken).ConfigureAwait(false);
            // Its users see the new words on their next request, not after the cache time.
            tenantAccess.Invalidate(tenantId);
        }

        return await GetAsync(tenantId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<BusinessProfile>> GetOwnProfileAsync(CancellationToken cancellationToken)
    {
        var tenant = await OwnTenantAsync(cancellationToken).ConfigureAwait(false);
        return tenant is null ? Error.NotFound("Tenant") : ToProfile(tenant);
    }

    public async Task<Result<BusinessProfile>> UpdateOwnProfileAsync(UpdateBusinessProfileRequest request, CancellationToken cancellationToken)
    {
        var tenant = await OwnTenantAsync(cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var updated = ApplyProfile(tenant, request);
        if (updated.IsFailure)
        {
            return updated.Error!;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return ToProfile(tenant);
    }

    public async Task<Result<BusinessProfile>> UpdateOwnGstProfileAsync(UpdateGstProfileRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenant = await OwnTenantAsync(cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        GstScheme scheme;
        try
        {
            scheme = ValueMaps.GstSchemeFromDb((request.GstScheme ?? string.Empty).Trim().ToLowerInvariant());
        }
        catch (ArgumentException)
        {
            return Error.Validation("GST scheme must be unregistered, regular or composition.");
        }

        var before = new { scheme = ValueMaps.ToDb(tenant.GstScheme), tenant.Gstin, tenant.StateCode };
        var updated = tenant.UpdateGstProfile(scheme, request.Gstin, request.Pan, request.StateCode);
        if (updated.IsFailure)
        {
            return updated.Error!;
        }

        audit.Record(AuditActions.SettingsUpdated, "tenant", tenant.Id, oldValues: before,
            newValues: new { section = "gst", scheme = ValueMaps.ToDb(tenant.GstScheme), tenant.Gstin, tenant.StateCode });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return ToProfile(tenant);
    }

    private Result ApplyProfile(Tenant tenant, UpdateBusinessProfileRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (string.IsNullOrWhiteSpace(request.LegalName) || string.IsNullOrWhiteSpace(request.DisplayName))
        {
            return Error.Validation("Legal name and display name are required.");
        }

        var month = request.FiscalYearStartMonth ?? tenant.FiscalYearStartMonth;
        if (month is < 1 or > 12)
        {
            return Error.Validation("Fiscal year start month must be 1–12.");
        }

        var before = ToProfile(tenant);
        tenant.UpdateProfile(new TenantProfile(
            request.LegalName, request.DisplayName, request.AddressLine1, request.AddressLine2, request.City,
            request.PostalCode, request.Phone, request.Email,
            string.IsNullOrWhiteSpace(request.TimeZone) ? tenant.TimeZone : request.TimeZone.Trim(),
            month));
        audit.Record(AuditActions.TenantUpdated, "tenant", tenant.Id, oldValues: before, newValues: ToProfile(tenant), tenantId: tenant.Id);
        return Result.Success();
    }

    private Task<Tenant?> OwnTenantAsync(CancellationToken ct) =>
        context.TenantId is { } tenantId
            ? db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, ct)
            : Task.FromResult<Tenant?>(null);

    private static TenantStatus? ParseStatus(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "pending" => TenantStatus.Pending,
        "active" => TenantStatus.Active,
        "suspended" => TenantStatus.Suspended,
        "deactivated" => TenantStatus.Deactivated,
        _ => null,
    };

    private static TenantDetail ToDetail(Tenant t, string? planCode) => new(
        t.Id, t.Code, TenantLifecycle.ToDbValue(t.Status), t.StatusReason, planCode, t.ContextVersion, t.CreatedAt, ToProfile(t), t.BusinessType);

    private static BusinessProfile ToProfile(Tenant t) => new(
        t.LegalName, t.DisplayName, t.AddressLine1, t.AddressLine2, t.City, t.PostalCode, t.Phone, t.Email, t.TimeZone,
        t.CurrencyCode, t.FiscalYearStartMonth, ValueMaps.ToDb(t.GstScheme), t.Gstin, t.Pan, t.StateCode, t.LogoFileId);
}
