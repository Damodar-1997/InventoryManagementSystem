using Inventory.Application.Catalog;
using Inventory.Shared.Results;

namespace Inventory.Application.Files;

/// <summary>A picture's file id after a change (null when it was removed). It changes with every new picture.</summary>
public sealed record PictureView(Guid? PictureId);

/// <summary>
/// Business logos and user profile pictures (JPEG, PNG or WebP, up to 2 MB). A logo is stored as a file of its own
/// tenant; a profile picture as a file of the user's tenant. Replaced pictures are marked deleted, never reused.
/// </summary>
public interface IPictureService
{
    /// <summary>The business's logo. A business user can only reach their own business; a Super Admin any.</summary>
    Task<Result<PictureView>> SetTenantLogoAsync(Guid tenantId, UploadedFile file, CancellationToken cancellationToken);

    Task<Result<PictureView>> RemoveTenantLogoAsync(Guid tenantId, CancellationToken cancellationToken);

    Task<Result<FileDownload>> GetTenantLogoAsync(Guid tenantId, CancellationToken cancellationToken);

    /// <summary>A user of the signed-in user's business.</summary>
    Task<Result<PictureView>> SetUserPhotoAsync(Guid userId, UploadedFile file, CancellationToken cancellationToken);

    Task<Result<PictureView>> RemoveUserPhotoAsync(Guid userId, CancellationToken cancellationToken);

    Task<Result<FileDownload>> GetUserPhotoAsync(Guid userId, CancellationToken cancellationToken);
}
