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
}
