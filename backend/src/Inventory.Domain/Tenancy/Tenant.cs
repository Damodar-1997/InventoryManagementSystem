using Inventory.Domain.Common;
using Inventory.Shared;
using Inventory.Shared.Results;

namespace Inventory.Domain.Tenancy;

/// <summary>GST registration type of the business (platform.tenants.gst_scheme).</summary>
public enum GstScheme
{
    Unregistered,
    Regular,
    Composition,
}

/// <summary>
/// A business using the platform (platform.tenants). Not itself tenant-owned: only platform code and the tenant's
/// own users (scoped by id from the token) reach it.
/// </summary>
public sealed class Tenant : IAuditable
{
    private Tenant()
    {
    }

    public Guid Id { get; private set; }

    public string Code { get; private set; } = null!;

    public string LegalName { get; private set; } = null!;

    public string DisplayName { get; private set; } = null!;

    public TenantStatus Status { get; private set; }

    public string? StatusReason { get; private set; }

    public Guid? PlanId { get; private set; }

    public GstScheme GstScheme { get; private set; }

    public string? Gstin { get; private set; }

    public string? Pan { get; private set; }

    public string? StateCode { get; private set; }

    public string? AddressLine1 { get; private set; }

    public string? AddressLine2 { get; private set; }

    public string? City { get; private set; }

    public string? PostalCode { get; private set; }

    public string? Phone { get; private set; }

    public string? Email { get; private set; }

    public string TimeZone { get; private set; } = "Asia/Kolkata";

    public string CurrencyCode { get; private set; } = "INR";

    public short FiscalYearStartMonth { get; private set; } = 4;

    /// <summary>general, grocery, food or electrical (<see cref="BusinessTypes"/>, ADR 0032). Set by the Super Admin only.</summary>
    public string BusinessType { get; private set; } = BusinessTypes.General;

    /// <summary>
    /// Bumped whenever something in the users' <c>/me/context</c> changes for the whole tenant (feature switches, status).
    /// Clients compare it with the <c>X-Context-Version</c> response header and refetch their context.
    /// </summary>
    public long ContextVersion { get; private set; } = 1;

    /// <summary>The business's own logo (a file of this tenant), shown in its app and on its bills; null for none.</summary>
    public Guid? LogoFileId { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    /// <summary>Creates a tenant. <paramref name="code"/> must already be normalized. Self-registered tenants start <see cref="TenantStatus.Pending"/>.</summary>
    public static Tenant Create(string code, string legalName, string displayName, Guid? planId, DateTimeOffset now, TenantStatus status = TenantStatus.Active)
    {
        if (!TenantCode.IsValid(code))
        {
            throw new ArgumentException("Tenant code is not normalized or invalid.", nameof(code));
        }

        return new Tenant
        {
            Id = Ids.New(now),
            Code = code,
            LegalName = legalName.Trim(),
            DisplayName = displayName.Trim(),
            Status = status is TenantStatus.Active or TenantStatus.Pending
                ? status
                : throw new ArgumentOutOfRangeException(nameof(status), "A new tenant is active or pending."),
            PlanId = planId,
            GstScheme = GstScheme.Unregistered,
            CreatedAt = now,
        };
    }

    public Result ChangeStatus(TenantStatus to, string? reason)
    {
        if (!TenantLifecycle.CanTransition(Status, to))
        {
            return Error.Rule(ErrorCodes.InvalidStatusTransition, $"A tenant cannot go from {Status} to {to}.");
        }

        Status = to;
        StatusReason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        BumpContextVersion();
        return Result.Success();
    }

    public void UpdateProfile(TenantProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        LegalName = profile.LegalName.Trim();
        DisplayName = profile.DisplayName.Trim();
        AddressLine1 = Clean(profile.AddressLine1);
        AddressLine2 = Clean(profile.AddressLine2);
        City = Clean(profile.City);
        PostalCode = Clean(profile.PostalCode);
        Phone = Clean(profile.Phone);
        Email = Clean(profile.Email);
        TimeZone = profile.TimeZone;
        FiscalYearStartMonth = profile.FiscalYearStartMonth;
    }

    /// <summary>Sets GST registration. A registered scheme needs a valid GSTIN; the state code is taken from it.</summary>
    public Result UpdateGstProfile(GstScheme scheme, string? gstin, string? pan, string? stateCode)
    {
        if (scheme == GstScheme.Unregistered)
        {
            Gstin = null;
            Pan = Clean(pan)?.ToUpperInvariant();
            StateCode = Clean(stateCode);
            GstScheme = scheme;
            return Result.Success();
        }

        var normalized = Tax.Gstin.Normalize(gstin);
        if (normalized is null)
        {
            return Error.Validation("A valid GSTIN is required for a GST-registered business.");
        }

        GstScheme = scheme;
        Gstin = normalized;
        Pan = normalized.Substring(2, 10);
        StateCode = Tax.Gstin.StateCode(normalized);
        return Result.Success();
    }

    public void AssignPlan(Guid planId) => PlanId = planId;

    /// <summary>Changes the business type (its words on the screens). The clients refetch their context.</summary>
    public Result SetBusinessType(string? type)
    {
        var normalized = BusinessTypes.Normalize(type);
        if (normalized is null)
        {
            return Error.Validation("The business type must be general, grocery, food or electrical.");
        }

        if (normalized != BusinessType)
        {
            BusinessType = normalized;
            BumpContextVersion();
        }

        return Result.Success();
    }

    public void BumpContextVersion() => ContextVersion++;

    public void SetLogo(Guid? fileId) => LogoFileId = fileId;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

/// <summary>Editable business profile fields.</summary>
public sealed record TenantProfile(
    string LegalName,
    string DisplayName,
    string? AddressLine1,
    string? AddressLine2,
    string? City,
    string? PostalCode,
    string? Phone,
    string? Email,
    string TimeZone,
    short FiscalYearStartMonth);
