using System.Globalization;
using System.Linq.Expressions;
using Inventory.Domain.Catalog;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>
/// Product search shared by every product screen (product list, quick search, billing, stock, counts, reports).
/// Each word typed must appear in one of the product's fields: name, SKU, brand, model, description (all in the
/// stored <c>search_text</c> column, served by a trigram index), its category or parent category, an exact barcode,
/// or be its priority order. So "samsung s24" finds Samsung's Galaxy S24. Matching is ILIKE with <c>%</c>, <c>_</c>
/// and <c>\</c> taken literally.
/// </summary>
internal static class ProductSearch
{
    /// <summary>The stored, lower-cased text of the product's own fields (see the products configuration).</summary>
    public const string SearchTextProperty = "SearchText";

    /// <summary>A category word matching more categories than this adds nothing useful; the rest are ignored.</summary>
    private const int MaxCategoryMatches = 200;

    public static async Task<IQueryable<Product>> ApplyAsync(InventoryDbContext db, IQueryable<Product> products, string? q, CancellationToken cancellationToken)
    {
        var term = q?.Trim();
        return string.IsNullOrEmpty(term) ? products : await MatchingAsync(db, products, term, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Products where every word of <paramref name="term"/> is found in one of their fields.</summary>
    public static async Task<IQueryable<Product>> MatchingAsync(InventoryDbContext db, IQueryable<Product> products, string term, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        foreach (var word in Words(term))
        {
            var pattern = ContainsPattern(word);

            // Categories and barcodes are looked up first: short lists the product query can use with its indexes.
            var categoryIds = await db.Categories.AsNoTracking()
                .Where(c => EF.Functions.ILike(c.Name, pattern, "\\")
                    || (c.ParentId != null && db.Categories.Any(parent => parent.Id == c.ParentId && EF.Functions.ILike(parent.Name, pattern, "\\"))))
                .Select(c => (Guid?)c.Id).Take(MaxCategoryMatches)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            var barcodeIds = await db.ProductBarcodes.AsNoTracking().Where(b => b.Code == word).Select(b => b.ProductId)
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            Expression<Func<Product, bool>> match = p => EF.Functions.ILike(EF.Property<string>(p, SearchTextProperty), pattern, "\\");
            if (categoryIds.Count > 0)
            {
                match = Or(match, p => categoryIds.Contains(p.CategoryId));
            }

            if (barcodeIds.Count > 0)
            {
                match = Or(match, p => barcodeIds.Contains(p.Id));
            }

            if (int.TryParse(word, NumberStyles.None, CultureInfo.InvariantCulture, out var number))
            {
                match = Or(match, p => p.PriorityOrder == number);
            }

            products = products.Where(match);
        }

        return products;
    }

    /// <summary>The words of a search, at most eight (more add nothing but cost).</summary>
    public static IReadOnlyList<string> Words(string term) =>
        (term ?? string.Empty).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Distinct(StringComparer.OrdinalIgnoreCase).Take(8).ToList();

    public static string ContainsPattern(string term) => "%" + EscapeLike(term) + "%";

    public static string EscapeLike(string term) =>
        term.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal);

    private static Expression<Func<Product, bool>> Or(Expression<Func<Product, bool>> left, Expression<Func<Product, bool>> right)
    {
        var parameter = left.Parameters[0];
        var body = new Rebind(right.Parameters[0], parameter).Visit(right.Body);
        return Expression.Lambda<Func<Product, bool>>(Expression.OrElse(left.Body, body), parameter);
    }

    private sealed class Rebind(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : base.VisitParameter(node);
    }
}
