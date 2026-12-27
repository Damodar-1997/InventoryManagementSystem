using System.Security.Cryptography;
using System.Text;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// One-time backup codes for two-factor sign-in, for when the authenticator phone is lost. Only a keyed hash of each
/// code is kept (in identity.user_tokens), never the code: a copy of the database cannot be used to sign in.
/// </summary>
internal static class BackupCodes
{
    /// <summary>The user_tokens row (login provider, name) that keeps this app's own two-factor values.</summary>
    public const string Provider = "Inventory";

    public const string CodesName = "BackupCodes";

    public const string PendingKeyName = "PendingAuthenticatorKey";

    public const int Count = 10;

    /// <summary>No 0/O, 1/I/L: a code is read off paper and typed in.</summary>
    private const string Alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

    /// <summary>New codes, shown once as XXXXX-XXXXX (about 49 bits each).</summary>
    public static IReadOnlyList<string> Create()
    {
        var codes = new List<string>(Count);
        while (codes.Count < Count)
        {
            var raw = RandomNumberGenerator.GetString(Alphabet, 10);
            var code = $"{raw[..5]}-{raw[5..]}";
            if (!codes.Contains(code, StringComparer.Ordinal))
            {
                codes.Add(code);
            }
        }

        return codes;
    }

    /// <summary>The stored form: the codes' hashes joined by ';'.</summary>
    public static string Store(Guid userId, IEnumerable<string> codes) => string.Join(';', codes.Select(c => Hash(userId, c)));

    public static int CountStored(string? stored) => string.IsNullOrEmpty(stored) ? 0 : stored.Split(';', StringSplitOptions.RemoveEmptyEntries).Length;

    /// <summary>
    /// If <paramref name="typed"/> is one of the stored codes, the stored value without it (the code is used up);
    /// otherwise null. Case, spaces and the dash do not matter.
    /// </summary>
    public static string? Redeem(Guid userId, string? stored, string typed)
    {
        if (string.IsNullOrEmpty(stored))
        {
            return null;
        }

        var hash = Encoding.ASCII.GetBytes(Hash(userId, typed));
        var hashes = stored.Split(';', StringSplitOptions.RemoveEmptyEntries).ToList();
        var index = -1;
        for (var i = 0; i < hashes.Count; i++)
        {
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(hashes[i]), hash))
            {
                index = i;
            }
        }

        if (index < 0)
        {
            return null;
        }

        hashes.RemoveAt(index);
        return string.Join(';', hashes);
    }

    /// <summary>Keyed by the user id, so the same code of two users hashes differently and one table of guesses fits nobody else.</summary>
    private static string Hash(Guid userId, string code)
    {
        var normalized = new string(code.Where(char.IsAsciiLetterOrDigit).Select(char.ToUpperInvariant).ToArray());
        return Convert.ToHexString(HMACSHA256.HashData(userId.ToByteArray(), Encoding.ASCII.GetBytes(normalized)));
    }
}
