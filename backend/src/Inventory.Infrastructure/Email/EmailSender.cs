using System.Net;
using System.Net.Sockets;
using Inventory.Application.Notifications;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

namespace Inventory.Infrastructure.Email;

/// <summary>Why a send failed, and whether trying again could help.</summary>
internal sealed class EmailSendException(string message, bool permanent, Exception? inner = null) : Exception(message, inner)
{
    public bool Permanent { get; } = permanent;
}

/// <summary>Sends one message through the business's mailbox with MailKit (MIT), or writes it to the pickup folder.</summary>
internal sealed class EmailSender(EmailOptions options)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    public async Task SendAsync(SmtpSettings smtp, string to, string? toName, string subject, string html, string text, Guid id, CancellationToken ct)
    {
        using var message = new MimeMessage();
        message.From.Add(new MailboxAddress(smtp.FromName ?? string.Empty, smtp.FromAddress));
        message.To.Add(new MailboxAddress(toName ?? string.Empty, to));
        message.Subject = subject;
        message.Body = new BodyBuilder { HtmlBody = html, TextBody = text }.ToMessageBody();

        if (!string.IsNullOrWhiteSpace(options.PickupDirectory))
        {
            Directory.CreateDirectory(options.PickupDirectory);
            await message.WriteToAsync(Path.Combine(options.PickupDirectory, $"{id:N}.eml"), ct).ConfigureAwait(false);
            return;
        }

        await EnsurePublicHostAsync(smtp.Host, ct).ConfigureAwait(false);
        using var client = new SmtpClient { Timeout = (int)Timeout.TotalMilliseconds };
        try
        {
            var security = smtp.Security switch
            {
                EmailSecurityModes.Ssl => SecureSocketOptions.SslOnConnect,
                EmailSecurityModes.None => SecureSocketOptions.None,
                _ => SecureSocketOptions.StartTls,
            };
            await client.ConnectAsync(smtp.Host, smtp.Port, security, ct).ConfigureAwait(false);
            if (!string.IsNullOrEmpty(smtp.UserName))
            {
                await client.AuthenticateAsync(smtp.UserName, smtp.Password ?? string.Empty, ct).ConfigureAwait(false);
            }

            await client.SendAsync(message, ct).ConfigureAwait(false);
            await client.DisconnectAsync(true, ct).ConfigureAwait(false);
        }
        catch (AuthenticationException ex)
        {
            throw new EmailSendException("The mailbox refused the user name or password. For Gmail, use an app password.", permanent: true, ex);
        }
        catch (SmtpCommandException ex) when (ex.ErrorCode is SmtpErrorCode.RecipientNotAccepted or SmtpErrorCode.SenderNotAccepted)
        {
            throw new EmailSendException($"The mail server refused the address: {ex.Message}", permanent: true, ex);
        }
        catch (SmtpCommandException ex)
        {
            throw new EmailSendException($"The mail server said: {ex.Message}", permanent: (int)ex.StatusCode is >= 500 and < 600, ex);
        }
        catch (Exception ex) when (ex is SocketException or IOException or SmtpProtocolException or SslHandshakeException or TimeoutException or ServiceNotConnectedException)
        {
            throw new EmailSendException($"Could not reach the mail server {smtp.Host}:{smtp.Port}: {ex.Message}", permanent: false, ex);
        }
    }

    /// <summary>Refuses loopback, private and link-local addresses unless the server allows them (see <see cref="EmailOptions.AllowPrivateHosts"/>).</summary>
    private async Task EnsurePublicHostAsync(string host, CancellationToken ct)
    {
        if (options.AllowPrivateHosts)
        {
            return;
        }

        IPAddress[] addresses;
        try
        {
            addresses = IPAddress.TryParse(host, out var literal) ? [literal] : await Dns.GetHostAddressesAsync(host, ct).ConfigureAwait(false);
        }
        catch (SocketException ex)
        {
            throw new EmailSendException($"The mail server {host} could not be found.", permanent: false, ex);
        }

        if (addresses.Length == 0 || addresses.Any(IsPrivate))
        {
            throw new EmailSendException($"The mail server {host} is on a private network address, which is not allowed.", permanent: true);
        }
    }

    private static bool IsPrivate(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.IsLoopback(address) || address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || address.IsIPv6UniqueLocal || address.Equals(IPAddress.Any) || address.Equals(IPAddress.IPv6Any))
        {
            return true;
        }

        if (address.AddressFamily != AddressFamily.InterNetwork)
        {
            return false;
        }

        var b = address.GetAddressBytes();
        return b[0] == 10 || b[0] == 127 || b[0] == 0 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168)
            || (b[0] == 169 && b[1] == 254) || (b[0] == 100 && b[1] is >= 64 and <= 127);
    }
}
