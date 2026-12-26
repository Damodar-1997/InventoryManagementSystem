using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Inventory.Infrastructure.WhatsApp;

/// <summary>A message that could not be sent. <see cref="Permanent"/> failures (bad token, unknown template, not on WhatsApp) are not retried.</summary>
internal sealed class WhatsAppSendException(string message, bool permanent) : Exception(message)
{
    public bool Permanent { get; } = permanent;
}

/// <summary>
/// Sends a template message through Meta's WhatsApp Cloud API: POST {graph}/{version}/{phone-number-id}/messages with the
/// business's own access token. "Sent" means Meta accepted it; delivery receipts would need a public webhook, which this
/// app does not have yet. With a pickup directory the request is written to a file instead (development, tests).
/// </summary>
internal sealed class WhatsAppSender(HttpClient http, WhatsAppOptions options)
{
    public async Task<string?> SendTemplateAsync(
        WhatsAppConnection connection, string to, string template, string language, IReadOnlyList<string> parameters, Guid messageId, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(parameters);
        var body = Body(to, template, language, parameters);
        if (options.PickupDirectory is { Length: > 0 } pickup)
        {
            Directory.CreateDirectory(pickup);
            var file = Path.Combine(pickup, $"{messageId:N}.json");
            await File.WriteAllTextAsync(file, body.ToJsonString(), ct).ConfigureAwait(false);
            return "pickup-" + messageId.ToString("N", CultureInfo.InvariantCulture);
        }

        var url = new Uri($"{options.BaseUrl.TrimEnd('/')}/{options.ApiVersion}/{Uri.EscapeDataString(connection.PhoneNumberId)}/messages");
        using var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", connection.AccessToken);
        HttpResponseMessage response;
        try
        {
            response = await http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex)
        {
            throw new WhatsAppSendException($"Could not reach WhatsApp: {ex.Message}", permanent: false);
        }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new WhatsAppSendException("WhatsApp did not answer in time.", permanent: false);
        }

        using (response)
        {
            var text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                return MessageId(text);
            }

            throw Failure(response.StatusCode, text);
        }
    }

    private static JsonObject Body(string to, string template, string language, IReadOnlyList<string> parameters)
    {
        var templateNode = new JsonObject
        {
            ["name"] = template,
            ["language"] = new JsonObject { ["code"] = language },
        };
        if (parameters.Count > 0)
        {
            var values = new JsonArray();
            foreach (var value in parameters)
            {
                values.Add(new JsonObject { ["type"] = "text", ["text"] = value });
            }

            templateNode["components"] = new JsonArray { new JsonObject { ["type"] = "body", ["parameters"] = values } };
        }

        return new JsonObject
        {
            ["messaging_product"] = "whatsapp",
            ["recipient_type"] = "individual",
            ["to"] = to,
            ["type"] = "template",
            ["template"] = templateNode,
        };
    }

    private static string? MessageId(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("messages", out var messages) && messages.ValueKind == JsonValueKind.Array && messages.GetArrayLength() > 0
                && messages[0].TryGetProperty("id", out var id) ? id.GetString() : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>Meta's error, in words the owner can act on. Codes: developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes.</summary>
    internal static WhatsAppSendException Failure(HttpStatusCode status, string json)
    {
        int? code = null;
        string? message = null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("error", out var error))
            {
                code = error.TryGetProperty("code", out var c) && c.TryGetInt32(out var n) ? n : null;
                message = error.TryGetProperty("error_data", out var data) && data.TryGetProperty("details", out var details)
                    ? details.GetString()
                    : error.TryGetProperty("message", out var m) ? m.GetString() : null;
            }
        }
        catch (JsonException)
        {
            // Not JSON: use the status alone.
        }

        var said = message is null ? string.Empty : $" WhatsApp said: {message}";
        return code switch
        {
            190 or 10 or 200 => new WhatsAppSendException("WhatsApp rejected the access token. Enter a valid permanent token in Business Settings → WhatsApp." + said, true),
            132000 or 132001 or 132005 or 132007 or 132012 or 132015 or 132016 =>
                new WhatsAppSendException("The template is missing, not approved, or has a different number of {{…}} values." + said, true),
            131026 => new WhatsAppSendException("This number cannot receive WhatsApp messages (not on WhatsApp, or the customer has blocked the business)." + said, true),
            131030 => new WhatsAppSendException("This number is not in your test recipients list. Add it in WhatsApp Manager, or finish setting up your business number." + said, true),
            131031 or 131042 => new WhatsAppSendException("Meta has paused sending for this WhatsApp account (account locked or a payment problem). Check WhatsApp Manager." + said, true),
            4 or 80007 or 130429 or 131048 or 131056 => new WhatsAppSendException("WhatsApp asked to slow down; it will be tried again." + said, false),
            _ when (int)status >= 500 || status == HttpStatusCode.TooManyRequests => new WhatsAppSendException($"WhatsApp is not available right now ({(int)status}); it will be tried again." + said, false),
            _ => new WhatsAppSendException($"WhatsApp refused the message ({(int)status}{(code is null ? string.Empty : $", code {code}")})." + said, true),
        };
    }
}
