using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Win32;
using OpenCapsule.Common;

namespace OpenCapsule.Recovery;

/// <summary>OpenCapsule Recovery: runs from the recovery USB stick (Windows PE) and puts a whole PC backup back
/// onto a disk. Guided, one step at a time; a disk is erased only after its number is typed; the stick itself
/// can never be chosen; the disk of the original PC needs an extra confirmation. Log (no passwords) on the stick.</summary>
static class Program
{
    const int Steps = 8;
    static string _log = "";
    static string Restic = "";

    static int Main()
    {
        Console.OutputEncoding = Encoding.UTF8;
        try { Console.Title = "OpenCapsule Recovery"; } catch { }
        var stick = FindStick();
        Restic = Path.Combine(stick ?? AppContext.BaseDirectory, stick != null ? @"OpenCapsule\restic.exe" : "restic.exe");
        if (stick != null) { var d = Path.Combine(stick, @"OpenCapsule\logs"); Directory.CreateDirectory(d); _log = Path.Combine(d, $"recovery-{DateTime.Now:yyyyMMdd-HHmmss}.txt"); }
        while (true)
        {
            try { Run(stick); return 0; }
            catch (Back) { }
            catch (Exception ex)
            {
                Log("stopped: " + ex);
                Ui.Error("Something went wrong: " + ex.Message);
                Ui.Text("Nothing more was changed. You can start again from the beginning.");
                if (!Ui.YesNo("Start again?", true)) return 1;
            }
        }
    }

    sealed class Back : Exception { }

