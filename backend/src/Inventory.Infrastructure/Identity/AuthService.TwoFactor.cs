using Inventory.Application.Abstractions;
using Inventory.Application.Identity;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Identity;

/// <summary>Backup codes and moving two-factor to a new phone (ADR 0017).</summary>
internal sealed partial class AuthService
{
    /// <summary>A started move to a new phone must be finished within this time.</summary>
    private static readonly TimeSpan MoveTime = TimeSpan.FromMinutes(15);

    private static readonly Error AlreadyOn = Error.Conflict(ErrorCodes.Conflict, "Two-factor sign-in is already on. For a new phone, use Move to a new phone.");

    private static readonly Error NotOn = Error.Rule(ErrorCodes.ValidationFailed, "Turn on two-factor sign-in first.");

    private static readonly Error WrongPasswordError = new(ErrorCodes.WrongPassword, "The password is not correct.", ErrorType.Validation);

    public async Task<Result> DisableTwoFactorAsync(string password, string? code, string? backupCode, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        if (!user.TwoFactorEnabled)
        {
            return NotOn;
        }

        var checkedPassword = await CheckPasswordAgainAsync(user, password).ConfigureAwait(false);
        if (checkedPassword.IsFailure)
        {
            return checkedPassword.Error!;
        }

        // A code proves the phone (or a saved backup code) is at hand, not only a signed-in browser and a known password.
        var proved = !string.IsNullOrWhiteSpace(backupCode)
            ? await RedeemBackupCodeAsync(user, backupCode, cancellationToken).ConfigureAwait(false)
            : await users.VerifyTwoFactorTokenAsync(user, TokenOptions.DefaultAuthenticatorProvider, (code ?? string.Empty).Replace(" ", string.Empty, StringComparison.Ordinal)).ConfigureAwait(false);
        if (!proved)
        {
            await users.AccessFailedAsync(user).ConfigureAwait(false);
            return string.IsNullOrWhiteSpace(backupCode)
                ? new Error(ErrorCodes.InvalidTwoFactorCode, "The authenticator code is not valid.", ErrorType.Validation)
                : new Error(ErrorCodes.InvalidBackupCode, "The backup code is not valid or was already used.", ErrorType.Validation);
        }

        // Off means nothing is left behind to reuse: the key, the backup codes and a half-done move are all removed.
        await users.SetTwoFactorEnabledAsync(user, false).ConfigureAwait(false);
        await users.ResetAuthenticatorKeyAsync(user).ConfigureAwait(false);
        await users.RemoveAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.CodesName).ConfigureAwait(false);
        await users.RemoveAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.PendingKeyName).ConfigureAwait(false);
        audit.Record(AuditActions.TwoFactorDisabled, "user", user.Id);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Result.Success();
    }

    public async Task<Result<TwoFactorStatus>> GetTwoFactorStatusAsync(CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        var stored = await users.GetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.CodesName).ConfigureAwait(false);
        return new TwoFactorStatus(user.TwoFactorEnabled, user.TwoFactorEnabled ? BackupCodes.CountStored(stored) : 0);
    }

    public async Task<Result<BackupCodeList>> CreateBackupCodesAsync(string password, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        if (!user.TwoFactorEnabled)
        {
            return NotOn;
        }

        var checkedPassword = await CheckPasswordAgainAsync(user, password).ConfigureAwait(false);
        if (checkedPassword.IsFailure)
        {
            return checkedPassword.Error!;
        }

        var codes = BackupCodes.Create();
        var saved = await users.SetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.CodesName, BackupCodes.Store(user.Id, codes)).ConfigureAwait(false);
        if (!saved.Succeeded)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Your account changed at the same time. Try again.");
        }

        audit.Record(AuditActions.BackupCodesCreated, "user", user.Id);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return new BackupCodeList(codes);
    }

    public async Task<Result<TwoFactorSetup>> BeginAuthenticatorMoveAsync(string password, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        if (!user.TwoFactorEnabled)
        {
            return NotOn;
        }

        var checkedPassword = await CheckPasswordAgainAsync(user, password).ConfigureAwait(false);
        if (checkedPassword.IsFailure)
        {
            return checkedPassword.Error!;
        }

        // The new key waits beside the old one: the old phone keeps working until a code from the new phone proves it is set up.
        var key = users.GenerateNewAuthenticatorKey();
        var expires = clock.UtcNow.Add(MoveTime);
        var saved = await users.SetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.PendingKeyName,
            $"{key}|{expires.ToUnixTimeSeconds()}").ConfigureAwait(false);
        if (!saved.Succeeded)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Your account changed at the same time. Try again.");
        }

        return new TwoFactorSetup(key, AuthenticatorUri(user, key));
    }

    public async Task<Result<AuthTokens>> FinishAuthenticatorMoveAsync(string code, ClientType clientType, CancellationToken cancellationToken)
    {
        var user = await CurrentUserAsync(cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return Unauthenticated;
        }

        if (!user.TwoFactorEnabled)
        {
            return NotOn;
        }

        var now = clock.UtcNow;
        var pending = await users.GetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.PendingKeyName).ConfigureAwait(false);
        var parts = pending?.Split('|');
        if (parts is not [var key, var expiresText] || !long.TryParse(expiresText, out var expiresAt) || now.ToUnixTimeSeconds() > expiresAt)
        {
            return Error.Rule(ErrorCodes.ValidationFailed, "The move to a new phone has not been started or took too long. Start again.");
        }

        var cleaned = (code ?? string.Empty).Replace(" ", string.Empty, StringComparison.Ordinal);
        if (!Totp.Verify(key, cleaned, now))
        {
            // Counts towards the lock-out like a wrong sign-in code, so six digits cannot be guessed here.
            await users.AccessFailedAsync(user).ConfigureAwait(false);
            return new Error(ErrorCodes.InvalidTwoFactorCode, "The code from the new phone is not valid.", ErrorType.Validation);
        }

        // Swap the keys and drop the waiting one in one save; a new security stamp ends anything tied to the old key.
        await ((IUserAuthenticatorKeyStore<AppUser>)userStore).SetAuthenticatorKeyAsync(user, key, cancellationToken).ConfigureAwait(false);
        var swapped = await users.RemoveAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.PendingKeyName).ConfigureAwait(false);
        if (!swapped.Succeeded)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Your account changed at the same time. Try again.");
        }

        await users.UpdateSecurityStampAsync(user).ConfigureAwait(false);
        await users.ResetAccessFailedCountAsync(user).ConfigureAwait(false);

        // The old phone may be lost or stolen: sign out everywhere, and give this device a fresh session.
        var oldSessions = await db.RefreshTokens.Where(t => t.UserId == user.Id && t.RevokedAt == null).Select(t => t.SessionId).Distinct()
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        await RevokeWhereAsync(t => t.UserId == user.Id && t.RevokedAt == null, "authenticator_moved", cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.AuthenticatorMoved, "user", user.Id);
        var result = StartSession(user, clientType, deviceId: null, "pwd otp", now);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        oldSessions.ForEach(sessionCache.Invalidate);
        return result;
    }

    /// <summary>Uses up one backup code. False when it is not one of the user's unused codes.</summary>
    private async Task<bool> RedeemBackupCodeAsync(AppUser user, string typed, CancellationToken cancellationToken)
    {
        var stored = await users.GetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.CodesName).ConfigureAwait(false);
        var left = BackupCodes.Redeem(user.Id, stored, typed);
        if (left is null)
        {
            return false;
        }

        // The save checks the account's concurrency stamp, so the same code used twice at once works only once.
        var saved = await users.SetAuthenticationTokenAsync(user, BackupCodes.Provider, BackupCodes.CodesName, left).ConfigureAwait(false);
        if (!saved.Succeeded)
        {
            return false;
        }

        audit.Record(AuditActions.BackupCodeUsed, "user", user.Id, tenantId: user.TenantId, userId: user.Id);
        cancellationToken.ThrowIfCancellationRequested();
        return true;
    }

    /// <summary>The password again, before a change that could hand the account to someone else. Wrong ones count towards the lock-out.</summary>
    private async Task<Result> CheckPasswordAgainAsync(AppUser user, string password)
    {
        if (await users.IsLockedOutAsync(user).ConfigureAwait(false))
        {
            return LockedOut;
        }

        if (await users.CheckPasswordAsync(user, password).ConfigureAwait(false))
        {
            await users.ResetAccessFailedCountAsync(user).ConfigureAwait(false);
            return Result.Success();
        }

        await users.AccessFailedAsync(user).ConfigureAwait(false);
        return await users.IsLockedOutAsync(user).ConfigureAwait(false) ? LockedOut : WrongPasswordError;
    }

    private static string AuthenticatorUri(AppUser user, string key)
    {
        var label = Uri.EscapeDataString($"{AuthenticatorIssuer}:{user.UserName}");
        return $"otpauth://totp/{label}?secret={key}&issuer={Uri.EscapeDataString(AuthenticatorIssuer)}&digits=6";
    }
}
