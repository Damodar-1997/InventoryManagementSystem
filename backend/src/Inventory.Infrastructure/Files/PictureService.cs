using System.Security.Cryptography;
using Inventory.Application.Abstractions;
using Inventory.Application.Catalog;
using Inventory.Application.Files;
using Inventory.Domain.Files;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Files;

/// <inheritdoc cref="IPictureService"/>
internal sealed class PictureService(
    InventoryDbContext db,
    IFileStorage storage,
    ITenantContext context,
    ITenantAccessCache tenantAccess,
    IAuditTrail audit,
    IClock clock) : IPictureService
{
    // ---- business logo ------------------------------------------------------------------------------------------

    public async Task<Result<PictureView>> SetTenantLogoAsync(Guid tenantId, UploadedFile file, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(file);
        if (!CanReach(tenantId))
        {
            return Error.NotFound("Tenant");
        }

        using var scope = EnterTenant(tenantId);
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var result = await ReplaceAsync(tenantId, FileOwnerTypes.TenantLogo, tenantId, "branding", file, tenant.LogoFileId, id =>
        {
            tenant.SetLogo(id);

            // Other signed-in users of the business pick up the new logo with their next request.
            tenant.BumpContextVersion();
        }, AuditActions.TenantLogoChanged, "tenant", cancellationToken).ConfigureAwait(false);
        tenantAccess.Invalidate(tenantId);
        return result;
    }

    public async Task<Result<PictureView>> RemoveTenantLogoAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (!CanReach(tenantId))
        {
            return Error.NotFound("Tenant");
        }

        using var scope = EnterTenant(tenantId);
        var tenant = await db.TenantSet.FirstOrDefaultAsync(t => t.Id == tenantId, cancellationToken).ConfigureAwait(false);
        if (tenant is null)
        {
            return Error.NotFound("Tenant");
        }

        var result = await RemoveAsync(tenantId, tenantId, tenant.LogoFileId, () =>
        {
            tenant.SetLogo(null);
            tenant.BumpContextVersion();
        }, AuditActions.TenantLogoChanged, "tenant", cancellationToken).ConfigureAwait(false);
        tenantAccess.Invalidate(tenantId);
        return result;
    }

    public async Task<Result<FileDownload>> GetTenantLogoAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (!CanReach(tenantId))
        {
            return Error.NotFound("Logo");
        }

        using var scope = EnterTenant(tenantId);
        var fileId = await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.LogoFileId).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return await DownloadAsync(fileId, "Logo", cancellationToken).ConfigureAwait(false);
    }

    // ---- user profile picture -----------------------------------------------------------------------------------

    public async Task<Result<PictureView>> SetUserPhotoAsync(Guid userId, UploadedFile file, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(file);
        var user = await OwnUserAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        return await ReplaceAsync(user.TenantId!.Value, FileOwnerTypes.UserPhoto, user.Id, "users", file, user.PhotoFileId, id =>
        {
            user.PhotoFileId = id;
            user.UpdatedAt = clock.UtcNow;
            user.UpdatedBy = context.UserId;
        }, AuditActions.UserPhotoChanged, "user", cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<PictureView>> RemoveUserPhotoAsync(Guid userId, CancellationToken cancellationToken)
    {
        var user = await OwnUserAsync(userId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Error.NotFound("User");
        }

        return await RemoveAsync(user.TenantId!.Value, user.Id, user.PhotoFileId, () =>
        {
            user.PhotoFileId = null;
            user.UpdatedAt = clock.UtcNow;
            user.UpdatedBy = context.UserId;
        }, AuditActions.UserPhotoChanged, "user", cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<FileDownload>> GetUserPhotoAsync(Guid userId, CancellationToken cancellationToken)
    {
        if (context.TenantId is not { } tenantId)
        {
            return Error.NotFound("Profile picture");
        }

        var fileId = await db.Users.AsNoTracking().Where(u => u.Id == userId && u.TenantId == tenantId).Select(u => u.PhotoFileId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return await DownloadAsync(fileId, "Profile picture", cancellationToken).ConfigureAwait(false);
    }

    // ---- helpers ------------------------------------------------------------------------------------------------

    /// <summary>A business user reaches only their own business; system scope (Super Admin) reaches any.</summary>
    private bool CanReach(Guid tenantId) => context.TenantId is { } own ? own == tenantId : context.IsSystemScope;

    /// <summary>For a Super Admin, acts as the tenant so its file rows carry its id and pass row-level security.</summary>
    private IDisposable? EnterTenant(Guid tenantId) => context.TenantId is null ? context.BeginTenantScope(tenantId) : null;

    private Task<Identity.AppUser?> OwnUserAsync(Guid userId, CancellationToken cancellationToken) =>
        context.TenantId is { } tenantId
            ? db.Users.FirstOrDefaultAsync(u => u.Id == userId && u.TenantId == tenantId, cancellationToken)
            : Task.FromResult<Identity.AppUser?>(null);

    private async Task<Result<PictureView>> ReplaceAsync(
        Guid tenantId, string ownerType, Guid ownerId, string folder, UploadedFile file, Guid? previousId, Action<Guid?> apply,
        string auditAction, string entityType, CancellationToken cancellationToken)
    {
        var kind = ImageFiles.Kind(file.Content);
        if (kind is null)
        {
            return ImageFiles.Invalid("Upload a JPEG, PNG or WebP image.");
        }

        if (file.Content.Length > ImageFiles.MaxBytes)
        {
            return ImageFiles.Invalid("The image is larger than 2 MB.");
        }

        var now = clock.UtcNow;
        var fileId = FileAttachment.NewId(now);
        var key = $"{tenantId:N}/{folder}/{fileId:N}{kind.Value.Extension}";
        await storage.SaveAsync(key, file.Content, cancellationToken).ConfigureAwait(false);

        var previous = previousId is { } oldId
            ? await db.Files.FirstOrDefaultAsync(f => f.Id == oldId, cancellationToken).ConfigureAwait(false)
            : null;
        db.Files.Add(FileAttachment.Create(fileId, ownerType, ownerId, key, ImageFiles.SafeName(file.FileName), kind.Value.ContentType,
            file.Content.Length, SHA256.HashData(file.Content), context.UserId, now));
        previous?.MarkDeleted();
        apply(fileId);
        audit.Record(auditAction, entityType, ownerId, new { FileId = previousId }, new { FileId = fileId }, tenantId: tenantId);

        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await storage.DeleteAsync(key, CancellationToken.None).ConfigureAwait(false);
            throw;
        }

        if (previous is not null)
        {
            await storage.DeleteAsync(previous.StorageKey, CancellationToken.None).ConfigureAwait(false);
        }

        return new PictureView(fileId);
    }

    private async Task<Result<PictureView>> RemoveAsync(
        Guid tenantId, Guid ownerId, Guid? fileId, Action apply, string auditAction, string entityType, CancellationToken cancellationToken)
    {
        if (fileId is not { } id)
        {
            return new PictureView(null);
        }

        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == id, cancellationToken).ConfigureAwait(false);
        file?.MarkDeleted();
        apply();
        audit.Record(auditAction, entityType, ownerId, new { FileId = id }, new { FileId = (Guid?)null }, tenantId: tenantId);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        if (file is not null)
        {
            await storage.DeleteAsync(file.StorageKey, CancellationToken.None).ConfigureAwait(false);
        }

        return new PictureView(null);
    }

    private async Task<Result<FileDownload>> DownloadAsync(Guid? fileId, string what, CancellationToken cancellationToken)
    {
        if (fileId is not { } id)
        {
            return Error.NotFound(what);
        }

        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == id && !f.IsDeleted, cancellationToken).ConfigureAwait(false);
        var stream = file is null ? null : await storage.OpenReadAsync(file.StorageKey, cancellationToken).ConfigureAwait(false);
        return stream is null ? Error.NotFound(what) : new FileDownload(stream, file!.ContentType, file.OriginalName);
    }
}
