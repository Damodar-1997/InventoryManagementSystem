using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace Inventory.API.Development;

/// <summary>
/// Development only: with the "phone" launch profile (IMS_START_PHONE_APP=true), opens a window running the Expo dev
/// server for the mobile app, pointed at this PC's Wi-Fi/LAN address, so F5 starts the phone app the way the "http"
/// profile starts the web app. Never runs outside Development, and does nothing when Expo is already running.
/// </summary>
internal sealed partial class PhoneAppLauncher(IHostEnvironment environment, IConfiguration configuration, ILogger<PhoneAppLauncher> logger)
    : IHostedService
{
    private const int ExpoPort = 8081;
    private const int ApiPort = 5080;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        if (!environment.IsDevelopment() || !configuration.GetValue<bool>("IMS_START_PHONE_APP")) return Task.CompletedTask;

        var mobileFolder = Path.GetFullPath(Path.Combine(environment.ContentRootPath, "..", "..", "..", "mobile"));
        if (!File.Exists(Path.Combine(mobileFolder, "package.json")))
        {
            NoMobileFolder(logger, mobileFolder);
            return Task.CompletedTask;
        }

        var address = LanAddress();
        if (address is null)
        {
            NoNetwork(logger);
            return Task.CompletedTask;
        }

        var apiUrl = $"http://{address}:{ApiPort}";
        if (IsListening(IPAddress.Loopback, ExpoPort))
        {
            AlreadyRunning(logger, apiUrl);
            return Task.CompletedTask;
        }

        // A window of its own (like the web app's), so the QR code for Expo Go is shown and stays open.
        var start = new ProcessStartInfo("cmd.exe", $"/c start \"Inventory phone app - scan the QR code with Expo Go\" cmd /k npm run start")
        {
            WorkingDirectory = mobileFolder,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        start.Environment["EXPO_PUBLIC_API_URL"] = apiUrl;
        start.Environment["REACT_NATIVE_PACKAGER_HOSTNAME"] = address.ToString();
        try
        {
            using var _ = Process.Start(start);
            Starting(logger, apiUrl);
        }
        catch (Exception error)
        {
            StartFailed(logger, error);
        }
        return Task.CompletedTask;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Phone app not started: no mobile folder at {Folder}")]
    private static partial void NoMobileFolder(ILogger logger, string folder);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Phone app not started: this PC has no Wi-Fi or network address. Connect to Wi-Fi and press F5 again.")]
    private static partial void NoNetwork(ILogger logger);

    [LoggerMessage(Level = LogLevel.Information, Message = "Phone app already running (Expo on port 8081). The phone uses {ApiUrl}")]
    private static partial void AlreadyRunning(ILogger logger, string apiUrl);

    [LoggerMessage(Level = LogLevel.Information, Message = "Phone app starting in a new window. The phone uses {ApiUrl}")]
    private static partial void Starting(ILogger logger, string apiUrl);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Phone app not started. Is Node.js installed?")]
    private static partial void StartFailed(ILogger logger, Exception error);

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>The IPv4 address of the network adapter that has a gateway (the Wi-Fi or cable the phone shares).</summary>
    private static IPAddress? LanAddress() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up
                && n.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel))
            .Select(n => n.GetIPProperties())
            .Where(p => p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)))
            .SelectMany(p => p.UnicastAddresses)
            .Select(a => a.Address)
            .FirstOrDefault(a => a.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a));

    private static bool IsListening(IPAddress address, int port)
    {
        try
        {
            using var client = new TcpClient();
            return client.ConnectAsync(address, port).Wait(TimeSpan.FromMilliseconds(500)) && client.Connected;
        }
        catch (Exception)
        {
            return false;
        }
    }
}
