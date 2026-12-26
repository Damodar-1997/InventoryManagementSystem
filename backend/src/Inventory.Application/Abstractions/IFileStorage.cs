namespace Inventory.Application.Abstractions;

/// <summary>
/// Where uploaded file bytes are kept. Keys are built by the server (tenant id, kind, file id), never taken from the
/// client. The default implementation writes to a local folder; an S3-compatible store can replace it later.
/// </summary>
public interface IFileStorage
{
    Task SaveAsync(string key, ReadOnlyMemory<byte> content, CancellationToken cancellationToken);

    /// <summary>Null when no file is stored under <paramref name="key"/>.</summary>
    Task<Stream?> OpenReadAsync(string key, CancellationToken cancellationToken);

    /// <summary>Removes the file; does nothing when it is already gone.</summary>
    Task DeleteAsync(string key, CancellationToken cancellationToken);
}
