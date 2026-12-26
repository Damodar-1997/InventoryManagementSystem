using System.Globalization;
using Inventory.Application.Reports;

namespace Inventory.Infrastructure.Exports;

/// <summary>A column of an export: its heading and one of <see cref="ReportValueTypes"/>.</summary>
internal sealed record ExportColumn(string Label, string Type)
{
    public bool IsNumeric => Type is ReportValueTypes.Money or ReportValueTypes.Quantity or ReportValueTypes.Number or ReportValueTypes.Percent;
}

/// <summary>A headline figure printed above the table.</summary>
internal sealed record ExportFigure(string Label, object? Value, string Type);

/// <summary>
/// What every writer (Excel, Word, PDF) prints: a heading block (business, title, details), headline figures, the
/// table with an optional totals row, and notes. Values are decimals, integers, strings, dates or instants; instants
/// are shown in the business's time zone.
/// </summary>
internal sealed record ExportTable(
    string BusinessName,
    string Title,
    IReadOnlyList<string> Details,
    IReadOnlyList<ExportFigure> Summary,
    IReadOnlyList<ExportColumn> Columns,
    IReadOnlyList<object?[]> Rows,
    object?[]? Totals,
    IReadOnlyList<string> Notes,
    TimeZoneInfo Zone,
    DateTime GeneratedLocal)
{
    /// <summary>The heading lines under the title: the details and when it was made.</summary>
    public IEnumerable<string> Subtitle => [.. Details, $"Exported {ExportText.DateTime(GeneratedLocal)}"];
}

/// <summary>Text forms of values for Word and PDF (Excel keeps numbers and dates as real cells), in Indian style.</summary>
internal static class ExportText
{
    /// <summary>Indian digit grouping: 12,34,567.89.</summary>
    private static readonly NumberFormatInfo Indian = new()
    {
        NumberGroupSizes = [3, 2],
        NumberGroupSeparator = ",",
        NumberDecimalSeparator = ".",
        NegativeSign = "-",
    };

    public static string Format(object? value, string type, TimeZoneInfo zone) => value switch
    {
        null => "",
        string text => text,
        DateOnly date => Date(date),
        DateTimeOffset instant => DateTime(TimeZoneInfo.ConvertTime(instant, zone).DateTime),
        DateTime local => DateTime(local),
        bool flag => flag ? "Yes" : "No",
        _ when ToDecimal(value) is { } number => type switch
        {
            ReportValueTypes.Money => "₹" + number.ToString("#,##0.00", Indian),
            ReportValueTypes.Percent => number.ToString("#,##0.#", Indian) + "%",
            ReportValueTypes.Quantity => number.ToString("#,##0.###", Indian),
            _ => number.ToString("#,##0.###", Indian),
        },
        _ => Convert.ToString(value, CultureInfo.InvariantCulture) ?? "",
    };

    public static string Date(DateOnly date) => date.ToString("dd MMM yyyy", CultureInfo.InvariantCulture);

    public static string DateTime(DateTime local) => local.ToString("dd MMM yyyy, h:mm tt", CultureInfo.InvariantCulture);

    public static decimal? ToDecimal(object? value) => value switch
    {
        decimal d => d,
        int i => i,
        long l => l,
        short s => s,
        double d => (decimal)d,
        float f => (decimal)f,
        _ => null,
    };
}
