using Inventory.Application.Tenancy;
using Inventory.Shared.Results;

namespace Inventory.Application.Platform;

public sealed record PlatformTenantCounts(int Total, int Pending, int Active, int Suspended, int Deactivated, int NewLast30Days);

public sealed record PlatformUserCounts(int Total, int Active, int SignedInToday, int SignedInLast7Days);

/// <summary>How many businesses are on a plan; <see cref="PlanCode"/> is null for businesses with no plan.</summary>
public sealed record PlanTenantCount(string? PlanCode, string? PlanName, int Tenants);

/// <summary>The Super Admin home page: businesses and users across the platform. Counts only, no business data.</summary>
public sealed record PlatformDashboard(
    PlatformTenantCounts Businesses,
    PlatformUserCounts Users,
    IReadOnlyList<PlanTenantCount> Plans,
    IReadOnlyList<TenantSummary> Waiting,
    IReadOnlyList<TenantSummary> Newest);

/// <summary>
/// The Usage tab of one business. Metadata only (docs/design/09 Q8): counts, storage and last activity, never invoices,
/// customers or prices.
/// </summary>
public sealed record TenantUsage(
    Guid TenantId,
    int Users,
    int ActiveUsers,
    int Branches,
    int Warehouses,
    int Products,
    int ActiveProducts,
    int Customers,
    int Invoices,
    int InvoicesLast30Days,
    int Devices,
    int StoredFiles,
    long StorageBytes,
    int FeaturesOn,
    DateTimeOffset? LastSignInAt,
    DateTimeOffset? LastActivityAt);

public sealed record DatabaseStatus(bool Ok, string? Version, long? SizeBytes, string? Problem);

/// <summary>Messages waiting to leave the server, and those that could not be sent in the last 7 days (all businesses).</summary>
public sealed record MessageQueueStatus(int EmailsWaiting, int EmailsFailedLast7Days, int WhatsAppWaiting, int WhatsAppFailedLast7Days);

/// <summary>The Super Admin System page: is the server healthy.</summary>
public sealed record SystemStatus(
    string AppVersion,
    string Environment,
    DateTimeOffset ServerTime,
    DateTimeOffset StartedAt,
    DatabaseStatus Database,
    MessageQueueStatus Messages,
    int StoredFiles,
    long StorageBytes,
    bool PlatformEmailConfigured);

/// <summary>Super Admin overview pages. Runs in system scope; reads counts only.</summary>
public interface IPlatformOverviewService
{
    Task<PlatformDashboard> GetDashboardAsync(CancellationToken cancellationToken);

    Task<Result<TenantUsage>> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken);

    Task<SystemStatus> GetSystemStatusAsync(string appVersion, string environment, CancellationToken cancellationToken);
}