    static void Run(string? stick)
    {
        Ui.Banner();
        Ui.Text("This puts a whole PC backup from your OpenCapsule box back onto a disk, so the PC starts exactly as it was on the day you choose.");
        Ui.Text("You need: the box on the same network (cable or router), the backup user and its password, and the recovery key.");
        Ui.Warn("NO WARRANTY: you use this at your own risk. The disk you choose is erased.");
        Ui.Pause("Press Enter to begin");

        // 1 firmware mode
        if (FirmwareType() == 1)
        {
            Ui.Error("This PC was started in legacy BIOS mode. OpenCapsule restores Windows for UEFI start-up.");
            Ui.Text("Restart, open the PC's start-up settings (often F2, F10, F12 or Del), choose UEFI, then start from the stick again.");
            Ui.Pause("Press Enter to restart"); Process.Start("wpeutil", "reboot"); Environment.Exit(0);
        }

        // 1 network
        Ui.Step(1, Steps, "Network");
        var ip = WaitForNetwork();
        Ui.Ok(ip != null ? $"This PC has the network address {ip}." : "No network address yet.");
        if (ip == null || ip.StartsWith("169.254."))
            Ui.Text("Tip: if the box is connected straight to this PC with a cable and has no router, it is reachable at 192.168.254.1; this PC then needs an address like 192.168.254.2.");
        if (ip == null && Ui.YesNo("Give this PC an address by hand?", false)) ManualAddress();

        // 2 box
        Ui.Step(2, Steps, "Find your box");
        Ui.Busy("Looking for your box on the network");
        var found = Box.Discover(4000).Select(f => f.Host).ToList();
        Ui.Done();
        string host;
        if (found.Count == 1 && Ui.YesNo($"Found your box at {found[0]}. Use it?", true)) host = found[0];
        else
        {
            if (found.Count > 1) host = found[Ui.Choose("Boxes found:", found) ];
            else { if (found.Count == 0) Ui.Text("No box found automatically."); host = Ui.Ask("Box address (shown on the box's Overview page, for example 192.168.1.20)"); }
        }
        if (!Box.Reachable(host)) throw new Exception($"The box does not answer at {host}. Check the cable and that the box is on.");

        // 3 sign in
        Ui.Step(3, Steps, "Sign in");
        string share = $@"\\{host}\Backups";
        while (true)
        {
            var user = Ui.Ask("Backup user");
            var pw = Ui.Secret("Password");
            Ui.Busy("Signing in");
            var err = Box.Connect(share, user, pw);
            Ui.Done();
            if (err == null) { Ui.Ok("Signed in."); Log($"signed in to {host} as {user}"); break; }
            Ui.Error(err);
        }
        var root = Path.Combine(share, "OpenCapsule Windows");
        var pcs = Directory.Exists(root) ? Directory.GetDirectories(root).Where(d => File.Exists(Path.Combine(d, "config"))).Select(Path.GetFileName).Cast<string>().ToList() : new();
        if (pcs.Count == 0) throw new Exception("This backup user has no Windows backups on the box. Sign in with the user the PC used.");
        var pc = pcs.Count == 1 ? pcs[0] : pcs[Ui.Choose("Backups of these PCs are on the box. Which PC do you want back?", pcs)];
        var repo = Path.Combine(root, pc);

        // 4 recovery key + date
        Ui.Step(4, Steps, "Recovery key and date");
        string key; JsonArray snaps;
        while (true)
        {
            key = Ui.Secret("Recovery key (8 groups of 4, dashes optional)").Trim().ToUpperInvariant();
            if (key.Replace("-", "").Length == 32 && !key.Contains('-'))
                key = string.Join("-", Enumerable.Range(0, 8).Select(i => key.Substring(i * 4, 4)));
            Ui.Busy("Opening the backup");
            var r = RunRestic(repo, key, null, "snapshots", "--json", "--no-lock", "--tag", "wholepc");
            Ui.Done();
            if (r.code == 0) { snaps = JsonNode.Parse(r.output)!.AsArray(); break; }
            Ui.Error(r.err.Contains("wrong password") || r.err.Contains("no key found") ? "This recovery key does not open the backup. Check it and try again." : "The backup could not be opened: " + Last(r.err));
        }
        if (snaps.Count == 0) throw new Exception("There is no whole PC backup of this PC yet (only folder backups). Switch on Whole PC in the app on that PC first.");
        var list = snaps.OrderByDescending(s => s!["time"]!.GetValue<DateTime>()).ToList();
        var labels = list.Select(s => s!["time"]!.GetValue<DateTime>().ToLocalTime().ToString("dddd d MMMM yyyy, HH:mm")).ToList();
        var snap = list[Ui.Choose("Whole PC backups, newest first:", labels)]!;
        var snapId = snap["id"]!.GetValue<string>();
        Log($"chosen backup {snap["short_id"]} of {pc} from {labels[list.IndexOf(snap)]}");

        Ui.Busy("Reading the disk layout of that day");
        var lay = RunRestic(repo, key, null, "dump", "--no-lock", snapId, "/C/ProgramData/OpenCapsule/wholepc/disk-layout.json");
        Ui.Done();
        if (lay.code != 0) throw new Exception("The disk layout is missing in this backup: " + Last(lay.err));
        var layout = JsonNode.Parse(lay.output)!.AsObject();
        if ((layout["disk"]?["partition_style"]?.GetValue<string>() ?? "") != "GPT")
            throw new Exception("The original disk used the older MBR layout. This version restores GPT/UEFI PCs only.");
        var winLetter = layout["windows_drive"]?.GetValue<string>() ?? "C";
        var origGuid = Guid.TryParse(layout["disk"]?["guid"]?.GetValue<string>()?.Trim('{', '}'), out var g) ? g : (Guid?)null;
        Ui.Busy("Working out how much space is needed");
        var st = RunRestic(repo, key, null, "stats", "--no-lock", "--json", "--mode", "restore-size", $"{snapId}:/{winLetter}");
        Ui.Done();
        long need = st.code == 0 ? JsonNode.Parse(st.output)!["total_size"]!.GetValue<long>() : 0;
        Ui.Text($"Windows on {pc} used {Human(need)} on that day.");

        // 5 target disk
        Ui.Step(5, Steps, "Choose the disk to put the PC back on");
        var stickDisk = stick != null ? DiskOf(stick) : -1;
        var disks = Disks.List();
        var rows = disks.Select(d => $"Disk {d.Number}: {d.Model}, {d.SizeText}, {d.Bus}" +
            (d.Number == stickDisk ? "   (this recovery stick: cannot be chosen)" : "") +
            (origGuid != null && d.GptId == origGuid ? "   (THIS IS THE ORIGINAL PC'S DISK)" : "") +
            (d.Size < need + (2L << 30) ? "   (too small)" : "")).ToList();
        Disks.Disk target;
        while (true)
        {
            var i = Ui.Choose("Disks in this PC:", rows);
            target = disks[i];
            if (target.Number == stickDisk) { Ui.Error("That is the recovery stick itself."); continue; }
            if (target.Size < need + (2L << 30)) { Ui.Error($"That disk is too small: it needs at least {Human(need + (2L << 30))}."); continue; }
            break;
        }

        // 6 confirm
        Ui.Step(6, Steps, "Confirm");
        Ui.Warn($"Disk {target.Number} ({target.Model}, {target.SizeText}) will be ERASED completely.");
        Ui.Text($"It then gets Windows, programs, settings and files of {pc} from {labels[list.IndexOf(snap)]}.");
        if (origGuid != null && target.GptId == origGuid)
        {
            Ui.Warn("This is the disk of the original PC. Everything on it now (including anything newer than the chosen backup) is replaced.");
            if (Ui.Ask("Type ORIGINAL to continue with this disk, or anything else to stop") != "ORIGINAL") throw new Back();
        }
        if (Ui.Ask($"To erase disk {target.Number}, type its number ({target.Number})") != target.Number.ToString())
        {
            Ui.Text("Not confirmed: nothing was changed."); throw new Back();
        }
        Log($"confirmed: erase disk {target.Number} {target.Model} {target.SizeText}");

        // 7 restore
        Ui.Step(7, Steps, "Putting the PC back");
        var w = FreeLetter("WVUTRQ"); var s = FreeLetter("SPON", w);
        var parts = layout["partitions"]!.AsArray();
        long efiMb = Math.Max(260, (parts.FirstOrDefault(p => (p!["gpt_type"]?.GetValue<string>() ?? "").Contains("c12a7328", StringComparison.OrdinalIgnoreCase))?["size"]?.GetValue<long>() ?? 0) >> 20);
        var rec = parts.FirstOrDefault(p => (p!["gpt_type"]?.GetValue<string>() ?? "").Contains("de94bba4", StringComparison.OrdinalIgnoreCase));
        long recMb = rec == null ? 0 : Math.Max(1024, rec["size"]!.GetValue<long>() >> 20);
        var script = new StringBuilder();
        script.AppendLine($"select disk {target.Number}").AppendLine("clean").AppendLine("convert gpt")
              .AppendLine($"create partition efi size={efiMb}").AppendLine("format quick fs=fat32 label=\"System\"").AppendLine($"assign letter={s}")
              .AppendLine("create partition msr size=16")
              .AppendLine("create partition primary");
        if (recMb > 0) script.AppendLine($"shrink minimum={recMb}");
        script.AppendLine("format quick fs=ntfs label=\"Windows\"").AppendLine($"assign letter={w}");
        if (recMb > 0)
            script.AppendLine("create partition primary").AppendLine("format quick fs=ntfs label=\"Recovery\"")
                  .AppendLine("set id=\"de94bba4-06d1-4d40-a16a-bfd50179d6ac\"").AppendLine("gpt attributes=0x8000000000000001");
        script.AppendLine("exit");
        Ui.Busy($"Creating the partitions on disk {target.Number}");
        var dp = Path.Combine(Path.GetTempPath(), "oc-diskpart.txt");
        File.WriteAllText(dp, script.ToString());
        var (dc, dout) = Exec("diskpart", $"/s \"{dp}\"");
        Ui.Done();
        Log("diskpart:\n" + script + dout);
        if (dc != 0 || !Directory.Exists(w + ":\\")) throw new Exception("The disk could not be prepared (diskpart). Details are in the log on the stick.");
        Ui.Ok("Partitions created.");

        Ui.Text("Copying Windows, programs, settings and files from the box. This takes a while; the PC can stay unattended.");
        var t0 = DateTime.Now;
        var res = RunRestic(repo, key, line =>
        {
            try
            {
                var n = JsonNode.Parse(line);
                if (n?["message_type"]?.GetValue<string>() != "status") return;
                var pct = (n["percent_done"]?.GetValue<double>() ?? 0) * 100;
                var left = n["seconds_remaining"]?.GetValue<long>() ?? 0;
                Ui.Progress(pct, $"{Human(n["bytes_restored"]?.GetValue<long>() ?? 0)} of {Human(n["total_bytes"]?.GetValue<long>() ?? 0)}" + (left > 0 ? $", about {Eta(left)} left" : ""));
            }
            catch { }
        }, "restore", $"{snapId}:/{winLetter}", "--target", w + ":\\", "--no-lock", "--json");
        Ui.ProgressEnd();
        Log($"restore exit {res.code} after {DateTime.Now - t0}: {Last(res.err)}");
        if (!File.Exists($@"{w}:\Windows\System32\winload.efi") && !File.Exists($@"{w}:\Windows\System32\ntoskrnl.exe"))
            throw new Exception("Windows was not restored completely: " + Last(res.err));
        if (res.code != 0) Ui.Warn("A few items could not be restored (see the log on the stick); Windows itself is there.");
        Ui.Ok("Windows and your files are back on the disk.");

        // 8 bootable
        Ui.Step(8, Steps, "Make it start");
        Ui.Busy("Writing the start-up files");
        var (bc, bout) = Exec("bcdboot", $@"{w}:\Windows /s {s}: /f UEFI");
        Ui.Done();
        Log("bcdboot: " + bout);
        if (bc != 0) throw new Exception("The start-up files could not be written (bcdboot): " + bout.Trim());
        File.WriteAllText(dp, $"select volume {w}\nremove letter={w}\nselect volume {s}\nremove letter={s}\nexit\n");
        Exec("diskpart", $"/s \"{dp}\"");
        Ui.Ok("Done. The PC is back.");
        Ui.Text("Remove the recovery stick. After the restart Windows starts as it was on that day; on different hardware it may install drivers first and restart once more.");
        Ui.Text("Then open OpenCapsule Backup on that PC: backups continue by themselves.");
        Log("finished");
        Ui.Pause("Press Enter to restart");
        Process.Start("wpeutil", "reboot");
    }

