using System.Text.RegularExpressions;

namespace Inventory.Domain.Tax;

/// <summary>
/// GST Identification Number: 2-digit state code + 10-character PAN + entity number + 'Z' + check character.
/// The check character is the standard GSTN mod-36 checksum over the first 14 characters.
/// </summary>
public static partial class Gstin
{
    private const string Alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

    /// <summary>Trims and upper-cases; returns null when the value is not a valid GSTIN.</summary>
    public static string? Normalize(string? input)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return null;
        }

        var value = input.Trim().ToUpperInvariant();
        return IsValid(value) ? value : null;
    }

    public static bool IsValid(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        if (!Format().IsMatch(value))
        {
            return false;
        }

        var state = int.Parse(value.AsSpan(0, 2), System.Globalization.CultureInfo.InvariantCulture);
        if (state is < 1 or > 38 && state is not 97 and not 99)
        {
            return false;
        }

        return value[14] == CheckCharacter(value.AsSpan(0, 14));
    }

    /// <summary>The 2-digit GST state code at the start of a GSTIN (e.g. "27" for Maharashtra).</summary>
    public static string StateCode(string gstin)
    {
        ArgumentNullException.ThrowIfNull(gstin);
        return gstin[..2];
    }

    /// <summary>Computes the GSTN check character for the first 14 characters.</summary>
    public static char CheckCharacter(ReadOnlySpan<char> first14)
    {
        if (first14.Length != 14)
        {
            throw new ArgumentException("A GSTIN checksum is computed over exactly 14 characters.", nameof(first14));
        }

        var sum = 0;
        for (var i = 0; i < 14; i++)
        {
            var value = Alphabet.IndexOf(first14[i], StringComparison.Ordinal);
            if (value < 0)
            {
                throw new ArgumentException($"Invalid GSTIN character '{first14[i]}'.", nameof(first14));
            }

            var product = value * (i % 2 == 0 ? 1 : 2);
            sum += (product / 36) + (product % 36);
        }

        return Alphabet[(36 - (sum % 36)) % 36];
    }

    [GeneratedRegex("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$", RegexOptions.CultureInvariant)]
    private static partial Regex Format();
}
