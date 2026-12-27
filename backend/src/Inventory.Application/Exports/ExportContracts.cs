using Inventory.Application.Catalog;
using Inventory.Application.Reports;
using Inventory.Application.Stock;
using Inventory.Shared.Results;

namespace Inventory.Application.Exports;

/// <summary>File formats an export can be written in.</summary>
public static class ExportFormats
{
    public const string Excel = "xlsx";
    public const string Word = "docx";
    public const string Pdf = "pdf";

    public static readonly IReadOnlyList<string> All = [Excel, Word, Pdf];
}

/// <summary>
/// How much of a list to export: <see cref="Page"/> is what the screen shows (its filters and page, at most one page
/// of rows); <see cref="All"/> is every row the user may see, without filters.
/// </summary>
public static class ExportScopes
{
    public const string Page = "page";
    public const string All = "all";
}

/// <summary>A finished export, ready to download.</summary>
public sealed record ExportFile(byte[] Content, string ContentType, string FileName);

public interface IExportService
{
    /// <summary>The whole report (every row, not one page) with the given filters, as Excel, Word or PDF.</summary>
    Task<Result<ExportFile>> ReportAsync(string code, ReportQuery query, string? format, CancellationToken cancellationToken);

    /// <summary>The product list as Excel: the screen's page with its filters, or every product.</summary>
    Task<Result<ExportFile>> ProductsAsync(ProductListQuery query, string? scope, CancellationToken cancellationToken);

    /// <summary>The stock list as Excel: the screen's page with its filters, or every product's stock.</summary>
    Task<Result<ExportFile>> StockAsync(StockListQuery query, string? scope, CancellationToken cancellationToken);

    /// <summary>The dashboard as a PDF: the same cards, trend, stock health and lists the user sees on screen.</summary>
    Task<Result<ExportFile>> DashboardAsync(string? who, CancellationToken cancellationToken);
}
