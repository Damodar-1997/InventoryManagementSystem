using System.Net.Mail;
using System.Security.Cryptography;
using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared.Results;
using Inventory.Shared;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Email;

/// <summary>Mail settings as stored (platform.tenant_settings, key "email"). The password is encrypted with ASP.NET Core Data Protection.</summary>
internal sealed record StoredEmailSettings(
    string? Host = null, int Port = 587, string Security = EmailSecurityModes.StartTls, string? UserName = null, string? ProtectedPassword = null,
    string? FromAddress = null, string? FromName = null)
{
    public bool Configured => !string.IsNullOrWhiteSpace(Host) && !string.IsNullOrWhiteSpace(FromAddress);
}

/// <summary>Ready-to-use mail settings for the sender, password decrypted.</summary>
internal sealed record SmtpSettings(string Host, int Port, string Security, string? UserName, string? Password, string FromAddress, string? FromName);

internal sealed class EmailSettingsStore(TenantJsonSettings settings, IDataProtectionProvider protection)
{
    public const string Key = "email";
    private readonly IDataProtector _protector = protection.CreateProtector("Inventory.Email.SmtpPassword.v1");

    public Task<StoredEmailSettings> GetStoredAsync(CancellationToken ct) => settings.GetAsync(Key, new StoredEmailSettings(), ct);

    public Task SetAsync(StoredEmailSettings value, CancellationToken ct) => settings.SetAsync(Key, value, ct);

    public string Protect(string password) => _protector.Protect(password);

    /// <summary>The settings for sending, or an error the sender records (settings missing, password no longer readable).</summary>
    public async Task<(SmtpSettings? Settings, string? Problem)> ForSendingAsync(CancellationToken ct)
    {
        var stored = await GetStoredAsync(ct).ConfigureAwait(false);
        if (!stored.Configured)
        {
            return (null, "E-mail is not set up. Add your mailbox in Business Settings → E-mail.");
        }

        string? password = null;
        if (stored.ProtectedPassword is { } protectedPassword)
        {
            try
            {
                password = _protector.Unprotect(protectedPassword);
            }
            catch (CryptographicException)
            {
                return (null, "The saved mailbox password can no longer be read. Enter it again in Business Settings → E-mail.");
            }
        }

        return (new SmtpSettings(stored.Host!, stored.Port, stored.Security, stored.UserName, password, stored.FromAddress!, stored.FromName), null);
    }

    public static EmailSettingsView View(StoredEmailSettings s) =>
        new(s.Configured, s.Host, s.Port, s.Security, s.UserName, s.ProtectedPassword is not null, s.FromAddress, s.FromName);
}

internal static class EmailAddresses
{
    public const int MaxLength = 320;

    /// <summary>A single plain address (no display name, no list).</summary>
    public static bool IsValid(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > MaxLength || value.Any(c => char.IsWhiteSpace(c) || c is ',' or ';' or '<' or '>'))
        {
            return false;
        }

        return MailAddress.TryCreate(value, out var parsed) && parsed.Address == value && value.Contains('.', StringComparison.Ordinal);
    }
}

/// <inheritdoc cref="IEmailSettingsService"/>
internal sealed class EmailSettingsService(
    InventoryDbContext db,
    EmailSettingsStore store,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IEmailSettingsService
{
    private static readonly int[] Ports = [25, 465, 587, 2525];

    public async Task<EmailSettingsView> GetAsync(CancellationToken cancellationToken) =>
        EmailSettingsStore.View(await store.GetStoredAsync(cancellationToken).ConfigureAwait(false));

    public async Task<Result<EmailSettingsView>> UpdateAsync(UpdateEmailSettingsRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var before = await store.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        var host = Clean(request.Host)?.ToLowerInvariant();
        StoredEmailSettings next;
        if (host is null)
        {
            // Switching e-mail off forgets the mailbox, password included.
            next = new StoredEmailSettings();
        }
        else
        {
            var errors = new FieldErrors();
            var kind = Uri.CheckHostName(host);
            if (host.Length > 255 || kind is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6))
            {
                errors.Add("host", "Enter the mail server's name, e.g. smtp.gmail.com.");
            }

            var port = request.Port ?? 587;
            if (!Ports.Contains(port))
            {
                errors.Add("port", "Use port 587 (STARTTLS), 465 (SSL), 25 or 2525.");
            }

            var security = Clean(request.Security)?.ToLowerInvariant() ?? EmailSecurityModes.StartTls;
            if (!EmailSecurityModes.All.Contains(security))
            {
                errors.Add("security", "Choose STARTTLS, SSL or none.");
            }

            var from = Clean(request.FromAddress)?.ToLowerInvariant();
            if (!EmailAddresses.IsValid(from))
            {
                errors.Add("fromAddress", "Enter the address bills are sent from, e.g. billing@yourshop.in.");
            }

            var fromName = Clean(request.FromName);
            if (fromName is { Length: > 100 })
            {
                errors.Add("fromName", "Use at most 100 characters.");
            }

            var userName = Clean(request.UserName);
            if (userName is { Length: > 255 })
            {
                errors.Add("userName", "Use at most 255 characters.");
            }

            if (request.Password is { Length: > 500 })
            {
                errors.Add("password", "Use at most 500 characters.");
            }

            if (!errors.IsEmpty)
            {
                return errors.ToError();
            }

            var password = request.Password switch
            {
                null => before.ProtectedPassword,
                "" => null,
                var plain => store.Protect(plain),
            };
            next = new StoredEmailSettings(host, port, security, userName, password, from, fromName);
        }

        await store.SetAsync(next, cancellationToken).ConfigureAwait(false);
        // Never the password, not even encrypted.
        audit.Record(AuditActions.EmailSettingsUpdated, "tenant_setting", null, EmailSettingsStore.View(before), EmailSettingsStore.View(next));
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return EmailSettingsStore.View(next);
    }

    public async Task<Result<EmailStatusView>> SendTestAsync(SendTestEmailRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var stored = await store.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        if (!stored.Configured)
        {
            return Error.Rule("email_not_configured", "Save your mailbox settings first.");
        }

        var userId = context.UserId;
        var to = Clean(request.To)?.ToLowerInvariant()
            ?? await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.Email).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (!EmailAddresses.IsValid(to))
        {
            return FieldErrors.For("to", "Enter the address to send the test to.");
        }

        var email = OutboundEmail.Create(
            OutboundEmail.TestKind, to!, null, "Test e-mail from your inventory app",
            "<p>Your mailbox is set up. Bills can now be e-mailed to customers.</p>",
            "Your mailbox is set up. Bills can now be e-mailed to customers.", null, null, userId, clock.UtcNow);
        db.OutboundEmails.Add(email);
        audit.Record(AuditActions.EmailQueued, "outbound_email", email.Id, newValues: new { email.Kind, email.ToAddress });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return InvoiceEmailService.View(email);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
