using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.WhatsApp;

/// <summary>The WhatsApp connection as stored (platform.tenant_settings, key "whatsapp"). The access token is encrypted with Data Protection.</summary>
internal sealed record StoredWhatsAppSettings(
    string? PhoneNumberId = null, string? ProtectedAccessToken = null, string? BillTemplate = null, string? ReceiptTemplate = null,
    string? ReminderTemplate = null, string LanguageCode = "en")
{
    /// <summary>Connected: a number, a token and at least the bill template.</summary>
    public bool Configured => PhoneNumberId is not null && ProtectedAccessToken is not null && BillTemplate is not null;
}

/// <summary>Ready-to-use connection for the sender, token decrypted.</summary>
internal sealed record WhatsAppConnection(string PhoneNumberId, string AccessToken);

internal sealed class WhatsAppSettingsStore(TenantJsonSettings settings, IDataProtectionProvider protection)
{
    public const string Key = "whatsapp";
    private readonly IDataProtector _protector = protection.CreateProtector("Inventory.WhatsApp.AccessToken.v1");

    public Task<StoredWhatsAppSettings> GetStoredAsync(CancellationToken ct) => settings.GetAsync(Key, new StoredWhatsAppSettings(), ct);

    public Task SetAsync(StoredWhatsAppSettings value, CancellationToken ct) => settings.SetAsync(Key, value, ct);

    public string Protect(string token) => _protector.Protect(token);

    /// <summary>The connection for sending, or the reason there is none (not connected, token no longer readable).</summary>
    public async Task<(WhatsAppConnection? Connection, string? Problem)> ForSendingAsync(CancellationToken ct)
    {
        var stored = await GetStoredAsync(ct).ConfigureAwait(false);
        if (stored.PhoneNumberId is null || stored.ProtectedAccessToken is null)
        {
            return (null, "WhatsApp is not connected. Add your WhatsApp Business number in Business Settings → WhatsApp.");
        }

        try
        {
            return (new WhatsAppConnection(stored.PhoneNumberId, _protector.Unprotect(stored.ProtectedAccessToken)), null);
        }
        catch (CryptographicException)
        {
            return (null, "The saved WhatsApp access token can no longer be read. Enter it again in Business Settings → WhatsApp.");
        }
    }

    public static WhatsAppSettingsView View(StoredWhatsAppSettings s) =>
        new(s.Configured, s.PhoneNumberId, s.ProtectedAccessToken is not null, s.BillTemplate, s.ReceiptTemplate, s.ReminderTemplate, s.LanguageCode);
}

/// <summary>Indian mobile numbers as WhatsApp wants them, and template values Meta accepts.</summary>
internal static partial class WhatsAppText
{
    /// <summary>"98765 43210", "+91-98765-43210", "098765 43210" → "919876543210"; null when it is not an Indian mobile number.</summary>
    public static string? Mobile(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone))
        {
            return null;
        }

        var digits = new string(phone.Where(char.IsAsciiDigit).ToArray());
        var local = digits.Length switch
        {
            12 when digits.StartsWith("91", StringComparison.Ordinal) => digits[2..],
            11 when digits.StartsWith('0') => digits[1..],
            _ => digits,
        };
        return MobilePattern().IsMatch(local) ? "91" + local : null;
    }

    /// <summary>A template value: Meta refuses line breaks, tabs, long runs of spaces and empty values.</summary>
    public static string Value(string? text, int max = 120)
    {
        var clean = Spaces().Replace(text ?? string.Empty, " ").Trim();
        if (clean.Length == 0)
        {
            return "-";
        }

        return clean.Length <= max ? clean : clean[..max];
    }

    public static bool IsTemplateName(string? name) => name is not null && TemplatePattern().IsMatch(name);

    public static bool IsLanguage(string? code) => code is not null && LanguagePattern().IsMatch(code);

    [GeneratedRegex("^[6-9][0-9]{9}$")]
    private static partial Regex MobilePattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex("^[a-z0-9_]{1,512}$")]
    private static partial Regex TemplatePattern();

    [GeneratedRegex("^[a-z]{2,3}(_[A-Z]{2})?$")]
    private static partial Regex LanguagePattern();
}

