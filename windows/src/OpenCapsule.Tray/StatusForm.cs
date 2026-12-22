using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>Main window (double-click on the tray icon): says in plain words what the app is doing right now,
/// how far it is and how long it will take, what is backed up and where, and the recent backups.
/// Refreshes every second; no administrator rights needed.</summary>
sealed class StatusForm : Form
{
    readonly Label _headline = new() { AutoSize = true, Font = new Font("Segoe UI Semibold", 17f), Margin = new Padding(0, 4, 0, 2) };
    readonly Label _sub = new() { AutoSize = true, ForeColor = Ui.Muted, Margin = new Padding(0, 0, 0, 10) };
    readonly PictureBox _dot = new() { Width = 48, Height = 48, SizeMode = PictureBoxSizeMode.Zoom, Margin = new Padding(0, 2, 14, 0) };
    string _dotKey = "";
    readonly Panel _progressPanel = new() { Height = 170, Anchor = AnchorStyles.Left | AnchorStyles.Right, Margin = new Padding(0, 0, 0, 8) };
    readonly ProgressBar _bar = new() { Height = 22, Dock = DockStyle.Top, Maximum = 1000 };
    readonly Label _step = new() { Dock = DockStyle.Top, Height = 30, Font = new Font("Segoe UI Semibold", 11f), Padding = new Padding(0, 6, 0, 0) };
    readonly Label _amount = new() { Dock = DockStyle.Top, Height = 26 };
    readonly Label _eta = new() { Dock = DockStyle.Top, Height = 26 };
    readonly Label _file = new() { Dock = DockStyle.Top, Height = 26, ForeColor = Ui.Muted, AutoEllipsis = true };
    readonly Label _steps = new() { Dock = DockStyle.Top, Height = 30, ForeColor = Ui.Muted, Font = Ui.Small, Padding = new Padding(0, 8, 0, 0) };
    readonly Label _last = new(), _next = new(), _what = new(), _where = new(), _wp = new();
    readonly Button _nowWp = Ui.Secondary("Back up whole PC now");
    readonly Panel _filesPanel = new() { Height = 300, Anchor = AnchorStyles.Left | AnchorStyles.Right, Margin = new Padding(0, 0, 0, 8) };
    readonly Label _counts = new() { Dock = DockStyle.Top, Height = 30, Font = new Font("Segoe UI Semibold", 10f), Padding = new Padding(0, 4, 0, 0) };
    readonly ListView _files = new() { View = View.Details, FullRowSelect = true, HeaderStyle = ColumnHeaderStyle.Nonclickable, Dock = DockStyle.Fill, ShowItemToolTips = true };
    string _filesTop = "";
    readonly ListView _hist = new() { View = View.Details, FullRowSelect = true, HeaderStyle = ColumnHeaderStyle.Nonclickable, Height = 220, Anchor = AnchorStyles.Left | AnchorStyles.Right };
    readonly Button _now = Ui.Primary("Back up now");
    readonly Button _stop = Ui.Secondary("Stop backup");
    readonly Button _restore = Ui.Secondary("Browse and restore...");
    readonly Button _settings = Ui.Secondary("Settings...");
    readonly Label _status;
    readonly System.Windows.Forms.Timer _timer = new() { Interval = 1000 };
    DateTime _histAt = DateTime.MinValue;
    string _prevState = "";

