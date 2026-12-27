using System.Security.Claims;
using System.Security.Cryptography;
using Inventory.Application.Identity;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Inventory.Infrastructure.Identity;

/// <summary>Section <c>Jwt</c>. The private key never appears in appsettings files: use user-secrets, an env var or a mounted file.</summary>
public sealed class JwtOptions
{
    public const string SectionName = "Jwt";

    public string Issuer { get; set; } = "inventory-api";

    public string Audience { get; set; } = "inventory-clients";

    /// <summary>EC P-256 private key in PEM (PKCS#8 or SEC1). Takes precedence over <see cref="SigningKeyFile"/>.</summary>
    public string? SigningKey { get; set; }

    /// <summary>Path to a PEM file with the EC P-256 private key (e.g. a Docker secret).</summary>
    public string? SigningKeyFile { get; set; }

    /// <summary>Key id (<c>kid</c>) put in token headers, so keys can be rotated.</summary>
    public string KeyId { get; set; } = "ims-1";

    public int AccessTokenMinutes { get; set; } = 15;

    /// <summary>Lifetime of a limited token (password change or 2FA enrolment).</summary>
    public int LimitedTokenMinutes { get; set; } = 10;
}

/// <summary>Claim names in access tokens (docs/design/03 §2.1). Permissions are deliberately not in the token.</summary>
public static class AuthClaims
{
    public const string Subject = JwtRegisteredClaimNames.Sub;
    public const string TenantId = "tid";
    public const string SessionId = "sid";
    public const string Name = "name";
    public const string AuthMethods = "amr";

    /// <summary>"1" on Super Admin tokens.</summary>
    public const string PlatformAdmin = "pa";

    /// <summary>"mobile" on tokens issued to the mobile app, so every request re-checks that the user may still use it.</summary>
    public const string ClientType = "ctp";

    /// <summary>Set on limited tokens: <c>password_change</c> or <c>2fa_setup</c>.</summary>
    public const string Limit = "lim";

    public static string ToClaimValue(TokenLimit limit) => limit switch
    {
        TokenLimit.PasswordChange => "password_change",
        TokenLimit.TwoFactorSetup => "2fa_setup",
        _ => string.Empty,
    };

    public static TokenLimit FromClaimValue(string? value) => value switch
    {
        "password_change" => TokenLimit.PasswordChange,
        "2fa_setup" => TokenLimit.TwoFactorSetup,
        _ => TokenLimit.None,
    };
}

/// <summary>Holds the ES256 signing key. Without a configured key, Development and Testing get an ephemeral one.</summary>
public sealed partial class JwtSigningKey : IDisposable
{
    private readonly ECDsa _ecdsa;

    public JwtSigningKey(JwtOptions options, bool allowEphemeral, ILogger<JwtSigningKey> logger)
    {
        ArgumentNullException.ThrowIfNull(options);
        _ecdsa = ECDsa.Create();
        var pem = options.SigningKey;
        if (string.IsNullOrWhiteSpace(pem) && !string.IsNullOrWhiteSpace(options.SigningKeyFile))
        {
            pem = File.ReadAllText(options.SigningKeyFile);
        }

        if (!string.IsNullOrWhiteSpace(pem))
        {
            _ecdsa.ImportFromPem(pem);
            if (_ecdsa.KeySize != 256)
            {
                throw new InvalidOperationException("Jwt:SigningKey must be an EC P-256 key (ES256).");
            }
        }
        else if (allowEphemeral)
        {
            _ecdsa.GenerateKey(ECCurve.NamedCurves.nistP256);
            LogEphemeralKey(logger);
        }
        else
        {
            throw new InvalidOperationException("Jwt:SigningKey or Jwt:SigningKeyFile must be configured outside Development.");
        }

        Key = new ECDsaSecurityKey(_ecdsa) { KeyId = options.KeyId };
        Credentials = new SigningCredentials(Key, SecurityAlgorithms.EcdsaSha256);
    }

    public ECDsaSecurityKey Key { get; }

    public SigningCredentials Credentials { get; }

    public void Dispose() => _ecdsa.Dispose();

    [LoggerMessage(Level = LogLevel.Warning, Message = "No JWT signing key configured: using an ephemeral key. Tokens stop working when the API restarts.")]
    private static partial void LogEphemeralKey(ILogger logger);
}

/// <summary>Issues access tokens.</summary>
public sealed class AccessTokenFactory(JwtOptions options, JwtSigningKey signingKey)
{
    private readonly JsonWebTokenHandler _handler = new();

    public (string Token, DateTimeOffset ExpiresAt) Create(AppUser user, Guid sessionId, string authMethods, TokenLimit limit, DateTimeOffset now, ClientType clientType = ClientType.Web)
    {
        ArgumentNullException.ThrowIfNull(user);
        var expires = now.AddMinutes(limit == TokenLimit.None ? options.AccessTokenMinutes : options.LimitedTokenMinutes);
        var claims = new Dictionary<string, object>
        {
            [AuthClaims.Subject] = user.Id.ToString(),
            [AuthClaims.SessionId] = sessionId.ToString(),
            [AuthClaims.Name] = user.FullName,
            [AuthClaims.AuthMethods] = authMethods,
            [JwtRegisteredClaimNames.Jti] = Guid.NewGuid().ToString(),
        };

        if (user.TenantId is { } tenantId)
        {
            claims[AuthClaims.TenantId] = tenantId.ToString();
        }
        else
        {
            claims[AuthClaims.PlatformAdmin] = "1";
        }

        if (clientType == ClientType.Mobile)
        {
            claims[AuthClaims.ClientType] = "mobile";
        }

        if (limit != TokenLimit.None)
        {
            claims[AuthClaims.Limit] = AuthClaims.ToClaimValue(limit);
        }

        var token = _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = options.Issuer,
            Audience = options.Audience,
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime,
            Expires = expires.UtcDateTime,
            Claims = claims,
            SigningCredentials = signingKey.Credentials,
        });
        return (token, expires);
    }

    /// <summary>Validation rules shared by the API's JwtBearer handler.</summary>
    public static TokenValidationParameters ValidationParameters(JwtOptions options, JwtSigningKey signingKey)
    {
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(signingKey);
        return new TokenValidationParameters
        {
            ValidIssuer = options.Issuer,
            ValidAudience = options.Audience,
            IssuerSigningKey = signingKey.Key,
            ValidAlgorithms = [SecurityAlgorithms.EcdsaSha256],
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            RequireSignedTokens = true,
            RequireExpirationTime = true,
            ClockSkew = TimeSpan.FromSeconds(30),
            NameClaimType = AuthClaims.Name,
        };
    }
}

/// <summary>Opaque refresh tokens: 256 random bits, stored only as a SHA-256 hash.</summary>
public static class RefreshTokenValue
{
    public static string New() => Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));

    public static byte[] Hash(string token)
    {
        ArgumentNullException.ThrowIfNull(token);
        return SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token));
    }
}

/// <summary>Reads the identity claims of a validated principal.</summary>
public static class ClaimsPrincipalExtensions
{
    public static Guid? GetGuid(this ClaimsPrincipal principal, string claimType)
    {
        ArgumentNullException.ThrowIfNull(principal);
        return Guid.TryParse(principal.FindFirstValue(claimType), out var value) ? value : null;
    }
}
