using System.Text.RegularExpressions;

namespace Inventory.Domain.Tenancy;

/// <summary>
/// Short business code (platform.tenants.code): 3–30 characters, uppercase letters, digits and hyphens,
/// starting with a letter. Used in generated staff user names (<c>ravi.k@SHOPCODE</c>) and URLs.
/// </summary>
public static partial class TenantCode
{
    public const int MinLength = 3;
    public const int MaxLength = 30;

    /// <summary>Trims and upper-cases. Returns null when the result is not a valid code.</summary>
    public static string? Normalize(string? input)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return null;
        }

        var code = input.Trim().ToUpperInvariant();
        return IsValid(code) ? code : null;
    }

    public static bool IsValid(string code) =>
        code.Length is >= MinLength and <= MaxLength && Pattern().IsMatch(code) && !code.EndsWith('-') && !code.Contains("--", StringComparison.Ordinal);

    [GeneratedRegex("^[A-Z][A-Z0-9-]*$", RegexOptions.CultureInvariant)]
    private static partial Regex Pattern();
}
