using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// Development convenience (<c>Auth:Sessions:EndAllOnStartup</c>, on only in appsettings.Development.json): each API
/// start revokes every open session, so the web app asks everyone to sign in again. Tokens are revoked with a reason,
/// never deleted, so sign-in history stays intact. Off by default; never turn it on in production.
/// </summary>
internal sealed partial class EndSessionsOnStartup(
    InventoryDbContext db,
    SessionOptions options,
    IClock clock,
    ILogger<EndSessionsOnStartup> logger) : IStartupSeeder
{
    public const string Reason = "api_restart";

    public async Task SeedAsync(CancellationToken cancellationToken)
    {
        if (!options.EndAllOnStartup)
        {
            return;
        }

        var now = clock.UtcNow;
        var open = await db.RefreshTokens.Where(t => t.RevokedAt == null).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var token in open)
        {
            token.RevokedAt = now;
            token.RevokedReason = Reason;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        var sessions = open.Select(t => t.SessionId).Distinct().Count();
        LogEnded(logger, sessions);
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Auth:Sessions:EndAllOnStartup is on: signed out {Count} session(s); everyone signs in again")]
    private static partial void LogEnded(ILogger logger, int count);
}
