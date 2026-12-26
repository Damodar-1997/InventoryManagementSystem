using Inventory.Application.Abstractions;

namespace Inventory.Infrastructure.Files;

/// <summary>Where <see cref="LocalFileStorage"/> keeps files (<c>Storage:Root</c>; a relative path is under the API's content root).</summary>
public sealed class FileStorageOptions
{
    public string Root { get; set; } = Path.Combine("App_Data", "files");
}

/// <summary>
/// Keeps uploaded files in a local folder (a Docker volume in production). Keys are server-built relative paths of
/// letters, digits, hyphens and slashes; anything else is refused, so a key can never escape the root folder.
/// </summary>
internal sealed class LocalFileStorage(FileStorageOptions options) : IFileStorage
{
    private readonly string _root = Path.GetFullPath(options.Root);

    public async Task SaveAsync(string key, ReadOnlyMemory<byte> content, CancellationToken cancellationToken)
    {
        var path = PathOf(key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);

        // Write to a temporary file first, so a reader never sees half a file.
        var temporary = path + ".tmp";
        await File.WriteAllBytesAsync(temporary, content.ToArray(), cancellationToken).ConfigureAwait(false);
        File.Move(temporary, path, overwrite: true);
    }

    public Task<Stream?> OpenReadAsync(string key, CancellationToken cancellationToken)
    {
        var path = PathOf(key);
        Stream? stream = File.Exists(path)
            ? new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true)
            : null;
        return Task.FromResult(stream);
    }

    public Task DeleteAsync(string key, CancellationToken cancellationToken)
    {
        var path = PathOf(key);
        if (File.Exists(path))
        {
            File.Delete(path);
        }

        return Task.CompletedTask;
    }

    private string PathOf(string key)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        if (!key.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '/' or '.' or '_') || key.Contains("..", StringComparison.Ordinal) || key.StartsWith('/'))
        {
            throw new ArgumentException("Invalid storage key.", nameof(key));
        }

        var path = Path.GetFullPath(Path.Combine(_root, key));
        if (!path.StartsWith(_root, StringComparison.OrdinalIgnoreCase))
        {
            throw new ArgumentException("Invalid storage key.", nameof(key));
        }

        return path;
    }
}
