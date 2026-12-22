using System.Drawing.Drawing2D;
using System.Text.Json;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>Tray icon: idle (teal capsule with a tick), backing up (turning sync arrows), problem (red with "!"),
/// paused / not set up (grey). Double-click opens the main window.</summary>
sealed class TrayApp : ApplicationContext
{
    readonly NotifyIcon _icon = new() { Visible = true, Text = "OpenCapsule Backup" };
    readonly System.Windows.Forms.Timer _timer = new() { Interval = 1000 };
    readonly System.Windows.Forms.Timer _anim = new() { Interval = 200 };
    string _iconState = "";
    StatusForm? _main;
    readonly ToolStripMenuItem _last = new("Last backup: -") { Enabled = false };
    readonly ToolStripMenuItem _progress = new("") { Enabled = false, Visible = false };
    readonly ToolStripMenuItem _now = new("Back Up Now");
    readonly ToolStripMenuItem _skip = new("Skip this backup");
    readonly ToolStripMenuItem _pause = new("Pause backups");
    Status? _st;
    string _prevState = "";
    int _frame;
    DateTime _lastReminder = DateTime.MinValue;

    readonly SynchronizationContext _ui;

    public TrayApp(EventWaitHandle showSignal, bool showNow)
    {
        _ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
        // a second start of the app sets this signal: show the one main window instead of opening another
        ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => _ui.Post(_ => ShowMain(), null), null, -1, false);
        if (showNow) _ui.Post(_ => ShowMain(), null);
        var m = new ContextMenuStrip();
        var open = new ToolStripMenuItem("Open OpenCapsule Backup") { Font = new Font(m.Font, FontStyle.Bold) };
        open.Click += (_, _) => ShowMain();
        m.Items.Add(open);
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add(_last);
        m.Items.Add(_progress);
        m.Items.Add(new ToolStripSeparator());
        _now.Click += (_, _) => Call("backup-now");
        _skip.Click += (_, _) => Call("skip");
        _pause.Click += (_, _) => Call("pause");
        m.Items.Add(_now); m.Items.Add(_skip);
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("Browse backups ...", null, (_, _) => Program.OpenElevated("--restore"));
        m.Items.Add("Settings ...", null, (_, _) => Program.OpenElevated(_st?.Configured == true ? "--settings" : "--setup"));
        m.Items.Add(_pause);
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("About and disclaimer", null, (_, _) => MessageBox.Show(Program.Disclaimer, "OpenCapsule Backup 0.1.1"));
        m.Items.Add("Close this icon", null, (_, _) => { _icon.Visible = false; ExitThread(); });
        _icon.ContextMenuStrip = m;
        _icon.DoubleClick += (_, _) => ShowMain();
        _icon.BalloonTipClicked += (_, _) => ShowMain();
        _timer.Tick += (_, _) => Poll();
        // smooth animation while backing up / restoring (5 frames a second), separate from the 1 s status poll
        _anim.Tick += (_, _) => { if (_iconState is "backing-up" or "restoring") _icon.Icon = MakeIcon(_iconState, ++_frame); };
        _anim.Start();
        _timer.Start();
        Poll();
    }

    void Call(string cmd)
    {
        try
        {
            var r = Pipe.Call(cmd);
            var ok = r["ok"]?.GetValue<bool>() == true;
            _icon.ShowBalloonTip(3000, "OpenCapsule Backup", (ok ? r["message"] : r["error"])?.GetValue<string>() ?? "", ok ? ToolTipIcon.Info : ToolTipIcon.Warning);
        }
        catch { NoService(); }
        Poll();
    }

    void ShowMain()
    {
        if (_main == null || _main.IsDisposed) { _main = new StatusForm(); _main.Show(); }
        if (_main.WindowState == FormWindowState.Minimized) _main.WindowState = FormWindowState.Normal;
        _main.Activate();
    }

    void NoService() => _icon.ShowBalloonTip(4000, "OpenCapsule Backup", "The backup service is not running. Reinstall OpenCapsule Backup or start the service.", ToolTipIcon.Error);

    void Poll()
    {
        try { _st = Pipe.Get<Status>(Pipe.Call("status", null, 1500), "status"); }
        catch { _st = null; }
        var st = _st;
        var state = st?.State ?? "no-service";
        _iconState = state;
        if (state is not ("backing-up" or "restoring")) _icon.Icon = MakeIcon(state, _frame);
        var last = st?.LastBackup is DateTime d ? Friendly(d) : "never";
        _last.Text = st == null ? "The backup service is not running" : !st.Configured ? "Not set up yet: open Settings" : $"Last backup: {last}";
        _progress.Visible = state == "backing-up";
        _progress.Text = st == null ? "" : $"Backing up: {st.Percent:0}%" + (st.SecondsLeft > 0 ? $", about {Eta(st.SecondsLeft)} left" : "");
        _now.Enabled = st?.Configured == true && state != "backing-up";
        _skip.Enabled = st?.Configured == true;
        _pause.Text = state == "paused" ? "Resume backups" : "Pause backups";
        var tip = state switch
        {
            "backing-up" => st!.Phase == "sending"
                ? $"Backing up: {st.Percent:0}% done" + (st.SecondsLeft > 0 ? $", about {Eta(st.SecondsLeft)} left" : "") + $"\n{Human(st.BytesDone)} of {Human(st.BytesTotal)}"
                : st.Phase == "tidying" ? "Backing up: tidying up old backups" : "Backing up: preparing (snapshot, looking for changes)",
            "problem" => "Problem: " + st!.Message,
            "waiting" => "Waiting for the box; the backup continues by itself",
            "paused" => "Backups paused",
            "not-set-up" => "Not set up yet",
            "no-service" => "Service not running",
            _ => $"Last backup: {last}",
        };
        // which box, always (BUG-001): "backing up to OpenCapsule (192.168.254.1)" / "Box not found"
        var boxName = st == null || !st.Configured ? "" : (st.BoxName != "" ? st.BoxName : "OpenCapsule") + $" ({st.BoxHost})";
        var boxTip = boxName == "" ? "" : st!.BoxConnected == false && state != "backing-up" ? $"\nBox not found: {boxName}" : (state == "backing-up" ? $"\nTo {boxName}" : $"\nBox {boxName}");
        var full = "OpenCapsule Backup\n" + tip + boxTip;
        _icon.Text = full[..Math.Min(127, full.Length)];
        // notifications on changes
        if (_prevState == "backing-up" && state != "backing-up" && st != null)
            _icon.ShowBalloonTip(5000, st.LastResult == "ok" ? "Backup finished" : st.LastResult == "stopped" ? "Backup stopped" : "Backup did not finish", st.Message,
                st.LastResult == "ok" ? ToolTipIcon.Info : ToolTipIcon.Warning);
        if (st != null && st.Configured && st.LastBackup is DateTime lb && (DateTime.Now - lb).TotalDays >= 7 && (DateTime.Now - _lastReminder).TotalHours > 24)
        {
            _lastReminder = DateTime.Now;
            _icon.ShowBalloonTip(8000, "No backup for a while", $"The last backup was {Friendly(lb)}. Is the box switched on and on the network?", ToolTipIcon.Warning);
        }
        _prevState = state;
    }

    static string Eta(long s) => s >= 3600 ? $"{s / 3600} h {s % 3600 / 60} min" : s >= 60 ? $"{s / 60} min" : $"{s} s";
    static string Human(long b) => b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : b >= 1 << 20 ? $"{b / (double)(1 << 20):0} MB" : $"{b / 1024.0:0} KB";

    static string Friendly(DateTime d)
    {
        var ago = DateTime.Now - d;
        return ago.TotalMinutes < 1 ? "just now" : ago.TotalMinutes < 60 ? $"{ago.TotalMinutes:0} min ago" :
               d.Date == DateTime.Today ? $"today {d:HH:mm}" : d.Date == DateTime.Today.AddDays(-1) ? $"yesterday {d:HH:mm}" : d.ToString("d MMM HH:mm");
    }

    /// <summary>Own design, drawn at 32 px: a rounded square in the state colour with a white symbol.</summary>
    static readonly Dictionary<string, Icon> Icons = new();   // cached: one handle per look, no GDI leak

    internal static Icon MakeIcon(string state, int frame)
    {
        var key = state is "backing-up" or "restoring" ? $"{state}{frame % Brand.Frames}" : state;
        if (Icons.TryGetValue(key, out var cached)) return cached;
        using var bmp = Draw(state, frame, 32);
        return Icons[key] = Icon.FromHandle(bmp.GetHicon());
    }

    /// <summary>The badge at any size (tray icon 32 px, main window 48 px).</summary>
    internal static Bitmap Draw(string state, int frame, int size) => Brand.Draw(state, frame, size);

    protected override void Dispose(bool disposing) { _icon.Dispose(); _timer.Dispose(); base.Dispose(disposing); }
}
