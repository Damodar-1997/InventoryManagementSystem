using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Catalog;

/// <summary>
/// A product category (catalog.categories). Two levels only: a top-level category, or a subcategory of one.
/// Categories are deactivated, never deleted, so old products and reports keep their grouping.
/// </summary>
public sealed class Category : ITenantOwned, IAuditable
{
    public const int NameMaxLength = 100;

    private Category()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    /// <summary>Null for a top-level category.</summary>
    public Guid? ParentId { get; private set; }

    public string Name { get; private set; } = null!;

    public bool IsActive { get; private set; } = true;

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public bool IsTopLevel => ParentId is null;

    /// <summary>Null when <paramref name="name"/> is usable, otherwise the reason.</summary>
    public static string? ValidateName(string? name) =>
        string.IsNullOrWhiteSpace(name) ? "Enter a category name."
        : name.Trim().Length > NameMaxLength ? $"A category name is at most {NameMaxLength} characters."
        : null;

    /// <summary>
    /// Null when this category may sit under <paramref name="parent"/> (null = top level), otherwise the reason.
    /// <paramref name="hasChildren"/> says whether this category already has subcategories.
    /// </summary>
    public string? ValidateParent(Category? parent, bool hasChildren) =>
        parent is null ? null
        : parent.Id == Id ? "A category cannot be its own parent."
        : !parent.IsTopLevel ? "Subcategories can only go under a top-level category."
        : hasChildren ? "This category has subcategories, so it must stay top-level."
        : !parent.IsActive ? "The parent category is inactive."
        : null;

    /// <summary>Creates a category. Call <see cref="ValidateName"/> and check the parent first.</summary>
    public static Category Create(string name, Category? parent, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        Name = name.Trim(),
        ParentId = parent?.Id,
        CreatedAt = now,
    };

    public void Rename(string name) => Name = name.Trim();

    public void MoveUnder(Category? parent) => ParentId = parent?.Id;

    public void SetActive(bool active) => IsActive = active;
}
