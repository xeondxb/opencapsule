using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;

namespace OpenCapsule.Common;

/// <summary>Finding the box and signing in to its SMB3 share.</summary>
public static class Box
{
    public sealed record Found(string Host, string Address, string Name, string How);

    /// <summary>Bonjour/mDNS: boxes announce _adisk._tcp with the disk "Backups" (firmware 12b) and
    /// _smb._tcp; the answer's address is used. Then the name opencapsule.local via normal name lookup.</summary>
    public static List<Found> Discover(int timeoutMs = 3000)
    {
        var res = new List<Found>();
        try
        {
            foreach (var local in LocalIPv4())
            {
                using var s = new UdpClient(new IPEndPoint(local, 0));
                s.Client.ReceiveTimeout = 500;
                var q = Query("_adisk._tcp.local", "_smb._tcp.local");
                s.Send(q, q.Length, new IPEndPoint(IPAddress.Parse("224.0.0.251"), 5353));
                var end = DateTime.UtcNow.AddMilliseconds(timeoutMs);
                while (DateTime.UtcNow < end)
                {
                    try
                    {
                        var from = new IPEndPoint(IPAddress.Any, 0);
                        var d = s.Receive(ref from);
                        var text = Encoding.Latin1.GetString(d);
                        if (!text.Contains("adVN=Backups") && !text.Contains("_adisk")) continue;
                        var name = Between(text, "\u0000", ".local") ?? from.Address.ToString();
                        if (!res.Any(f => f.Address == from.Address.ToString()))
                            res.Add(new Found(from.Address.ToString(), from.Address.ToString(), HostName(text) ?? "OpenCapsule", "Bonjour"));
                    }
                    catch (SocketException) { }
                }
            }
        }
        catch { }
        if (res.Count == 0)
        {
            try
            {
                foreach (var a in Dns.GetHostAddresses("opencapsule.local").Where(a => a.AddressFamily == AddressFamily.InterNetwork))
                    res.Add(new Found(a.ToString(), a.ToString(), "OpenCapsule", "name opencapsule.local"));
            }
            catch { }
        }
        return res;
    }

    static string? HostName(string text)
    {
        var i = text.IndexOf("OpenCapsule", StringComparison.OrdinalIgnoreCase);
        return i >= 0 ? "OpenCapsule" : null;
    }

    static string? Between(string s, string a, string b)
    {
        var j = s.IndexOf(b, StringComparison.Ordinal); if (j < 0) return null;
        var i = s.LastIndexOf(a, j, StringComparison.Ordinal); return i < 0 ? null : s[(i + 1)..j];
    }

    static byte[] Query(params string[] names)
    {
        var ms = new MemoryStream();
        ms.Write(new byte[] { 0, 0, 0, 0, 0, (byte)names.Length, 0, 0, 0, 0, 0, 0 });
        foreach (var n in names)
        {
            foreach (var label in n.Split('.')) { ms.WriteByte((byte)label.Length); ms.Write(Encoding.ASCII.GetBytes(label)); }
            ms.Write(new byte[] { 0, 0, 12, 0x80, 1 });   // PTR, class IN with unicode-response bit
        }
        return ms.ToArray();
    }

    static IEnumerable<IPAddress> LocalIPv4() =>
        System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == System.Net.NetworkInformation.OperationalStatus.Up)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Select(u => u.Address)
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a));

    /// <summary>True when the box's SMB port answers; tries up to 3 times over about 10 s, because a busy
    /// box (or one that just changed address) may miss a single short check.</summary>
    public static bool Reachable(string host, int port = 445, int ms = 3000, int tries = 3)
    {
        for (int i = 0; i < tries; i++)
        {
            try
            {
                using var c = new TcpClient();
                if (c.ConnectAsync(host, port).Wait(ms) && c.Connected) return true;
            }
            catch { }
            if (i < tries - 1) Thread.Sleep(500);
        }
        return false;
    }

    // ---- SMB sign-in (WNetAddConnection2: a deviceless connection in this logon session) ----
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    class NETRESOURCE
    {
        public int dwScope, dwType = 1, dwDisplayType, dwUsage;
        public string? lpLocalName, lpRemoteName, lpComment, lpProvider;
    }
    [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetAddConnection2(NETRESOURCE nr, string password, string user, int flags);
    [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetCancelConnection2(string name, int flags, bool force);

    /// <summary>Signs in to \\host\share. Returns null on success, else a plain-words message.</summary>
    public static string? Connect(string unc, string user, string password)
    {
        WNetCancelConnection2(unc, 0, true);
        int rc = WNetAddConnection2(new NETRESOURCE { lpRemoteName = unc }, password, user, 0);
        return rc switch
        {
            0 => null,
            1219 => null, // already connected with these credentials
            5 or 86 or 1326 => "The box refused the backup user's name or password.",
            53 or 67 or 1203 or 1222 => "The box cannot be reached on the network (is it switched on and connected?).",
            _ => $"Could not connect to the box (Windows error {rc}).",
        };
    }

    public static void Disconnect(string unc) => WNetCancelConnection2(unc, 0, true);
}
