using System.Globalization;

namespace Inventory.Domain.Catalog;

/// <summary>SKU / product code format.</summary>
public static class Sku
{
    public const int MaxLength = 50;

    /// <summary>Trims and upper-cases a SKU; null when it is empty or has characters outside A–Z 0–9 - _ . /.</summary>
    public static string? Normalize(string? value)
    {
        var sku = value?.Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(sku) || sku.Length > MaxLength)
        {
            return null;
        }

        return sku.All(c => c is (>= 'A' and <= 'Z') or (>= '0' and <= '9') or '-' or '_' or '.' or '/') ? sku : null;
    }

    /// <summary>The SKU given to the <paramref name="number"/>th product when none is typed, e.g. P00042.</summary>
    public static string Generated(int number) => "P" + number.ToString("D5", CultureInfo.InvariantCulture);
}

/// <summary>HSN (goods) or SAC (services) code printed on GST invoices: 4, 6 or 8 digits.</summary>
public static class HsnCode
{
    public static bool IsValid(string? value) =>
        value is { Length: 4 or 6 or 8 } && value.All(char.IsAsciiDigit);

    public static string? Normalize(string? value)
    {
        var code = value?.Replace(" ", string.Empty, StringComparison.Ordinal).Trim();
        return string.IsNullOrEmpty(code) ? null : code;
    }
}

/// <summary>
/// GST rates a product may carry. They change by notification (most recently the September 2025 rationalisation to
/// 5 / 18 / 40 %), so the list keeps the older 12 % and 28 % for goods still sold at them.
/// </summary>
public static class GstRates
{
    public static readonly IReadOnlyList<decimal> Allowed = [0m, 0.1m, 0.25m, 1.5m, 3m, 5m, 12m, 18m, 28m, 40m];

    public static bool IsAllowed(decimal rate) => Allowed.Contains(rate);
}

/// <summary>Barcode symbologies the system can store and print.</summary>
public enum BarcodeSymbology
{
    Ean13,
    Ean8,
    UpcA,
    Code128,
    Qr,
}

/// <summary>Barcode validation, symbology detection and in-store barcode generation.</summary>
public static class BarcodeRules
{
    public const int MaxLength = 64;
    private const int Code128MaxLength = 48;

    /// <summary>Guesses the symbology from the digits: a valid EAN-13, UPC-A or EAN-8, otherwise Code 128.</summary>
    public static BarcodeSymbology Detect(string code)
    {
        ArgumentNullException.ThrowIfNull(code);
        if (code.All(char.IsAsciiDigit))
        {
            switch (code.Length)
            {
                case 13 when HasValidCheckDigit(code):
                    return BarcodeSymbology.Ean13;
                case 12 when HasValidCheckDigit(code):
                    return BarcodeSymbology.UpcA;
                case 8 when HasValidCheckDigit(code):
                    return BarcodeSymbology.Ean8;
            }
        }

        return BarcodeSymbology.Code128;
    }

    /// <summary>Null when <paramref name="code"/> is valid for <paramref name="symbology"/>, otherwise the reason.</summary>
    public static string? Validate(string code, BarcodeSymbology symbology)
    {
        ArgumentNullException.ThrowIfNull(code);
        if (code.Length == 0)
        {
            return "Enter a barcode.";
        }

        return symbology switch
        {
            BarcodeSymbology.Ean13 => Gtin(code, 13, "EAN-13"),
            BarcodeSymbology.Ean8 => Gtin(code, 8, "EAN-8"),
            BarcodeSymbology.UpcA => Gtin(code, 12, "UPC-A"),
            BarcodeSymbology.Code128 => code.Length <= Code128MaxLength && code.All(c => c is >= ' ' and <= '~')
                ? null
                : $"A Code 128 barcode is up to {Code128MaxLength} letters, digits and symbols.",
            BarcodeSymbology.Qr => code.Length <= MaxLength && !code.Any(char.IsControl)
                ? null
                : $"A QR code here holds up to {MaxLength} characters.",
            _ => "Unknown barcode type.",
        };
    }

    /// <summary>The GS1 mod-10 check digit for <paramref name="payload"/> (the digits without the check digit).</summary>
    public static int CheckDigit(string payload)
    {
        ArgumentNullException.ThrowIfNull(payload);
        var sum = 0;
        for (var i = 0; i < payload.Length; i++)
        {
            // Weights alternate 3, 1, 3, … counting from the rightmost payload digit.
            var digit = payload[payload.Length - 1 - i] - '0';
            sum += digit * (i % 2 == 0 ? 3 : 1);
        }

        return (10 - (sum % 10)) % 10;
    }

    public static bool HasValidCheckDigit(string code)
    {
        ArgumentNullException.ThrowIfNull(code);
        return code.Length > 1 && code.All(char.IsAsciiDigit) && CheckDigit(code[..^1]) == code[^1] - '0';
    }

    /// <summary>
    /// An EAN-13 for goods without a maker's barcode. GS1 reserves prefixes 20–29 for in-store use, so it never
    /// clashes with a real product code; the caller retries when the shop already uses the number.
    /// </summary>
    public static string GenerateInStoreEan13(Random random)
    {
        ArgumentNullException.ThrowIfNull(random);
        Span<char> digits = stackalloc char[12];
        digits[0] = '2';
        digits[1] = '0';
        for (var i = 2; i < 12; i++)
        {
#pragma warning disable CA5394 // Not security-sensitive: uniqueness is checked against the database.
            digits[i] = (char)('0' + random.Next(10));
#pragma warning restore CA5394
        }

        var payload = new string(digits);
        return payload + CheckDigit(payload).ToString(CultureInfo.InvariantCulture);
    }

    private static string? Gtin(string code, int length, string name) =>
        code.Length != length || !code.All(char.IsAsciiDigit) ? $"{(name[0] == 'E' ? "An" : "A")} {name} barcode is exactly {length} digits."
        : !HasValidCheckDigit(code) ? $"The last digit of this {name} barcode is wrong; check the number."
        : null;
}
