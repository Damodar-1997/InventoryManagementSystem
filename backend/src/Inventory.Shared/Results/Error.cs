namespace Inventory.Shared.Results;

/// <summary>How an error maps to HTTP (the API turns it into RFC 9457 problem details).</summary>
public enum ErrorType
{
    /// <summary>400: the request is malformed or fails validation.</summary>
    Validation,

    /// <summary>401: not signed in, or the credentials are wrong.</summary>
    Unauthorized,

    /// <summary>403: signed in but not allowed (tenant inactive, feature disabled, permission denied).</summary>
    Forbidden,

    /// <summary>404: does not exist, or belongs to another tenant (never reveal which).</summary>
    NotFound,

    /// <summary>409: conflicts with current state (duplicate code, concurrent edit).</summary>
    Conflict,

    /// <summary>422: understood, but a business rule refuses it.</summary>
    BusinessRule,

    /// <summary>429: too many attempts.</summary>
    TooManyRequests,
}

/// <summary>
/// A failure with a stable machine-readable <see cref="Code"/> (clients switch on it) and a human message.
/// <see cref="Details"/> carries structured data such as field errors or missing feature codes.
/// </summary>
public sealed record Error(string Code, string Message, ErrorType Type, IReadOnlyDictionary<string, object?>? Details = null)
{
    public static Error Validation(string message, IReadOnlyDictionary<string, object?>? details = null) =>
        new(ErrorCodes.ValidationFailed, message, ErrorType.Validation, details);

    public static Error NotFound(string what) =>
        new(ErrorCodes.NotFound, $"{what} was not found.", ErrorType.NotFound);

    public static Error Conflict(string code, string message) => new(code, message, ErrorType.Conflict);

    public static Error Rule(string code, string message, IReadOnlyDictionary<string, object?>? details = null) =>
        new(code, message, ErrorType.BusinessRule, details);

    public static Error Forbidden(string code, string message, IReadOnlyDictionary<string, object?>? details = null) =>
        new(code, message, ErrorType.Forbidden, details);
}
