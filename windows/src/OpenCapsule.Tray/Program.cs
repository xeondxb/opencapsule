using System.Diagnostics;
using System.Security.Principal;

namespace OpenCapsule.Tray;

static class Program
{
    /// <summary>OpenCapsuleBackup.exe            tray icon (started at sign-in)
    /// OpenCapsuleBackup.exe --status        main window on its own
    /// OpenCapsuleBackup.exe --setup|--restore|--settings   windows that need administrator rights
    /// (started elevated from the tray menu, so Windows asks once).</summary>
    /// <summary>Single instance (BUG-001): one app process per Windows session owns the tray icon AND the main
    /// window. A second start (shortcut, installer, double-click, --status) only signals the running one to show its
    /// window, then exits. The admin windows (--setup/--settings/--restore) are single-instance too: a second start
    /// brings the open one to the front.</summary>
    const string TrayMutex = "OpenCapsuleBackupTray", ShowEvent = "OpenCapsuleBackupShowMain";

    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var mode = args.FirstOrDefault() ?? "";
        if (mode == "--make-icon" && args.Length > 1) { Brand.WriteIco(args[1]); return; }   // build helper: writes the app icon
        if (mode == "--make-preview" && args.Length > 1)                                     // design check: every state, 3 sizes
        {
            string[] st = { "idle", "backing-up", "restoring", "problem", "waiting", "paused", "not-set-up" };
            using var sheet = new Bitmap(st.Length * 150 + 20, 320); using var g = Graphics.FromImage(sheet); g.Clear(Color.White);
            for (int i = 0; i < st.Length; i++)
            {
                using (var b = Brand.Draw(st[i], 3, 128)) g.DrawImage(b, 10 + i * 150, 10);
                for (int fr = 0; fr < 4; fr++) using (var b = Brand.Draw(st[i], fr * 2, 32)) g.DrawImage(b, 10 + i * 150 + fr * 34, 270);
                using (var b = Brand.Draw(st[i], 1, 32)) g.DrawImage(b, 10 + i * 150, 160);
                using (var b = Brand.Draw(st[i], 1, 16)) g.DrawImage(b, 60 + i * 150, 168);
                using (var b = Brand.Draw(st[i], 1, 16)) g.DrawImage(b, 90 + i * 150, 168, 48, 48);
                g.DrawString(st[i], new Font("Segoe UI", 10), Brushes.Black, 10 + i * 150, 230);
            }
            sheet.Save(args[1]); return;
        }
        switch (mode)
        {
            case "--setup": RunOnce(mode, () => new SetupForm()); break;
            case "--restore": RunOnce(mode, () => new RestoreForm()); break;
            case "--settings": RunOnce(mode, () => new SettingsForm()); break;
            case "--summary": RunOnce(mode, () => new SummaryForm(firstBackup: true)); break;
            default:   // tray (sign-in), --status (shortcut, installer)
                using (var m = new Mutex(true, TrayMutex, out var first))
                {
                    if (!first)
                    {
                        // already running: ask it to show its main window (only --status or a manual start does)
                        if (mode == "--status" || Environment.UserInteractive)
                            try { using var ev = EventWaitHandle.OpenExisting(ShowEvent); ev.Set(); } catch { }
                        return;
                    }
                    using var show = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEvent);
                    Application.Run(new TrayApp(show, showNow: mode == "--status"));
                }
                break;
        }
    }

    /// <summary>One window per admin mode; a second start activates the first one.</summary>
    static void RunOnce(string mode, Func<Form> make)
    {
        Mutex? m = null; bool first;
        try { m = new Mutex(true, "OpenCapsuleBackup" + mode.TrimStart('-'), out first); }
        catch (UnauthorizedAccessException) { first = false; }   // held by an elevated copy
        using var _ = m;
        if (!first)
        {
            foreach (var p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(Environment.ProcessPath!)))
                if (p.Id != Environment.ProcessId && p.MainWindowHandle != IntPtr.Zero && p.MainWindowTitle.Length > 0 && IsModeWindow(p.MainWindowTitle, mode))
                { try { ShowWindow(p.MainWindowHandle, 9); SetForegroundWindow(p.MainWindowHandle); } catch { } break; }
            return;
        }
        Application.Run(make());
    }

    static bool IsModeWindow(string title, string mode) => mode switch
    {
        "--setup" => title.Contains("set up"), "--restore" => title.Contains("restore", StringComparison.OrdinalIgnoreCase) || title.Contains("Browse"),
        "--settings" => title.Contains("Settings", StringComparison.OrdinalIgnoreCase),
        "--summary" => title.Contains("what will be backed up"), _ => false
    };

    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);

    public static bool IsAdmin() => new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);

    /// <summary>Opens one of the admin windows; Windows shows its permission prompt.</summary>
    public static void OpenElevated(string mode)
    {
        try
        {
            Process.Start(new ProcessStartInfo(Environment.ProcessPath!, mode) { UseShellExecute = true, Verb = IsAdmin() ? "" : "runas" });
        }
        catch (System.ComponentModel.Win32Exception) { /* the user said no at the prompt */ }
    }

    public const string Disclaimer =
        "OpenCapsule Backup is an independent hobby project, not affiliated with or endorsed by Apple or Microsoft. " +
        "NO WARRANTY and NO GUARANTEE of any kind: you use it entirely at your own risk. It does not guarantee that " +
        "your backups work, are complete or can be restored; check your backups and keep other copies of important " +
        "data. If you lose the recovery key, nobody can read your backups, not even you.";
}
