namespace Inventory.Infrastructure.Email;

/// <summary>Section <c>Email</c>: how outgoing mail leaves this server.</summary>
public sealed class EmailOptions
{
    public const string SectionName = "Email";

    /// <summary>When set, e-mails are written to this folder as .eml files instead of being sent (development and tests).</summary>
    public string? PickupDirectory { get; set; }

    /// <summary>
    /// Lets a business point its mail settings at a private or local address (10.x, 192.168.x, localhost). Off by
    /// default so one business cannot make this server probe the hosting network.
    /// </summary>
    public bool AllowPrivateHosts { get; set; }

    public bool OutboxEnabled { get; set; } = true;

    public double OutboxIntervalSeconds { get; set; } = 15;

    public bool DailySummaryEnabled { get; set; } = true;

    public double DailySummaryIntervalMinutes { get; set; } = 5;

    /// <summary>
    /// The server's own mailbox (section <c>Email:Platform</c>), used only for Super Admin password-reset codes.
    /// Businesses send from their own mailbox. Keep the password in user-secrets or an environment variable.
    /// </summary>
    public PlatformMailbox Platform { get; set; } = new();
}

public sealed class PlatformMailbox
{
    public string? Host { get; set; }

    public int Port { get; set; } = 587;

    /// <summary>starttls, ssl or none.</summary>
    public string Security { get; set; } = "starttls";

    public string? UserName { get; set; }

    public string? Password { get; set; }

    public string? FromAddress { get; set; }

    public string FromName { get; set; } = "Smart Inventory";

    public bool Configured => !string.IsNullOrWhiteSpace(Host) && !string.IsNullOrWhiteSpace(FromAddress);
}
