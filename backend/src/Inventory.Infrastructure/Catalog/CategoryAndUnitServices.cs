using Inventory.Application.Abstractions;
using Inventory.Application.Catalog;
using Inventory.Domain.Catalog;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>Two-level product categories. Deactivated, never deleted.</summary>
internal sealed class CategoryService(InventoryDbContext db, IAuditTrail audit, IClock clock) : ICategoryService
{
    public async Task<IReadOnlyList<CategoryView>> ListAsync(CancellationToken cancellationToken)
    {
        var counts = await db.Products.AsNoTracking()
            .Where(p => p.CategoryId != null && p.Status != ProductStatus.Archived)
            .GroupBy(p => p.CategoryId!.Value)
            .Select(g => new { CategoryId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.CategoryId, x => x.Count, cancellationToken).ConfigureAwait(false);
        var categories = await db.Categories.AsNoTracking().ToListAsync(cancellationToken).ConfigureAwait(false);
        return categories
            .OrderBy(c => c.ParentId.HasValue)
            .ThenBy(c => c.Name, StringComparer.CurrentCultureIgnoreCase)
            .Select(c => ToView(c, counts.GetValueOrDefault(c.Id)))
            .ToList();
    }

    public async Task<Result<CategoryView>> CreateAsync(SaveCategoryRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (Category.ValidateName(request.Name) is { } nameProblem)
        {
            return FieldErrors.For("name", nameProblem);
        }

        var parent = await FindParentAsync(request.ParentId, cancellationToken).ConfigureAwait(false);
        if (parent.IsFailure)
        {
            return parent.Error!;
        }

        var category = Category.Create(request.Name!, parent.Value, clock.UtcNow);
        if (category.ValidateParent(parent.Value, hasChildren: false) is { } parentProblem)
        {
            return FieldErrors.For("parentId", parentProblem);
        }

        db.Categories.Add(category);
        audit.Record(AuditActions.CategoryCreated, "category", category.Id, newValues: new { category.Name, category.ParentId });
        return await SaveAsync(category, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<CategoryView>> UpdateAsync(Guid id, SaveCategoryRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var category = await db.Categories.FirstOrDefaultAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false);
        if (category is null)
        {
            return Error.NotFound("Category");
        }

        if (Category.ValidateName(request.Name) is { } nameProblem)
        {
            return FieldErrors.For("name", nameProblem);
        }

        var parent = await FindParentAsync(request.ParentId, cancellationToken).ConfigureAwait(false);
        if (parent.IsFailure)
        {
            return parent.Error!;
        }

        if (request.ParentId != category.ParentId)
        {
            var hasChildren = await db.Categories.AnyAsync(c => c.ParentId == id, cancellationToken).ConfigureAwait(false);
            if (category.ValidateParent(parent.Value, hasChildren) is { } parentProblem)
            {
                return FieldErrors.For("parentId", parentProblem);
            }
        }

        var before = new { category.Name, category.ParentId };
        category.Rename(request.Name!);
        category.MoveUnder(parent.Value);
        audit.Record(AuditActions.CategoryUpdated, "category", id, before, new { category.Name, category.ParentId });
        return await SaveAsync(category, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<CategoryView>> SetActiveAsync(Guid id, bool active, CancellationToken cancellationToken)
    {
        var category = await db.Categories.FirstOrDefaultAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false);
        if (category is null)
        {
            return Error.NotFound("Category");
        }

        if (active && category.ParentId is { } parentId
            && !await db.Categories.AnyAsync(c => c.Id == parentId && c.IsActive, cancellationToken).ConfigureAwait(false))
        {
            return Error.Rule(ErrorCodes.CategoryInUse, "Reactivate the parent category first.");
        }

        if (!active && await db.Categories.AnyAsync(c => c.ParentId == id && c.IsActive, cancellationToken).ConfigureAwait(false))
        {
            return Error.Rule(ErrorCodes.CategoryInUse, "Deactivate its subcategories first.");
        }

        if (category.IsActive != active)
        {
            category.SetActive(active);
            audit.Record(AuditActions.CategoryUpdated, "category", id, new { IsActive = !active }, new { IsActive = active });
        }

        return await SaveAsync(category, cancellationToken).ConfigureAwait(false);
    }

    private async Task<Result<Category?>> FindParentAsync(Guid? parentId, CancellationToken cancellationToken)
    {
        if (parentId is null)
        {
            return Result<Category?>.Success(null);
        }

        // Filtered to the current tenant, so another business's category id is simply not found.
        var parent = await db.Categories.FirstOrDefaultAsync(c => c.Id == parentId, cancellationToken).ConfigureAwait(false);
        return parent is null ? FieldErrors.For("parentId", "That parent category does not exist.") : Result<Category?>.Success(parent);
    }

    private async Task<Result<CategoryView>> SaveAsync(Category category, CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_categories_name"))
        {
            return Error.Conflict(ErrorCodes.DuplicateCategory, "There is already a category with that name here.");
        }

        var count = await db.Products.CountAsync(p => p.CategoryId == category.Id && p.Status != ProductStatus.Archived, cancellationToken).ConfigureAwait(false);
        return ToView(category, count);
    }

    private static CategoryView ToView(Category c, int productCount) => new(c.Id, c.ParentId, c.Name, c.IsActive, productCount);
}

/// <summary>Units of measure. System units keep their code; units in use cannot be deactivated.</summary>
internal sealed class UnitService(InventoryDbContext db, IAuditTrail audit, IClock clock) : IUnitService
{
    public async Task<IReadOnlyList<UnitView>> ListAsync(CancellationToken cancellationToken)
    {
        var units = await db.Units.AsNoTracking().OrderBy(u => u.Code).ToListAsync(cancellationToken).ConfigureAwait(false);
        return units.Select(ToView).ToList();
    }

    public async Task<Result<UnitView>> CreateAsync(CreateUnitRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var code = UnitOfMeasure.NormalizeCode(request.Code);
        var errors = Validate(request.Name, request.DecimalPlaces, request.UqcCode, out var uqc)
            .AddIf(code is null, "code", "A unit code is 1–10 letters or digits, e.g. CTN.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var unit = UnitOfMeasure.Create(code!, request.Name!, request.DecimalPlaces ?? 0, uqc, isSystem: false, clock.UtcNow);
        db.Units.Add(unit);
        audit.Record(AuditActions.UnitCreated, "unit", unit.Id, newValues: new { unit.Code, unit.Name, unit.DecimalPlaces, unit.UqcCode });
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_units_code"))
        {
            return Error.Conflict(ErrorCodes.DuplicateUnit, $"The unit {code} already exists.");
        }

        return ToView(unit);
    }

    public async Task<Result<UnitView>> UpdateAsync(Guid id, UpdateUnitRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var unit = await db.Units.FirstOrDefaultAsync(u => u.Id == id, cancellationToken).ConfigureAwait(false);
        if (unit is null)
        {
            return Error.NotFound("Unit");
        }

        var errors = Validate(request.Name, request.DecimalPlaces, request.UqcCode, out var uqc);
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        // Fewer decimals would make existing quantities unrepresentable once stock exists (Phase 3 tightens this).
        var decimals = request.DecimalPlaces ?? unit.DecimalPlaces;
        if (decimals < unit.DecimalPlaces && await IsUsedAsync(id, cancellationToken).ConfigureAwait(false))
        {
            return Error.Rule(ErrorCodes.UnitInUse, "Products use this unit, so its decimal places can only go up.");
        }

        var before = new { unit.Name, unit.DecimalPlaces, unit.UqcCode };
        unit.Update(request.Name!, decimals, uqc);
        audit.Record(AuditActions.UnitUpdated, "unit", id, before, new { unit.Name, unit.DecimalPlaces, unit.UqcCode });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return ToView(unit);
    }

    public async Task<Result<UnitView>> SetActiveAsync(Guid id, bool active, CancellationToken cancellationToken)
    {
        var unit = await db.Units.FirstOrDefaultAsync(u => u.Id == id, cancellationToken).ConfigureAwait(false);
        if (unit is null)
        {
            return Error.NotFound("Unit");
        }

        if (!active && await IsUsedAsync(id, cancellationToken).ConfigureAwait(false))
        {
            return Error.Rule(ErrorCodes.UnitInUse, "Products that are not archived use this unit, so it stays active.");
        }

        if (unit.IsActive != active)
        {
            unit.SetActive(active);
            audit.Record(AuditActions.UnitUpdated, "unit", id, new { IsActive = !active }, new { IsActive = active });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }

        return ToView(unit);
    }

    private Task<bool> IsUsedAsync(Guid unitId, CancellationToken cancellationToken) =>
        db.Products.AnyAsync(p => p.Status != ProductStatus.Archived && (p.BaseUnitId == unitId || p.Units.Any(u => u.UnitId == unitId)), cancellationToken);

    private static FieldErrors Validate(string? name, short? decimalPlaces, string? uqcCode, out string? uqc)
    {
        uqc = UnitOfMeasure.NormalizeUqc(uqcCode);
        return new FieldErrors()
            .AddIf(string.IsNullOrWhiteSpace(name), "name", "Enter the unit name.")
            .AddIf(name?.Trim().Length > UnitOfMeasure.NameMaxLength, "name", $"A unit name is at most {UnitOfMeasure.NameMaxLength} characters.")
            .AddIf(decimalPlaces is < 0 or > UnitOfMeasure.MaxDecimalPlaces, "decimalPlaces", "Decimal places are 0 to 3.")
            .AddIf(!UnitOfMeasure.IsValidUqc(uqc), "uqcCode", "A GST unit code (UQC) is 3 letters, e.g. NOS or KGS.");
    }

    private static UnitView ToView(UnitOfMeasure u) => new(u.Id, u.Code, u.Name, u.DecimalPlaces, u.UqcCode, u.IsSystem, u.IsActive);
}
