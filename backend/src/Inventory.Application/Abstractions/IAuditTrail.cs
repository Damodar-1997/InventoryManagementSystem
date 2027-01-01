namespace Inventory.Application.Abstractions;

/// <summary>
/// Stages audit records in the current unit of work, so they commit (or roll back) with the change they describe.
/// User, tenant, IP, user agent and correlation id come from <see cref="ITenantContext"/>.
/// </summary>
public interface IAuditTrail
{
    /// <param name="action">Dotted verb, e.g. <c>feature.enabled</c>, <c>user.created</c>, <c>login.failed</c>.</param>
    /// <param name="entityType">What was changed, e.g. <c>tenant</c>, <c>user</c>.</param>
    /// <param name="entityId">Id of the changed row.</param>
    /// <param name="oldValues">Snapshot before the change (serialized as JSON). Never pass secrets.</param>
    /// <param name="newValues">Snapshot after the change (serialized as JSON). Never pass secrets.</param>
    /// <param name="tenantId">Tenant the action concerns; defaults to the current tenant. Platform actions on a tenant pass it explicitly.</param>
    /// <param name="userId">Acting user; defaults to the current user (login records the user before a token exists).</param>
    void Record(
        string action,
        string? entityType = null,
        Guid? entityId = null,
        object? oldValues = null,
        object? newValues = null,
        Guid? tenantId = null,
        Guid? userId = null);
}

/// <summary>Audit action names used across modules.</summary>
public static class AuditActions
{
    public const string LoginSucceeded = "login.succeeded";
    public const string LoginFailed = "login.failed";
    public const string Logout = "logout";
    public const string SessionRevoked = "session.revoked";
    public const string RefreshTokenReuse = "refresh_token.reuse_detected";
    public const string PasswordChanged = "password.changed";
    public const string PasswordReset = "password.reset";
    public const string PasswordResetRequested = "password.reset_requested";
    public const string TwoFactorEnabled = "two_factor.enabled";
    public const string TwoFactorDisabled = "two_factor.disabled";
    public const string BackupCodesCreated = "two_factor.backup_codes_created";
    public const string BackupCodeUsed = "two_factor.backup_code_used";
    public const string AuthenticatorMoved = "two_factor.authenticator_moved";
    public const string AccessDenied = "access_denied";

    public const string TenantCreated = "tenant.created";
    public const string TenantUpdated = "tenant.updated";
    public const string TenantStatusChanged = "tenant.status_changed";
    public const string TenantBusinessTypeChanged = "tenant.business_type_changed";
    public const string SettingsUpdated = "settings.updated";

    public const string FeatureEnabled = "feature.enabled";
    public const string FeatureDisabled = "feature.disabled";
    public const string PlanApplied = "plan.applied";
    public const string PlanCreated = "plan.created";
    public const string PlanUpdated = "plan.updated";

    public const string UserCreated = "user.created";
    public const string UserUpdated = "user.updated";
    public const string UserDeactivated = "user.deactivated";
    public const string UserActivated = "user.activated";
    public const string UserRolesChanged = "user.roles_changed";
    public const string RoleCreated = "role.created";
    public const string RoleUpdated = "role.updated";
    public const string RoleDeleted = "role.deleted";
    public const string UserPermissionsChanged = "user.permissions_changed";

    public const string CategoryCreated = "category.created";
    public const string CategoryUpdated = "category.updated";
    public const string UnitCreated = "unit.created";
    public const string UnitUpdated = "unit.updated";
    public const string ProductCreated = "product.created";
    public const string ProductUpdated = "product.updated";
    public const string ProductStatusChanged = "product.status_changed";
    public const string ProductImageChanged = "product.image_changed";

    public const string TenantLogoChanged = "tenant.logo_changed";

    public const string UserPhotoChanged = "user.photo_changed";

    /// <summary>A report, the product list or the stock list was downloaded as a file (what, format, how many rows).</summary>
    public const string DataExported = "data.exported";
    public const string ProductsImported = "products.imported";

    public const string StockAdjusted = "stock.adjusted";
    public const string StockAdjustmentCancelled = "stock.adjustment_cancelled";
    public const string StockCountStarted = "stock.count_started";
    public const string StockCountPosted = "stock.count_posted";
    public const string StockCountDiscarded = "stock.count_discarded";
    public const string BatchUpdated = "batch.updated";

    public const string CustomerCreated = "customer.created";
    public const string CustomerUpdated = "customer.updated";
    public const string InvoiceCreated = "sales.invoice_created";
    public const string InvoiceCancelled = "sales.invoice_cancelled";
    public const string InvoiceReprinted = "sales.invoice_reprinted";
    public const string PaymentReceived = "sales.payment_received";
    public const string CustomerRefunded = "sales.refund_paid";
    public const string SalesSettingsUpdated = "sales.settings_updated";
    public const string NotificationSettingsUpdated = "notifications.settings_updated";
    public const string EmailSettingsUpdated = "email.settings_updated";
    public const string EmailQueued = "email.queued";
    public const string WhatsAppSettingsUpdated = "whatsapp.settings_updated";
    public const string WhatsAppQueued = "whatsapp.queued";

    public const string DeviceRegistered = "device.registered";
    public const string DeviceRevoked = "device.revoked";
    public const string SyncConflictAccepted = "sync.conflict_accepted";
    public const string SyncConflictRejected = "sync.conflict_rejected";
    public const string OfflineSettingsUpdated = "sync.settings_updated";
}
