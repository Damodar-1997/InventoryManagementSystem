namespace Inventory.Shared.Results;

/// <summary>Stable error codes returned in problem details (<c>code</c> field). Clients may switch on these.</summary>
public static class ErrorCodes
{
    public const string ValidationFailed = "validation_failed";
    public const string NotFound = "not_found";
    public const string Conflict = "conflict";

    // Request gates (docs/design/03 §3.1), in the order they are checked
    public const string Unauthenticated = "unauthenticated";
    public const string TenantInactive = "tenant_inactive";
    public const string FeatureDisabled = "feature_disabled";
    public const string PermissionDenied = "permission_denied";

    // Authentication
    public const string InvalidCredentials = "invalid_credentials";
    public const string LockedOut = "locked_out";
    public const string UserInactive = "user_inactive";
    public const string TwoFactorRequired = "two_factor_required";
    public const string TwoFactorSetupRequired = "two_factor_setup_required";
    public const string InvalidTwoFactorCode = "invalid_two_factor_code";
    public const string InvalidBackupCode = "invalid_backup_code";
    public const string WrongPassword = "wrong_password";
    public const string PasswordChangeRequired = "password_change_required";
    public const string InvalidRefreshToken = "invalid_refresh_token";
    public const string PasswordRejected = "password_rejected";
    public const string TooManyRequests = "too_many_requests";

    /// <summary>The mobile app needs the Mobile Application feature and the mobile.use permission; Super Admins use the web app.</summary>
    public const string MobileNotAllowed = "mobile_not_allowed";

    // Tenancy
    public const string DuplicateTenantCode = "duplicate_tenant_code";
    public const string DuplicateUserName = "duplicate_user_name";
    public const string InvalidStatusTransition = "invalid_status_transition";

    // Feature management
    public const string UnknownFeature = "unknown_feature";
    public const string CoreFeature = "core_feature";
    public const string MissingDependencies = "missing_dependencies";
    public const string HasDependents = "has_dependents";
    public const string FeatureInUse = "feature_in_use";

    // RBAC
    public const string PlatformScope = "platform_scope";
    public const string ExceedsOwnPermissions = "exceeds_own_permissions";
    public const string LastTenantAdmin = "last_tenant_admin";
    public const string CannotChangeSelf = "cannot_change_self";
    public const string SystemRole = "system_role";
    public const string DuplicateRole = "duplicate_role";
    public const string RoleInUse = "role_in_use";

    // Concurrency: the row changed since the client read it (optimistic concurrency).
    public const string ConcurrentEdit = "concurrent_edit";

    // Catalog
    public const string DuplicateSku = "duplicate_sku";
    public const string DuplicateBarcode = "duplicate_barcode";
    public const string DuplicateCategory = "duplicate_category";
    public const string DuplicateUnit = "duplicate_unit";
    public const string UnitInUse = "unit_in_use";
    public const string CategoryInUse = "category_in_use";
    public const string InvalidFile = "invalid_file";

    // Inventory
    public const string InsufficientStock = "insufficient_stock";
    public const string StockExists = "stock_exists";

    // Billing (Phase 5)
    public const string CreditNotAllowed = "credit_not_allowed";
    public const string CreditLimitExceeded = "credit_limit_exceeded";
    public const string Overpayment = "overpayment";
    public const string CancelPeriodClosed = "cancel_period_closed";
    public const string DuplicateCustomer = "duplicate_customer";

    // Offline sync (Phase 9)
    public const string InvoiceNumberTaken = "invoice_number_taken";
    public const string DeviceRevoked = "device_revoked";
}
