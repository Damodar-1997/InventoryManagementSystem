using System.Text.RegularExpressions;

namespace Inventory.Application.Billing;

/// <summary>Checks for the business's UPI ID (VPA) and payee name, used for the UPI QR code on the billing screen.</summary>
public static partial class UpiRules
{
    public const int MaxPayeeName = 50;

    /// <summary>name@bank: letters, digits, dots, hyphens and underscores, then @ and the bank's handle.</summary>
    public static bool IsValidId(string value) => IdPattern().IsMatch(value);

    /// <summary>Trimmed, or null when empty. UPI IDs are not case-sensitive, so the ID is kept in lower case.</summary>
    public static string? NormaliseId(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim().ToLowerInvariant();

    public static string? NormaliseName(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static bool IsValidName(string value) => value.Length <= MaxPayeeName && !value.Any(char.IsControl);

    [GeneratedRegex("^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 100)]
    private static partial Regex IdPattern();
}
