using Inventory.Shared.Results;

namespace Inventory.Infrastructure.Files;

/// <summary>Checks shared by every picture upload: the real file type (from its bytes), size and a safe file name.</summary>
internal static class ImageFiles
{
    public const int MaxBytes = 2 * 1024 * 1024;

    /// <summary>JPEG, PNG or WebP by the file's first bytes (the name and the browser's type are not trusted).</summary>
    public static (string ContentType, string Extension)? Kind(byte[] content) =>
        content.Length >= 12 && content[0] == 0xFF && content[1] == 0xD8 && content[2] == 0xFF ? ("image/jpeg", ".jpg")
        : content.Length >= 12 && content.AsSpan(0, 8).SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }) ? ("image/png", ".png")
        : content.Length >= 12 && content.AsSpan(0, 4).SequenceEqual("RIFF"u8) && content.AsSpan(8, 4).SequenceEqual("WEBP"u8) ? ("image/webp", ".webp")
        : null;

    public static Error Invalid(string message) =>
        new(ErrorCodes.InvalidFile, message, ErrorType.Validation, new Dictionary<string, object?> { ["fields"] = new Dictionary<string, string> { ["image"] = message } });

    public static string SafeName(string? name)
    {
        var file = Path.GetFileName(name ?? string.Empty);
        file = new string(file.Where(c => !char.IsControl(c)).ToArray());
        return string.IsNullOrWhiteSpace(file) ? "image" : file.Length > 255 ? file[..255] : file;
    }
}
