namespace Inventory.Infrastructure.WhatsApp;

/// <summary>
/// WhatsApp sending (configuration section "WhatsApp"). Every business connects its own WhatsApp Business number; these
/// are only the server's own switches. The Graph API address is fixed here, never taken from a business's settings.
/// </summary>
internal sealed class WhatsAppOptions
{
    public const string SectionName = "WhatsApp";

    public string BaseUrl { get; set; } = "https://graph.facebook.com";

    /// <summary>Meta Graph API version; Meta supports each for about two years.</summary>
    public string ApiVersion { get; set; } = "v23.0";

    /// <summary>When set (development, tests), messages are written here as JSON files instead of being sent to Meta.</summary>
    public string? PickupDirectory { get; set; }

    public bool OutboxEnabled { get; set; } = true;

    public int OutboxIntervalSeconds { get; set; } = 10;
}
