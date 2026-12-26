namespace Inventory.Application.Abstractions;

/// <summary>
/// Scoped holder behind <see cref="ITenantContext"/>. The API fills it from the validated token
/// (<see cref="SetUser"/>); background jobs and tenant provisioning switch to system scope (<see cref="EnterSystemScope"/>).
/// Nothing reads tenant identity from request data.
/// </summary>
public sealed class TenantContext : ITenantContext
{
    private Guid? _tenantId;
    private Guid? _scopedTenantId;
    private bool _systemScope;

    public Guid? UserId { get; private set; }

    public Guid? TenantId => _scopedTenantId ?? _tenantId;

    public Guid? SessionId { get; private set; }

    public bool IsAuthenticated => UserId.HasValue;

    public bool IsPlatformAdmin { get; private set; }

    public bool IsSystemScope => _systemScope || IsPlatformAdmin;

    public string? IpAddress { get; private set; }

    public string? UserAgent { get; private set; }

    public string? CorrelationId { get; private set; }

    /// <summary>Request metadata, set before authentication so anonymous calls (login) are audited too.</summary>
    public void SetRequest(string? ipAddress, string? userAgent, string? correlationId)
    {
        IpAddress = ipAddress;
        UserAgent = userAgent;
        CorrelationId = correlationId;
    }

    /// <summary>Identity from a validated access token.</summary>
    public void SetUser(Guid userId, Guid? tenantId, Guid? sessionId, bool isPlatformAdmin)
    {
        if (isPlatformAdmin == tenantId.HasValue)
        {
            throw new ArgumentException("A token has either a tenant or the platform-admin flag, never both or neither.", nameof(tenantId));
        }

        UserId = userId;
        _tenantId = tenantId;
        SessionId = sessionId;
        IsPlatformAdmin = isPlatformAdmin;
    }

    /// <summary>
    /// Marks this unit of work as platform/system work (BYPASSRLS connection). Used by anonymous endpoints that must
    /// write for a tenant that is not known yet (registration, login bookkeeping) and by background jobs.
    /// Must be called before the database context is first used.
    /// </summary>
    public void EnterSystemScope()
    {
        if (_tenantId.HasValue)
        {
            throw new InvalidOperationException("A tenant user's request cannot enter system scope.");
        }

        _systemScope = true;
    }

    public IDisposable BeginTenantScope(Guid tenantId)
    {
        if (!IsSystemScope)
        {
            throw new InvalidOperationException("Only system scope can act on behalf of a tenant.");
        }

        if (_scopedTenantId.HasValue)
        {
            throw new InvalidOperationException("Tenant scopes do not nest.");
        }

        _scopedTenantId = tenantId;
        return new ScopeEnd(this);
    }

    private sealed class ScopeEnd(TenantContext owner) : IDisposable
    {
        private bool _disposed;

        public void Dispose()
        {
            if (!_disposed)
            {
                owner._scopedTenantId = null;
                _disposed = true;
            }
        }
    }
}
