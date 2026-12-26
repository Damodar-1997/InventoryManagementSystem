using Inventory.Shared.Results;

namespace Inventory.API.Infrastructure;

/// <summary>
/// Maps application results to HTTP. Every failure is an RFC 9457 problem document with a stable machine-readable
/// <c>code</c> (docs/design/04 §1.4); clients branch on the code, never on the message.
/// </summary>
internal static class ResultHttp
{
    public static IResult ToHttp(this Result result) =>
        result.IsSuccess ? TypedResults.NoContent() : Problem(result.Error!);

    public static IResult ToHttp<T>(this Result<T> result) =>
        result.IsSuccess ? TypedResults.Ok(result.Value) : Problem(result.Error!);

    public static IResult ToHttp<T, TResponse>(this Result<T> result, Func<T, TResponse> map)
    {
        ArgumentNullException.ThrowIfNull(map);
        return result.IsSuccess ? TypedResults.Ok(map(result.Value)) : Problem(result.Error!);
    }

    public static IResult Problem(Error error)
    {
        ArgumentNullException.ThrowIfNull(error);
        var extensions = new Dictionary<string, object?> { ["code"] = error.Code };
        if (error.Details is not null)
        {
            foreach (var (key, value) in error.Details)
            {
                extensions[key] = value;
            }
        }

        return TypedResults.Problem(
            detail: error.Message,
            statusCode: StatusOf(error.Type),
            title: TitleOf(error.Type),
            extensions: extensions);
    }

    public static int StatusOf(ErrorType type) => type switch
    {
        ErrorType.Validation => StatusCodes.Status400BadRequest,
        ErrorType.Unauthorized => StatusCodes.Status401Unauthorized,
        ErrorType.Forbidden => StatusCodes.Status403Forbidden,
        ErrorType.NotFound => StatusCodes.Status404NotFound,
        ErrorType.Conflict => StatusCodes.Status409Conflict,
        ErrorType.BusinessRule => StatusCodes.Status422UnprocessableEntity,
        ErrorType.TooManyRequests => StatusCodes.Status429TooManyRequests,
        _ => StatusCodes.Status500InternalServerError,
    };

    private static string TitleOf(ErrorType type) => type switch
    {
        ErrorType.Validation => "The request is not valid.",
        ErrorType.Unauthorized => "Authentication is required.",
        ErrorType.Forbidden => "You are not allowed to do this.",
        ErrorType.NotFound => "Not found.",
        ErrorType.Conflict => "Conflict.",
        ErrorType.BusinessRule => "The operation is not allowed.",
        ErrorType.TooManyRequests => "Too many requests.",
        _ => "Error.",
    };
}