    // ---------- helpers ----------
    static (int code, string output, string err) RunRestic(string repo, string key, Action<string>? onLine, params string[] args)
    {
        var psi = new ProcessStartInfo(Restic) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        foreach (var a in args) psi.ArgumentList.Add(a);
        psi.ArgumentList.Add("--no-cache");
        psi.Environment["RESTIC_REPOSITORY"] = repo;
        psi.Environment["RESTIC_PASSWORD"] = key;
        psi.Environment["RESTIC_PROGRESS_FPS"] = "1";
        using var p = Process.Start(psi)!;
        var err = new StringBuilder();
        p.ErrorDataReceived += (_, e) => { if (e.Data != null) lock (err) err.AppendLine(e.Data); };
        p.BeginErrorReadLine();
        var outp = new StringBuilder();
        string? l;
        while ((l = p.StandardOutput.ReadLine()) != null) { if (onLine != null) onLine(l); else outp.AppendLine(l); }
        p.WaitForExit();
        return (p.ExitCode, outp.ToString(), err.ToString());
    }

    static (int, string) Exec(string exe, string args)
    {
        var psi = new ProcessStartInfo(exe, args) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
        using var p = Process.Start(psi)!;
        var o = p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
        p.WaitForExit();
        return (p.ExitCode, o);
    }

