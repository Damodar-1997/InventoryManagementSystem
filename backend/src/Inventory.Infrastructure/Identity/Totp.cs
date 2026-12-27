using System.Buffers.Binary;
using System.Security.Cryptography;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// Checks a 6-digit authenticator code (RFC 6238: HMAC-SHA1, 30-second steps) against a Base32 key. ASP.NET Identity
/// does the same for the key it has stored; this is for a key not stored yet: the new phone's, while it is being moved.
/// </summary>
internal static class Totp
{
    private const int StepSeconds = 30;
    private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    /// <summary>True when <paramref name="code"/> matches the step at <paramref name="now"/> or the one before or after it.</summary>
    public static bool Verify(string base32Key, string code, DateTimeOffset now)
    {
        if (code.Length != 6 || !code.All(char.IsAsciiDigit))
        {
            return false;
        }

        var key = FromBase32(base32Key);
        if (key is null)
        {
            return false;
        }

        var step = now.ToUnixTimeSeconds() / StepSeconds;
        var matched = false;
        for (var offset = -1; offset <= 1; offset++)
        {
            // Compare every candidate in fixed time, so timing does not tell which step was nearly right.
            matched |= CryptographicOperations.FixedTimeEquals(
                System.Text.Encoding.ASCII.GetBytes(Code(key, step + offset)), System.Text.Encoding.ASCII.GetBytes(code));
        }

        return matched;
    }

    /// <summary>The code for one time step (public for the RFC 6238 test vector).</summary>
    internal static string Code(byte[] key, long step, int digits = 6)
    {
        Span<byte> counter = stackalloc byte[8];
        BinaryPrimitives.WriteInt64BigEndian(counter, step);
        Span<byte> hash = stackalloc byte[20];
        // Authenticator apps (Google, Microsoft) only do HMAC-SHA1 codes. Its use here as an HMAC is not weakened by SHA-1 collisions.
#pragma warning disable CA5350
        HMACSHA1.HashData(key, counter, hash);
#pragma warning restore CA5350
        var offset = hash[^1] & 0x0F;
        var value = (BinaryPrimitives.ReadInt32BigEndian(hash[offset..]) & 0x7FFFFFFF) % (int)Math.Pow(10, digits);
        return value.ToString(new string('0', digits), System.Globalization.CultureInfo.InvariantCulture);
    }

    /// <summary>Base32 (RFC 4648) to bytes; spaces, '=' and lower case are allowed. Null when a character is not Base32.</summary>
    internal static byte[]? FromBase32(string text)
    {
        var clean = text.Replace(" ", string.Empty, StringComparison.Ordinal).TrimEnd('=').ToUpperInvariant();
        var bytes = new List<byte>(clean.Length * 5 / 8);
        int buffer = 0, bits = 0;
        foreach (var c in clean)
        {
            var index = Base32Alphabet.IndexOf(c, StringComparison.Ordinal);
            if (index < 0)
            {
                return null;
            }

            buffer = (buffer << 5) | index;
            bits += 5;
            if (bits >= 8)
            {
                bits -= 8;
                bytes.Add((byte)(buffer >> bits));
                buffer &= (1 << bits) - 1;
            }
        }

        return bytes.Count == 0 ? null : bytes.ToArray();
    }
}