    public StatusForm()
    {
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup", new Size(860, 780), new Size(600, 560));
        var (bar, status, buttons, _) = Ui.Footer();
        _status = status;
        buttons.Controls.Add(_now); buttons.Controls.Add(_stop); buttons.Controls.Add(_nowWp); buttons.Controls.Add(_settings); buttons.Controls.Add(_restore);
        _stop.Visible = false;

        var t = Ui.Body();
        var head = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 8, 0, 0) };
        head.Controls.Add(_dot); head.Controls.Add(_headline);
        t.Controls.Add(head);
        t.Controls.Add(_sub);
        t.Controls.Add(_boxLine);
        _progressPanel.Controls.AddRange(new Control[] { _steps, _file, _eta, _amount, _step, _bar });
        t.Controls.Add(_progressPanel);

        var filesTitle = new Label { Text = "Files in this backup", Font = Ui.Section, AutoSize = true, Margin = new Padding(0, 10, 0, 2), ForeColor = Color.FromArgb(20, 40, 40) };
        t.Controls.Add(filesTitle);
        Ui.Columns(_files, ("Time", 90, HorizontalAlignment.Left), ("What", 90, HorizontalAlignment.Left), ("File", 420, HorizontalAlignment.Left), ("Size", 100, HorizontalAlignment.Right));
        _files.AccessibleName = "Files saved in this backup, newest first";
        _filesPanel.Controls.Add(_files); _filesPanel.Controls.Add(_counts);
        t.Controls.Add(_filesPanel);
        _filesPanel.VisibleChanged += (_, _) => filesTitle.Visible = _filesPanel.Visible;
        _files.Resize += (_, _) => Ui.FillColumn(_files, 2);

        Ui.AddSection(t, "Overview");
        var facts = new TableLayoutPanel { ColumnCount = 2, AutoSize = true, Anchor = AnchorStyles.Left | AnchorStyles.Right, Margin = new Padding(0, 4, 0, 4) };
        facts.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); facts.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        void Fact(string name, Label v)
        {
            facts.Controls.Add(new Label { Text = name, AutoSize = true, ForeColor = Ui.Muted, Margin = new Padding(0, 4, 20, 4) });
            v.AutoSize = true; v.Margin = new Padding(0, 4, 0, 4); facts.Controls.Add(v);
        }
        Fact("Last backup", _last); Fact("Next backup", _next); Fact("What is backed up", _what); Fact("Whole PC", _wp); Fact("Saved on", _where);
        t.Controls.Add(facts);

        Ui.AddSection(t, "Recent backups");
        Ui.Columns(_hist, ("When", 200, HorizontalAlignment.Left), ("Result", 180, HorizontalAlignment.Left), ("New / changed files", 170, HorizontalAlignment.Left), ("Sent to the box", 150, HorizontalAlignment.Left));
        _hist.AccessibleName = "Recent backups";
        t.Controls.Add(_hist);
        t.Controls.Add(Ui.Hint("Only new and changed parts of files are sent; unchanged files are linked to the earlier backup. Every backup can be restored on its own."));

        Controls.Add(t); Controls.Add(bar);
        Ui.WrapLabels(t);
        ResumeLayout(true);
        _hist.Resize += (_, _) => Ui.FillColumn(_hist, 3);

        _now.Click += (_, _) => { if (!_lastConfigured) Program.OpenElevated("--setup"); else if (_needsFirstOk) Program.OpenElevated("--summary"); else Send("backup-now"); };
        _stop.Click += (_, _) => Send("cancel");
        _nowWp.Click += (_, _) =>
        {
            try
            {
                var r = Pipe.Call("backup-now", new JsonObject { ["wholepc"] = true });
                var ok = r["ok"]?.GetValue<bool>() == true;
                _status.ForeColor = ok ? Ui.Ok : Ui.Error; _status.Text = (ok ? r["message"] : r["error"])?.GetValue<string>() ?? "";
            }
            catch { _status.ForeColor = Ui.Error; _status.Text = "The backup service is not running."; }
        };
        _restore.Click += (_, _) => Program.OpenElevated("--restore");
        _settings.Click += (_, _) => Program.OpenElevated(_lastConfigured ? "--settings" : "--setup");
        _timer.Tick += (_, _) => Refresh2();
        Shown += (_, _) => { Refresh2(); _timer.Start(); };
        FormClosed += (_, _) => _timer.Dispose();
    }

    bool _lastConfigured;
    int _tick;

    void Send(string cmd)
    {
        try
        {
            var r = Pipe.Call(cmd);
            var ok = r["ok"]?.GetValue<bool>() == true;
            _status.ForeColor = ok ? Ui.Ok : Ui.Error;
            _status.Text = (ok ? r["message"] : r["error"])?.GetValue<string>() ?? "";
        }
        catch { _status.ForeColor = Ui.Error; _status.Text = "The backup service is not running."; }
        Refresh2();
    }

    bool _needsFirstOk;
    readonly Label _boxLine = new() { AutoSize = true, ForeColor = Color.FromArgb(70, 76, 82), Font = new Font("Segoe UI", 9.5f), Margin = new Padding(0, 4, 0, 0) };

    /// <summary>Which box this PC backs up to, always visible (BUG-001): name, address, user, connected or not.</summary>
    internal static string BoxLine(Status? st)
    {
        if (st == null || !st.Configured) return "Not connected to a box yet";
        var name = st.BoxName != "" ? st.BoxName : "OpenCapsule";
        var conn = st.BoxConnected switch { true => "connected", false => "not reachable", _ => "checking" };
        return $"Box: {name} ({st.BoxHost})  ·  user {st.User}  ·  {conn}";
    }

    void Refresh2()
    {
        Status? st;
        try { st = Pipe.Get<Status>(Pipe.Call("status", null, 1500), "status"); } catch { st = null; }
        var state = st?.State ?? "no-service";
        _lastConfigured = st?.Configured == true;
        _needsFirstOk = st?.NeedsFirstBackupOk == true;
        _boxLine.Text = BoxLine(st);
        var running = state == "backing-up";
        _progressPanel.Visible = running;
        _now.Visible = !running; _stop.Visible = running;
        _nowWp.Visible = !running && st?.WholePc == true;
        _now.Enabled = st != null && state != "restoring";
        _now.Text = st?.Configured == false ? "Set up backups" : st?.NeedsFirstBackupOk == true ? "Review and start first backup" : "Back up now";

        (string head, string sub, Color col) = state switch
        {
            "backing-up" when st!.Kind == "wholepc" => ("Backing up the whole PC", "Windows, programs, settings and files. You can keep working; it runs quietly in the background.", Ui.Accent),
            "backing-up" => ("Backing up now", "You can keep working. The backup runs quietly in the background.", Ui.Accent),
            "restoring" => ("Restoring files", st!.Message, Ui.Accent),
            "problem" => ("The last backup did not work", (st!.Message ?? "") + " It is tried again automatically in a few minutes.", Ui.Error),
            "waiting" => ("Waiting for your box", "The connection to the box was lost. The backup continues by itself as soon as the box is back on the network; nothing is lost.", Color.Gray),
            "paused" => ("Backups are paused", "Nothing is backed up until you resume (tray icon menu).", Color.Gray),
            "idle" when st!.NeedsFirstBackupOk => ("Ready for the first backup", "Check the size and the biggest folders first, then start it. Choose Review and start first backup.", Ui.Accent),
            "not-set-up" => ("Not set up yet", "Choose Set up backups to connect this PC to your box.", Color.Gray),
            "no-service" => ("The backup service is not running", "Restart the PC. If this stays, reinstall OpenCapsule Backup.", Ui.Error),
            _ => (st?.LastBackup != null ? "Your PC is backed up" : "Waiting for the first backup",
                  st?.LastBackup is DateTime lb ? $"Last backup {Friendly(lb)}. {st.Message}" : "The first backup starts within a minute.", Ui.Ok),
        };
        _headline.Text = head; _sub.Text = sub; _headline.ForeColor = Color.FromArgb(20, 40, 40);
        var dk = state is "backing-up" or "restoring" ? state + (_tick++ % Brand.Frames) : state;
        if (dk != _dotKey) { _dotKey = dk; var old = _dot.Image; _dot.Image = TrayApp.Draw(state == "idle" && st?.LastBackup == null ? "not-set-up" : state, _tick, 96); old?.Dispose(); }
        Text = running ? $"OpenCapsule Backup: {st!.Percent:0}%" : "OpenCapsule Backup";

        if (running)
        {
            var p = st!.Phase;
            _bar.Style = p == "sending" ? ProgressBarStyle.Continuous : ProgressBarStyle.Marquee;
            if (p == "sending") _bar.Value = (int)Math.Clamp(st.Percent * 10, 0, 1000);
            _step.Text = p switch
            {
                "connecting" => "Step 1 of 4: connecting to the box",
                "layout" => "Step 1 of 4: reading the layout of the Windows disk",
                "snapshot" => "Step 2 of 4: freezing a snapshot of the disk",
                "scanning" => "Step 3 of 4: looking for new and changed files",
                "sending" => $"Step 3 of 4: saving to the box, {st.Percent:0}% done",
                "tidying" => "Step 4 of 4: tidying up old backups",
                _ => "Working ...",
            };
            _amount.Text = st.BytesTotal > 0
                ? $"{Human(st.BytesDone)} of {Human(st.BytesTotal)} checked, {st.FilesDone:N0} of {st.FilesTotal:N0} files"
                : st.Message;
            var elapsed = st.Started is DateTime s ? DateTime.Now - s : TimeSpan.Zero;
            _eta.Text = st.SecondsLeft > 0 ? $"About {Eta(st.SecondsLeft)} left (running for {Eta((long)elapsed.TotalSeconds)})"
                      : $"Running for {Eta((long)elapsed.TotalSeconds)}. Time left is shown once the size is known.";
            _file.Text = st.CurrentFile != "" ? "Now: " + (st.CurrentFile.StartsWith('/') ? Restic.ToWindowsPath(st.CurrentFile) : st.CurrentFile) : "";
            _steps.Text = "1 connect  >  2 snapshot  >  3 save new and changed files  >  4 tidy up";
            if (st.BytesPerSecond > 0) _steps.Text = $"Speed {Human((long)st.BytesPerSecond)}/s     " + _steps.Text;
            _counts.Text = $"{st.NewSoFar:N0} new   {st.ChangedSoFar:N0} changed   {st.UnchangedSoFar:N0} unchanged (not sent again)";
            var top = st.Recent.Count > 0 ? st.Recent[0].Path + st.Recent[0].Time.Ticks : "";
            if (top != _filesTop)
            {
                _filesTop = top;
                _files.BeginUpdate(); _files.Items.Clear();
                foreach (var f in st.Recent)
                    _files.Items.Add(new ListViewItem(new[] { f.Time.ToString("HH:mm:ss"), f.Action == "new" ? "New" : "Changed", f.Path, Human(f.Size) }) { ToolTipText = f.Path });
                if (_files.Items.Count == 0) _files.Items.Add(new ListViewItem(new[] { "", "", "No new or changed files found yet", "" }) { ForeColor = Ui.Muted });
                _files.EndUpdate();
            }
        }
        _filesPanel.Visible = running || _files.Items.Count > 0 && _filesTop != "";

        _last.Text = st?.LastBackup is DateTime d ? $"{Friendly(d)} ({(st.LastResult == "ok" ? "finished" : st.LastResult)})" : "none yet";
        var how = st?.Frequency switch { "hourly" => "every hour", "daily" => "once a day", "weekly" => "once a week", "manual" => "only when you choose Back up now", _ => "" };
        _next.Text = st == null ? "-" : running ? "after this one" : st.NextBackup is DateTime n
            ? (n <= DateTime.Now ? "now" : Friendly2(n)) + (how != "" ? $", then {how}" : "") : st.Configured ? "not scheduled" + (how != "" ? $" ({how})" : "") : "-";
        _wp.Text = st?.WholePc != true ? "off (switch it on in Settings for a recovery USB stick)"
            : (st.LastWholePc is DateTime w ? $"last {Friendly(w)}" : "no whole PC backup yet")
              + (st.NextWholePc is DateTime nw ? (nw <= DateTime.Now ? ", next: now" : $", next {Friendly2(nw)}") : "");
        _what.Text = st?.Paths.Count > 0 ? string.Join(Environment.NewLine, st.Paths) : "-";
        _where.Text = st?.Configured == true ? $"{(st.BoxName != "" ? st.BoxName : "OpenCapsule box")} at {st.BoxHost}" + (st.User != "" ? $", backup user {st.User}" : "") + ". Encrypted on this PC before sending."
            + (st.CheckResult != "" ? $"\n{st.CheckResult}" : "") : "-";

        if (st != null && ((DateTime.Now - _histAt).TotalSeconds > 15 || (_prevState == "backing-up" && state != "backing-up"))) LoadHistory();
        _prevState = state;
    }

    void LoadHistory()
    {
        _histAt = DateTime.Now;
        try
        {
            var h = Pipe.Call("history", null, 3000)["history"]?.AsArray();
            if (h == null) return;
            _hist.BeginUpdate(); _hist.Items.Clear();
            foreach (var e in h.Reverse().Take(50))
            {
                var res = e!["Result"]!.GetValue<string>();
                var it = new ListViewItem(new[]
                {
                    e["End"]!.GetValue<DateTime>().ToString("ddd d MMM  HH:mm"),
                    (e["Kind"]?.GetValue<string>() == "wholepc" ? "Whole PC: " : "") + res switch { "ok" => "Finished", "interrupted" => "Connection lost", "stopped" => "Stopped by you", "failed" => "Failed", _ => res },
                    res == "ok" ? $"{e["FilesNew"]} / {e["FilesChanged"]}" : "",
                    res == "ok" ? Human(e["DataAdded"]!.GetValue<long>()) : "",
                }) { ToolTipText = e["Detail"]?.GetValue<string>() ?? "" };
                if (res is "failed" or "interrupted") it.ForeColor = Ui.Error; else if (res == "stopped") it.ForeColor = Ui.Muted;
                _hist.Items.Add(it);
            }
            if (_hist.Items.Count == 0) _hist.Items.Add(new ListViewItem(new[] { "No backups yet", "", "", "" }) { ForeColor = Ui.Muted });
            _hist.ShowItemToolTips = true;
            _hist.EndUpdate();
        }
        catch { }
    }

    internal static string Human(long b) => b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : b >= 1 << 20 ? $"{b / (double)(1 << 20):0.0} MB" : b >= 1024 ? $"{b / 1024.0:0} KB" : $"{b} bytes";
    static string Eta(long s) => s >= 3600 ? $"{s / 3600} h {s % 3600 / 60} min" : s >= 60 ? $"{s / 60} min" : $"{s} s";
    public static string Friendly(DateTime d)
    {
        var ago = DateTime.Now - d;
        return ago.TotalMinutes < 1 ? "just now" : ago.TotalMinutes < 60 ? $"{ago.TotalMinutes:0} min ago" :
               d.Date == DateTime.Today ? $"today {d:HH:mm}" : d.Date == DateTime.Today.AddDays(-1) ? $"yesterday {d:HH:mm}" : d.ToString("ddd d MMM HH:mm");
    }
    static string Friendly2(DateTime d)
    {
        var in_ = d - DateTime.Now;
        return in_.TotalMinutes < 60 ? $"in {Math.Max(1, in_.TotalMinutes):0} min, at {d:HH:mm}" : d.Date == DateTime.Today ? $"today {d:HH:mm}" : d.ToString("ddd d MMM HH:mm");
    }
}