    static string? WaitForNetwork()
    {
        Ui.Busy("Waiting for the network (up to one minute)");
        for (int i = 0; i < 30; i++)
        {
            var a = NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                .SelectMany(n => n.GetIPProperties().UnicastAddresses).Select(u => u.Address)
                .Where(x => x.AddressFamily == AddressFamily.InterNetwork).Select(x => x.ToString()).ToList();
            var good = a.FirstOrDefault(x => !x.StartsWith("169.254."));
            if (good != null || (i > 20 && a.Count > 0)) { Ui.Done(); return good ?? a[0]; }
            Thread.Sleep(2000);
        }
        Ui.Done();
        return null;
    }

    static void ManualAddress()
    {
        var nic = NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.NetworkInterfaceType == NetworkInterfaceType.Ethernet && n.OperationalStatus == OperationalStatus.Up)
                  ?? NetworkInterface.GetAllNetworkInterfaces().FirstOrDefault(n => n.NetworkInterfaceType == NetworkInterfaceType.Ethernet);
        if (nic == null) { Ui.Error("No network adapter found. This PC may need a network driver that Windows PE does not have."); return; }
        var addr = Ui.Ask("Address for this PC", "192.168.254.2");
        var (c, o) = Exec("netsh", $"interface ip set address name=\"{nic.Name}\" static {addr} 255.255.255.0");
        if (c == 0) Ui.Ok($"Address {addr} set."); else Ui.Error("Could not set the address: " + o.Trim());
        Thread.Sleep(3000);
    }

    /// <summary>The drive letter of this recovery stick (the one with OpenCapsule\restic.exe), or null.</summary>
    static string? FindStick()
    {
        foreach (var d in DriveInfo.GetDrives())
            try { if (d.IsReady && File.Exists(Path.Combine(d.RootDirectory.FullName, @"OpenCapsule\restic.exe"))) return d.RootDirectory.FullName; } catch { }
        return null;
    }

    static int DiskOf(string root)
    {
        try
        {
            var (c, o) = Exec("cmd", $"/c echo select volume {root[0]} > \"%TEMP%\\oc-v.txt\" && echo detail volume >> \"%TEMP%\\oc-v.txt\" && diskpart /s \"%TEMP%\\oc-v.txt\"");
            var line = o.Split('\n').FirstOrDefault(l => l.TrimStart().StartsWith("* Disk") || l.Contains("* Disk "));
            var num = new string((line ?? "").SkipWhile(ch => !char.IsDigit(ch)).TakeWhile(char.IsDigit).ToArray());
            return int.TryParse(num, out var n) ? n : -1;
        }
        catch { return -1; }
    }

    static string FreeLetter(string prefer, string? not = null)
    {
        var used = DriveInfo.GetDrives().Select(d => d.Name[0]).ToHashSet();
        foreach (var c in prefer) if (!used.Contains(c) && c.ToString() != not) return c.ToString();
        throw new Exception("No free drive letter.");
    }

    static int FirmwareType()
    {
        try { return (int)(Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control")?.GetValue("PEFirmwareType") ?? 2); } catch { return 2; }
    }

    static void Log(string s) { if (_log != "") try { File.AppendAllText(_log, $"{DateTime.Now:HH:mm:ss} {s}{Environment.NewLine}"); } catch { } }
    static string Last(string err) { var l = err.Split('\n').Select(x => x.Trim()).Where(x => x != "").ToList(); return l.Count == 0 ? "" : string.Join(" ", l.TakeLast(2)); }
    static string Human(long b) => b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : $"{b / (double)(1 << 20):0} MB";
    static string Eta(long s) => s >= 3600 ? $"{s / 3600} h {s % 3600 / 60} min" : $"{Math.Max(1, s / 60)} min";
}

/// <summary>Console look: a header with the step, plain text, coloured results, numbered choices.</summary>
static class Ui
{
    public static void Banner()
    {
        Console.Clear();
        Console.BackgroundColor = ConsoleColor.DarkCyan; Console.ForegroundColor = ConsoleColor.White;
        var w = Math.Max(40, Math.Min(Console.WindowWidth, 100) - 1);
        Console.WriteLine(new string(' ', w));
        Console.WriteLine("  OpenCapsule Recovery".PadRight(w));
        Console.WriteLine("  Put a whole PC back from your OpenCapsule box".PadRight(w));
        Console.WriteLine(new string(' ', w));
        Console.ResetColor(); Console.WriteLine();
    }
    public static void Step(int n, int of, string title)
    {
        Console.WriteLine();
        Console.ForegroundColor = ConsoleColor.Cyan; Console.WriteLine($"  Step {n} of {of}: {title}");
        Console.ForegroundColor = ConsoleColor.DarkCyan; Console.WriteLine("  " + new string('-', 60)); Console.ResetColor();
    }
    public static void Text(string s) { foreach (var l in Wrap(s)) Console.WriteLine("  " + l); }
    public static void Ok(string s) { Console.ForegroundColor = ConsoleColor.Green; Console.WriteLine("  OK  " + s); Console.ResetColor(); }
    public static void Warn(string s) { Console.ForegroundColor = ConsoleColor.Yellow; foreach (var l in Wrap("!  " + s)) Console.WriteLine("  " + l); Console.ResetColor(); }
    public static void Error(string s) { Console.ForegroundColor = ConsoleColor.Red; foreach (var l in Wrap("Problem: " + s)) Console.WriteLine("  " + l); Console.ResetColor(); }
    public static void Busy(string s) { Console.Write("  " + s + " ... "); }
    public static void Done() { Console.WriteLine("done"); }
    public static void Pause(string s) { Console.Write("\n  " + s + " "); Console.ReadLine(); }
    public static string Ask(string q, string? def = null)
    {
        while (true)
        {
            Console.Write($"  {q}{(def != null ? $" [{def}]" : "")}: ");
            var a = (Console.ReadLine() ?? "").Trim();
            if (a == "" && def != null) return def;
            if (a != "") return a;
        }
    }
    public static string Secret(string q)
    {
        Console.Write($"  {q}: ");
        var sb = new StringBuilder();
        while (true)
        {
            var k = Console.ReadKey(true);
            if (k.Key == ConsoleKey.Enter) { Console.WriteLine(); if (sb.Length > 0) return sb.ToString(); Console.Write($"  {q}: "); continue; }
            if (k.Key == ConsoleKey.Backspace) { if (sb.Length > 0) { sb.Length--; Console.Write("\b \b"); } continue; }
            if (!char.IsControl(k.KeyChar)) { sb.Append(k.KeyChar); Console.Write('*'); }
        }
    }
    public static bool YesNo(string q, bool def)
    {
        var a = Ask(q + (def ? " (Y/n)" : " (y/N)"), def ? "y" : "n").ToLowerInvariant();
        return a.StartsWith('y');
    }
    public static int Choose(string title, List<string> items)
    {
        Console.WriteLine("  " + title);
        for (int i = 0; i < items.Count; i++) Console.WriteLine($"    {i + 1}. {items[i]}");
        while (true)
        {
            var a = Ask($"Choose 1 to {items.Count}");
            if (int.TryParse(a, out var n) && n >= 1 && n <= items.Count) return n - 1;
        }
    }
    static int _lastLen;
    public static void Progress(double pct, string text)
    {
        int width = 30, fill = (int)Math.Round(width * Math.Clamp(pct, 0, 100) / 100);
        var line = $"  [{new string('#', fill)}{new string('.', width - fill)}] {pct,5:0.0}%  {text}";
        Console.Write("\r" + line.PadRight(_lastLen)); _lastLen = line.Length;
    }
    public static void ProgressEnd() { Console.WriteLine(); _lastLen = 0; }
    static IEnumerable<string> Wrap(string s)
    {
        int w = Math.Max(40, Math.Min(Console.WindowWidth, 100) - 4);
        var line = new StringBuilder();
        foreach (var word in s.Split(' '))
        {
            if (line.Length + word.Length + 1 > w) { yield return line.ToString(); line.Clear(); }
            if (line.Length > 0) line.Append(' ');
            line.Append(word);
        }
        if (line.Length > 0) yield return line.ToString();
    }
}
