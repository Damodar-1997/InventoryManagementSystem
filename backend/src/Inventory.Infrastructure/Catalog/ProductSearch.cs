using Inventory.Domain.Catalog;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>
/// Product search shared by the product list and the stock screens: an exact barcode match, or the term anywhere in
/// the name or SKU (ILIKE with <c>%</c>, <c>_</c> and <c>\</c> matched literally, served by the trigram indexes).
/// </summary>
internal static class ProductSearch
{
    public static async Task<IQueryable<Product>> ApplyAsync(InventoryDbContext db, IQueryable<Product> products, string? q, CancellationToken cancellationToken)
    {
        var term = q?.Trim();
        if (string.IsNullOrEmpty(term))
        {
            return products;
        }

        var barcodeProduct = await db.ProductBarcodes.Where(b => b.Code == term).Select(b => (Guid?)b.ProductId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        var pattern = ContainsPattern(term);
        return products.Where(p => p.Id == barcodeProduct || EF.Functions.ILike(p.Name, pattern, "\\") || EF.Functions.ILike(p.Sku, pattern, "\\"));
    }

    public static string ContainsPattern(string term) => "%" + EscapeLike(term) + "%";

    public static string EscapeLike(string term) =>
        term.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal);
}
