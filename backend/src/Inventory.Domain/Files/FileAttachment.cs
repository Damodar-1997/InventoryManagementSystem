using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Files;

/// <summary>What an uploaded file belongs to (sys.file_attachments.owner_type).</summary>
public static class FileOwnerTypes
{
    public const string ProductImage = "product_image";

    public const string TenantLogo = "tenant_logo";

    public const string UserPhoto = "user_photo";
}

/// <summary>
/// An uploaded file (sys.file_attachments). The bytes live in file storage under <see cref="StorageKey"/>, a path
/// the server builds; the user's file name is kept only for display. Replaced files are marked deleted.
/// </summary>
public sealed class FileAttachment : ITenantOwned
{
    private FileAttachment()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string OwnerType { get; private set; } = null!;

    public Guid? OwnerId { get; private set; }

    public string StorageKey { get; private set; } = null!;

    public string OriginalName { get; private set; } = null!;

    public string ContentType { get; private set; } = null!;

    public long SizeBytes { get; private set; }

    public byte[] Sha256 { get; private set; } = null!;

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public bool IsDeleted { get; private set; }

    public static FileAttachment Create(
        Guid id, string ownerType, Guid? ownerId, string storageKey, string originalName, string contentType,
        long sizeBytes, byte[] sha256, Guid? createdBy, DateTimeOffset now) => new()
    {
        Id = id,
        OwnerType = ownerType,
        OwnerId = ownerId,
        StorageKey = storageKey,
        OriginalName = originalName,
        ContentType = contentType,
        SizeBytes = sizeBytes,
        Sha256 = sha256,
        CreatedBy = createdBy,
        CreatedAt = now,
    };

    /// <summary>A new id for a file about to be stored (the storage key contains it).</summary>
    public static Guid NewId(DateTimeOffset now) => Ids.New(now);

    public void MarkDeleted() => IsDeleted = true;
}
