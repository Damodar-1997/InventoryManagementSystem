using System.Globalization;
using System.Text;

namespace Inventory.Application.Catalog;

/// <summary>One CSV record with the line it starts on (quoted fields may span lines).</summary>
public sealed record CsvRecord(int Line, IReadOnlyList<string> Fields);

/// <summary>
/// A small RFC 4180 reader: comma-separated, fields optionally in double quotes, "" for a quote inside quotes, line
/// breaks allowed inside quotes, CRLF or LF, an optional UTF-8 BOM. Blank lines are skipped.
/// </summary>
public static class CsvParser
{
    /// <exception cref="FormatException">A quoted field is not closed.</exception>
    public static IReadOnlyList<CsvRecord> Parse(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var records = new List<CsvRecord>();
        var fields = new List<string>();
        var field = new StringBuilder();
        var line = 1;
        var recordLine = 1;
        var inQuotes = false;
        var fieldStarted = false;
        var start = text.Length > 0 && text[0] == '\uFEFF' ? 1 : 0;

        for (var i = start; i < text.Length; i++)
        {
            var c = text[i];
            if (inQuotes)
            {
                if (c == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"')
                    {
                        field.Append('"');
                        i++;
                    }
                    else
                    {
                        inQuotes = false;
                    }
                }
                else
                {
                    if (c == '\n')
                    {
                        line++;
                    }

                    field.Append(c);
                }

                continue;
            }

            switch (c)
            {
                case '"' when !fieldStarted:
                    inQuotes = true;
                    fieldStarted = true;
                    break;
                case ',':
                    fields.Add(field.ToString());
                    field.Clear();
                    fieldStarted = false;
                    break;
                case '\r':
                    break;
                case '\n':
                    EndRecord();
                    line++;
                    recordLine = line;
                    break;
                default:
                    field.Append(c);
                    fieldStarted = true;
                    break;
            }
        }

        if (inQuotes)
        {
            throw new FormatException($"A quoted value that starts on line {recordLine} is never closed.");
        }

        EndRecord();
        return records;

        void EndRecord()
        {
            fields.Add(field.ToString());
            field.Clear();
            fieldStarted = false;
            if (fields.Count > 1 || fields[0].Length > 0)
            {
                records.Add(new CsvRecord(recordLine, fields.ToArray()));
            }

            fields.Clear();
        }
    }
}

/// <summary>The product import file format, shared by the import service and the downloadable template.</summary>
public static class ProductCsv
{
    public const int MaxRows = 5000;

    /// <summary>Columns in template order. Header matching ignores case, spaces and underscores.</summary>
    public static readonly IReadOnlyList<string> Columns =
    [
        "sku", "name", "brand", "model", "description", "category", "subcategory", "unit", "purchase_price", "selling_price",
        "min_selling_price", "mrp", "price_includes_tax", "gst_rate", "hsn_code", "min_stock_level", "max_stock_level",
        "priority_order", "barcode", "status",
    ];

    /// <summary>Columns a new product must have a value in (the template marks them); updates may leave them out.</summary>
    public static readonly IReadOnlyList<string> Required = ["name", "unit", "selling_price"];

    public static string NormalizeHeader(string header) =>
        new((header ?? string.Empty).Where(char.IsAsciiLetterOrDigit).Select(char.ToLowerInvariant).ToArray());

    /// <summary>
    /// Parses an amount the way people type it: "1,23,456.50", "₹ 99", "18%". Returns false for anything else.
    /// An empty cell is a successful null.
    /// </summary>
    public static bool TryParseDecimal(string? value, out decimal? result)
    {
        result = null;
        var cleaned = (value ?? string.Empty).Replace(",", string.Empty, StringComparison.Ordinal)
            .Replace("₹", string.Empty, StringComparison.Ordinal).Replace("%", string.Empty, StringComparison.Ordinal)
            .Replace("Rs.", string.Empty, StringComparison.OrdinalIgnoreCase).Trim();
        if (cleaned.Length == 0)
        {
            return true;
        }

        if (decimal.TryParse(cleaned, NumberStyles.AllowDecimalPoint | NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var parsed))
        {
            result = parsed;
            return true;
        }

        return false;
    }

    /// <summary>yes/no, true/false, y/n, 1/0 (any case). An empty cell is a successful null.</summary>
    public static bool TryParseBool(string? value, out bool? result)
    {
        switch ((value ?? string.Empty).Trim().ToUpperInvariant())
        {
            case "":
                result = null;
                return true;
            case "YES" or "Y" or "TRUE" or "1":
                result = true;
                return true;
            case "NO" or "N" or "FALSE" or "0":
                result = false;
                return true;
            default:
                result = null;
                return false;
        }
    }
}
