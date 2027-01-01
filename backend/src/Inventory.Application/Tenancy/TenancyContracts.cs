using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Tenancy;

/// <summary>The first user of a new tenant (its Tenant Admin / Owner).</summary>
public sealed record TenantAdminInput(string FullName, string UserName, string? Email, string? Phone, string Password);

/// <summary>Public sign-up of a new business (docs/design/09 Q9): starts pending until a Super Admin approves it.</summary>
public sealed record RegisterTenantRequest(string BusinessName, string? LegalName, string TenantCode, TenantAdminInput Admin);

/// <summary>
/// Super Admin creates a tenant: active at once; the admin password is temporary and must be changed. BusinessType:
/// general (default), grocery, food or electrical (ADR 0032).
/// </summary>
public sealed record CreateTenantRequest(string TenantCode, string LegalName, string DisplayName, string? PlanCode, TenantAdminInput Admin, string? BusinessType = null);

/// <summary>Super Admin changes a business's type (ADR 0032): its words on the screens, and missing starting units.</summary>
public sealed record ChangeBusinessTypeRequest(string BusinessType);

public sealed record RegistrationResult(Guid TenantId, string TenantCode, string Status);

public sealed record TenantSummary(
    Guid Id,
    string Code,
    string DisplayName,
    string LegalName,
    string Status,
    string? PlanCode,
    int UserCount,
    DateTimeOffset CreatedAt,
    DateTimeOffset? LastLoginAt);

public sealed record TenantDetail(
    Guid Id,
    string Code,
    string Status,
    string? StatusReason,
    string? PlanCode,
    long ContextVersion,
    DateTimeOffset CreatedAt,
    BusinessProfile Profile,
    string BusinessType = "general");

/// <summary>Business settings shown to the Tenant Admin (Settings → Business) and on the Super Admin Profile tab.</summary>
public sealed record BusinessProfile(
    string LegalName,
    string DisplayName,
    string? AddressLine1,
    string? AddressLine2,
    string? City,
    string? PostalCode,
    string? Phone,
    string? Email,
    string TimeZone,
    string CurrencyCode,
    short FiscalYearStartMonth,
    string GstScheme,
    string? Gstin,
    string? Pan,
    string? StateCode,
    Guid? LogoId = null);

public sealed record UpdateBusinessProfileRequest(
    string LegalName,
    string DisplayName,
    string? AddressLine1,
    string? AddressLine2,
    string? City,
    string? PostalCode,
    string? Phone,
    string? Email,
    string? TimeZone,
    short? FiscalYearStartMonth);

public sealed record UpdateGstProfileRequest(string GstScheme, string? Gstin, string? Pan, string? StateCode);

public sealed record ChangeTenantStatusRequest(string Status, string? Reason);

public sealed record TenantListQuery(string? Search, string? Status, int? Page, int? PageSize);

/// <summary>Tenant registration and Super Admin tenant management.</summary>
public interface ITenantService
{
    Task<Result<RegistrationResult>> RegisterAsync(RegisterTenantRequest request, CancellationToken cancellationToken);

    Task<Result<TenantDetail>> CreateAsync(CreateTenantRequest request, CancellationToken cancellationToken);

    Task<PagedResult<TenantSummary>> ListAsync(TenantListQuery query, CancellationToken cancellationToken);

    Task<Result<TenantDetail>> GetAsync(Guid tenantId, CancellationToken cancellationToken);

    Task<Result<TenantDetail>> UpdateProfileAsync(Guid tenantId, UpdateBusinessProfileRequest request, CancellationToken cancellationToken);

    Task<Result<TenantDetail>> ChangeStatusAsync(Guid tenantId, ChangeTenantStatusRequest request, CancellationToken cancellationToken);

    Task<Result<TenantDetail>> ChangeBusinessTypeAsync(Guid tenantId, ChangeBusinessTypeRequest request, CancellationToken cancellationToken);

    /// <summary>The current tenant's own business settings.</summary>
    Task<Result<BusinessProfile>> GetOwnProfileAsync(CancellationToken cancellationToken);

    Task<Result<BusinessProfile>> UpdateOwnProfileAsync(UpdateBusinessProfileRequest request, CancellationToken cancellationToken);

    Task<Result<BusinessProfile>> UpdateOwnGstProfileAsync(UpdateGstProfileRequest request, CancellationToken cancellationToken);
}

/// <summary>Gives a business the starting units and categories of its type (ADR 0032). Only adds; never removes.</summary>
public interface IBusinessStarter
{
    /// <summary>Runs and saves in the business's own scope. Save other pending changes first.</summary>
    Task ApplyAsync(Guid tenantId, string businessType, CancellationToken cancellationToken);
}

/// <summary>
/// A step run inside the tenant-creation transaction, in tenant scope. Later phases add their seeds here
/// (units, payment methods, document sequences, cash account) without touching tenant creation.
/// </summary>
public interface ITenantProvisioningStep
{
    int Order { get; }

    Task ProvisionAsync(Guid tenantId, CancellationToken cancellationToken);
}
