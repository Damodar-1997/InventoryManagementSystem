using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Inventory.Application.Abstractions;
using Inventory.Application.Identity;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Identity;

/// <summary>Forgot-password requests waiting for <see cref="PasswordResetWorker"/>. In memory: after a restart, ask again.</summary>
internal sealed class PasswordResetQueue
{
    private readonly Channel<string> _channel = Channel.CreateBounded<string>(new BoundedChannelOptions(1000) { FullMode = BoundedChannelFullMode.DropWrite });

    public bool TryAdd(string login) => _channel.Writer.TryWrite(login);

    public ChannelReader<string> Reader => _channel.Reader;
}

/// <inheritdoc cref="IPasswordRecoveryService"/>
internal sealed partial class PasswordRecoveryService(
    InventoryDbContext db,
    UserManager<AppUser> users,
    PasswordResetQueue queue,
    TenantContext tenant,
    ITenantAccessCache tenantAccess,
    EmailSettingsStore mailboxes,
    EmailSender sender,
    EmailOptions emailOptions,
    INotificationPublisher notifications,
    ISessionCache sessionCache,
    IAuditTrail audit,
    IClock clock,
    ILogger<PasswordRecoveryService> logger) : IPasswordRecoveryService
{
    private const string TokenProvider = "ims";
    private const string TokenName = "password_reset";
    private const int MaxAttempts = 5;
    private const int MaxCodesPerHour = 5;
    internal static readonly TimeSpan CodeLifetime = TimeSpan.FromMinutes(15);
    internal static readonly TimeSpan ResendAfter = TimeSpan.FromSeconds(60);
    private const string WrongCode = "The code is wrong or has expired. Ask for a new code.";

    public Result Request(ForgotPasswordRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var login = request.Login?.Trim() ?? string.Empty;
        if (login.Length == 0)
        {
            return FieldErrors.For("login", "Type your user name or e-mail.");
        }

        if (login.Length <= 256 && !queue.TryAdd(login))
        {
            LogQueueFull(logger);
        }

        return Result.Success();
    }

    public async Task<Result> ResetAsync(ResetPasswordWithCodeRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var code = new string((request.Code ?? string.Empty).Where(char.IsDigit).ToArray());
        var errors = new FieldErrors()
            .AddIf(string.IsNullOrWhiteSpace(request.Login), "login", "Type your user name or e-mail.")
            .AddIf(code.Length != 6, "code", "Type the 6-digit code from the e-mail.")
            .AddIf(string.IsNullOrEmpty(request.NewPassword), "newPassword", "Type a new password.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var user = await FindAsync(request.Login, cancellationToken).ConfigureAwait(false);
        if (user is null || !await MaySignInAsync(user, cancellationToken).ConfigureAwait(false))
        {
            return FieldErrors.For("code", WrongCode);
        }

        var now = clock.UtcNow;
        var state = await ReadStateAsync(user).ConfigureAwait(false);
        if (state?.Hash is null || state.ExpiresAt <= now || state.Attempts >= MaxAttempts)
        {
            return FieldErrors.For("code", WrongCode);
        }

        if (!CryptographicOperations.FixedTimeEquals(Convert.FromBase64String(state.Hash), Hash(state.Salt!, code)))
        {
            var attempts = state.Attempts + 1;
            await WriteStateAsync(user, attempts >= MaxAttempts ? state with { Hash = null, Salt = null, Attempts = attempts } : state with { Attempts = attempts }).ConfigureAwait(false);
            return FieldErrors.For("code", attempts >= MaxAttempts ? "Too many wrong codes. Ask for a new code." : WrongCode);
        }

        // The code is right. The password rules are checked next; a refused password keeps the code usable.
        var token = await users.GeneratePasswordResetTokenAsync(user).ConfigureAwait(false);
        var reset = await users.ResetPasswordAsync(user, token, request.NewPassword).ConfigureAwait(false);
        if (!reset.Succeeded)
        {
            return new Error(
                ErrorCodes.PasswordRejected,
                "The password was not accepted.",
                ErrorType.Validation,
                new Dictionary<string, object?>
                {
                    ["errors"] = reset.Errors.Select(e => e.Description).ToArray(),
                    ["fields"] = new Dictionary<string, string> { ["newPassword"] = string.Join(" ", reset.Errors.Select(e => e.Description)) },
                });
        }

        await WriteStateAsync(user, state with { Hash = null, Salt = null, Attempts = 0 }).ConfigureAwait(false);
        user.MustChangePassword = false;
        user.LockoutEnd = null;
        user.AccessFailedCount = 0;
        var sessions = await db.RefreshTokens.Where(t => t.UserId == user.Id && t.RevokedAt == null).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var session in sessions)
        {
            session.RevokedAt = now;
            session.RevokedReason = "password_reset";
        }

        audit.Record(AuditActions.PasswordReset, "user", user.Id, newValues: new { byCode = true }, tenantId: user.TenantId, userId: user.Id);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        sessions.Select(s => s.SessionId).Distinct().ToList().ForEach(sessionCache.Invalidate);
        return Result.Success();
    }

    /// <summary>Runs in <see cref="PasswordResetWorker"/> (system scope): e-mails a code, or asks the people who manage users for help.</summary>
    internal async Task DeliverAsync(string login, CancellationToken ct)
    {
        var user = await FindAsync(login, ct).ConfigureAwait(false);
        if (user is null || !await MaySignInAsync(user, ct).ConfigureAwait(false))
        {
            return;
        }

        var now = clock.UtcNow;
        var state = await ReadStateAsync(user).ConfigureAwait(false);
        if (state is not null && now - state.SentAt < ResendAfter)
        {
            return;
        }

        var windowStart = state is null || now - state.WindowStart > TimeSpan.FromHours(1) ? now : state.WindowStart;
        var sentInWindow = windowStart == now ? 0 : state!.SentInWindow;
        if (sentInWindow >= MaxCodesPerHour)
        {
            return;
        }

        if (user.TenantId is not { } tenantId)
        {
            var mailbox = PlatformMailbox();
            if (mailbox is null || string.IsNullOrWhiteSpace(user.Email))
            {
                LogNoPlatformMailbox(logger, user.Id);
                return;
            }

            await SendCodeAsync(user, mailbox, windowStart, sentInWindow, now, ct).ConfigureAwait(false);
            return;
        }

        using (tenant.BeginTenantScope(tenantId))
        {
            var (smtp, _) = await mailboxes.ForSendingAsync(ct).ConfigureAwait(false);
            var sent = smtp is not null && !string.IsNullOrWhiteSpace(user.Email)
                       && await SendCodeAsync(user, smtp, windowStart, sentInWindow, now, ct).ConfigureAwait(false);
            if (!sent)
            {
                await AskForHelpAsync(user, now, windowStart, sentInWindow, ct).ConfigureAwait(false);
            }
        }
    }

    private async Task<bool> SendCodeAsync(AppUser user, SmtpSettings smtp, DateTimeOffset windowStart, int sentInWindow, DateTimeOffset now, CancellationToken ct)
    {
        var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6", CultureInfo.InvariantCulture);
        var salt = RandomNumberGenerator.GetBytes(16);
        await WriteStateAsync(user, new ResetCodeState(Convert.ToBase64String(Hash(Convert.ToBase64String(salt), code)), Convert.ToBase64String(salt),
            now + CodeLifetime, 0, now, windowStart, sentInWindow + 1)).ConfigureAwait(false);

        var name = WebUtility.HtmlEncode(user.FullName);
        var from = smtp.FromName ?? "Smart Inventory";
        var text = $"""
            Hello {user.FullName},

            Your code to choose a new password is: {code}

            Type it in the app within {CodeLifetime.TotalMinutes:0} minutes.

            If you did not ask for this, ignore this e-mail. Your password stays the same.

            {from}
            """;
        var html = $"""
            <p>Hello {name},</p>
            <p>Your code to choose a new password is:</p>
            <p style="font-size:28px;font-weight:700;letter-spacing:6px">{code}</p>
            <p>Type it in the app within {CodeLifetime.TotalMinutes:0} minutes.</p>
            <p>If you did not ask for this, ignore this e-mail. Your password stays the same.</p>
            <p>{WebUtility.HtmlEncode(from)}</p>
            """;
        try
        {
            await sender.SendAsync(smtp, user.Email!, user.FullName, "Your code to reset your password", html, text, Ids.New(now), ct).ConfigureAwait(false);
        }
        catch (EmailSendException ex)
        {
            LogSendFailed(logger, user.Id, ex.Message);
            return false;
        }

        audit.Record(AuditActions.PasswordResetRequested, "user", user.Id, newValues: new { by = "email" }, tenantId: user.TenantId, userId: user.Id);
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
        return true;
    }

    /// <summary>No e-mail could be sent: tell the people who may reset passwords (inside the user's tenant scope).</summary>
    private async Task AskForHelpAsync(AppUser user, DateTimeOffset now, DateTimeOffset windowStart, int sentInWindow, CancellationToken ct)
    {
        // Keeps the resend and hourly limits without a code that could be used.
        await WriteStateAsync(user, new ResetCodeState(null, null, now, 0, now, windowStart, sentInWindow + 1)).ConfigureAwait(false);
        await notifications.PublishAsync(new NotificationMessage(
            NotificationTypes.PasswordHelp,
            NotificationSeverities.Warning,
            $"{user.FullName} forgot their password",
            $"{user.FullName} ({user.UserName}) asked for help to sign in. Open User Management → {user.FullName} → Reset password, and tell them the temporary password.",
            null,
            "user",
            user.Id,
            [PermissionCodes.UsersManage],
            DedupeKey: $"password-help:{user.Id}"), ct).ConfigureAwait(false);
        audit.Record(AuditActions.PasswordResetRequested, "user", user.Id, newValues: new { by = "admin_notified" }, tenantId: user.TenantId, userId: user.Id);
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
    }

    private SmtpSettings? PlatformMailbox()
    {
        var p = emailOptions.Platform;
        if (p.Configured)
        {
            return new SmtpSettings(p.Host!, p.Port, p.Security, p.UserName, p.Password, p.FromAddress!, p.FromName);
        }

        return emailOptions.PickupDirectory is { Length: > 0 } ? PickupMailbox() : null;
    }

    /// <summary>Development and tests: mail is written to the pickup folder, so no real mailbox is needed.</summary>
    private static SmtpSettings PickupMailbox() => new("pickup", 25, EmailSecurityModes.None, null, null, "no-reply@localhost", "Smart Inventory");

    private async Task<AppUser?> FindAsync(string login, CancellationToken ct)
    {
        var identifier = login.Trim();
        var normalized = users.NormalizeName(identifier);
        var normalizedEmail = users.NormalizeEmail(identifier);
        return await db.Users.FirstOrDefaultAsync(u => u.NormalizedUserName == normalized, ct).ConfigureAwait(false)
               ?? await db.Users.FirstOrDefaultAsync(u => u.NormalizedEmail == normalizedEmail, ct).ConfigureAwait(false);
    }

    private async Task<bool> MaySignInAsync(AppUser user, CancellationToken ct) =>
        user.IsActive && (user.TenantId is not { } tenantId || await tenantAccess.IsActiveAsync(tenantId, ct).ConfigureAwait(false));

    private async Task<ResetCodeState?> ReadStateAsync(AppUser user)
    {
        var json = await users.GetAuthenticationTokenAsync(user, TokenProvider, TokenName).ConfigureAwait(false);
        if (string.IsNullOrEmpty(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<ResetCodeState>(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private async Task WriteStateAsync(AppUser user, ResetCodeState state)
    {
        var saved = await users.SetAuthenticationTokenAsync(user, TokenProvider, TokenName, JsonSerializer.Serialize(state)).ConfigureAwait(false);
        if (!saved.Succeeded)
        {
            throw new InvalidOperationException($"The reset code could not be saved: {string.Join(" ", saved.Errors.Select(e => e.Description))}");
        }
    }

    private static byte[] Hash(string salt, string code) => SHA256.HashData(Encoding.UTF8.GetBytes($"{salt}:{code}"));

    /// <summary>
    /// Kept in identity.user_tokens. Only a salted hash of the code is stored. A null hash means no usable code; the
    /// row still holds the resend and hourly limits.
    /// </summary>
    private sealed record ResetCodeState(string? Hash, string? Salt, DateTimeOffset ExpiresAt, int Attempts, DateTimeOffset SentAt, DateTimeOffset WindowStart, int SentInWindow);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Forgot-password queue is full; a request was dropped")]
    private static partial void LogQueueFull(ILogger logger);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Password reset for platform user {UserId}: no e-mail address or no Email:Platform mailbox")]
    private static partial void LogNoPlatformMailbox(ILogger logger, Guid userId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Password reset code for user {UserId} could not be e-mailed: {Reason}")]
    private static partial void LogSendFailed(ILogger logger, Guid userId, string reason);
}

/// <summary>Handles forgot-password requests one at a time, each in its own scope.</summary>
internal sealed partial class PasswordResetWorker(PasswordResetQueue queue, IServiceScopeFactory scopes, ILogger<PasswordResetWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await foreach (var login in queue.Reader.ReadAllAsync(stoppingToken).ConfigureAwait(false))
            {
                try
                {
                    var scope = scopes.CreateAsyncScope();
                    await using (scope.ConfigureAwait(false))
                    {
                        scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
                        await scope.ServiceProvider.GetRequiredService<PasswordRecoveryService>().DeliverAsync(login, stoppingToken).ConfigureAwait(false);
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    LogFailed(logger, ex);
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Shutting down.
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "Forgot-password request failed")]
    private static partial void LogFailed(ILogger logger, Exception exception);
}