/// <inheritdoc cref="IWhatsAppSettingsService"/>
internal sealed class WhatsAppSettingsService(
    InventoryDbContext db,
    WhatsAppSettingsStore store,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IWhatsAppSettingsService
{
    /// <summary>Meta's sample template, approved on every WhatsApp Business account.</summary>
    internal const string TestTemplate = "hello_world";

    public async Task<WhatsAppSettingsView> GetAsync(CancellationToken cancellationToken) =>
        WhatsAppSettingsStore.View(await store.GetStoredAsync(cancellationToken).ConfigureAwait(false));

    public async Task<Result<WhatsAppSettingsView>> UpdateAsync(UpdateWhatsAppSettingsRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var before = await store.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        var phoneNumberId = Clean(request.PhoneNumberId);
        StoredWhatsAppSettings next;
        if (phoneNumberId is null)
        {
            // Disconnecting forgets the token too. Messages already sent stay in the history.
            next = new StoredWhatsAppSettings();
        }
        else
        {
            var errors = new FieldErrors();
            errors.AddIf(phoneNumberId.Length is < 5 or > 30 || !phoneNumberId.All(char.IsAsciiDigit), "phoneNumberId",
                "Enter the Phone number ID from WhatsApp Manager → API setup (digits only, not the phone number itself).");
            var bill = Template(request.BillTemplate);
            var receipt = Template(request.ReceiptTemplate);
            var reminder = Template(request.ReminderTemplate);
            errors.AddIf(bill is null, "billTemplate", "Enter the name of your approved bill template, e.g. bill_ready.");
            errors.AddIf(bill is "" , "billTemplate", TemplateRule);
            errors.AddIf(receipt is "", "receiptTemplate", TemplateRule);
            errors.AddIf(reminder is "", "reminderTemplate", TemplateRule);
            var language = Clean(request.LanguageCode) ?? "en";
            errors.AddIf(!WhatsAppText.IsLanguage(language), "languageCode", "Use the template's language code, e.g. en, en_US or hi.");
            var token = request.AccessToken;
            errors.AddIf(token is { Length: > 0 } && (token.Length > 1000 || token.Any(char.IsWhiteSpace)), "accessToken", "Paste the access token without spaces.");
            errors.AddIf(token is null or "" && before.ProtectedAccessToken is null, "accessToken", "Paste the permanent access token of your WhatsApp app.");
            if (!errors.IsEmpty)
            {
                return errors.ToError();
            }

            var protectedToken = token switch
            {
                null or "" => before.ProtectedAccessToken,
                var plain => store.Protect(plain),
            };
            next = new StoredWhatsAppSettings(phoneNumberId, protectedToken, bill, receipt, reminder, language);
        }

        await store.SetAsync(next, cancellationToken).ConfigureAwait(false);
        // Never the token, not even encrypted.
        audit.Record(AuditActions.WhatsAppSettingsUpdated, "tenant_setting", null, WhatsAppSettingsStore.View(before), WhatsAppSettingsStore.View(next));
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return WhatsAppSettingsStore.View(next);
    }

    public async Task<Result<WhatsAppStatusView>> SendTestAsync(SendWhatsAppRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var stored = await store.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        if (!stored.Configured)
        {
            return Error.Rule("whatsapp_not_configured", "Save your WhatsApp connection first.");
        }

        var to = WhatsAppText.Mobile(request.To);
        if (to is null)
        {
            return FieldErrors.For("to", "Enter an Indian mobile number that has WhatsApp.");
        }

        var message = OutboundWhatsApp.Create(OutboundWhatsApp.TestKind, to, null, TestTemplate, "en_US", [], null, null, context.UserId, clock.UtcNow);
        db.OutboundWhatsApp.Add(message);
        audit.Record(AuditActions.WhatsAppQueued, "outbound_whatsapp", message.Id, newValues: new { message.Kind, message.ToNumber });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return CustomerWhatsAppService.View(message);
    }

    private const string TemplateRule = "Template names use lower-case letters, digits and _ only, exactly as in WhatsApp Manager.";

    /// <summary>null: none given; "": given but not a valid name; else the name.</summary>
    private static string? Template(string? value)
    {
        var name = Clean(value);
        return name is null ? null : WhatsAppText.IsTemplateName(name) ? name : string.Empty;
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
