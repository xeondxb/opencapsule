using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>Browse backups by date and restore files or folders. Left: list of backups (newest first).
/// Right: the folders and files of the chosen backup with a path bar. All box reads run in the background
/// with a visible loading state; empty and error states say what to do.</summary>
sealed class RestoreForm : Form
{
    readonly ListBox _dates = new() { Dock = DockStyle.Fill, IntegralHeight = false, BorderStyle = BorderStyle.None, ItemHeight = 28, DrawMode = DrawMode.OwnerDrawFixed };
    readonly ListView _items = new() { Dock = DockStyle.Fill, View = View.Details, CheckBoxes = true, FullRowSelect = true, BorderStyle = BorderStyle.None };
    readonly TextBox _dir = new() { ReadOnly = true, Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Color.White };
    readonly Button _up = Ui.Secondary("Up");
    readonly Label _status;
    readonly ProgressBar _busy;
    readonly Button _orig = Ui.Primary("Restore to original place");
    readonly Button _other = Ui.Secondary("Restore to another folder...");
    List<(string id, DateTime time, List<string> paths)> _snaps = new();
    string? _cur;
    string? _curDir;

    public RestoreForm()
    {
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup: browse and restore", new Size(1120, 740), new Size(760, 480));
        var (bar, status, buttons, busy) = Ui.Footer();
        _status = status; _busy = busy;
        var close = Ui.Secondary("Close"); close.Click += (_, _) => Close(); CancelButton = close;
        buttons.Controls.Add(_orig); buttons.Controls.Add(_other); buttons.Controls.Add(close);

        var split = new SplitContainer { Dock = DockStyle.Fill, SplitterWidth = 6, FixedPanel = FixedPanel.Panel1, BackColor = Color.FromArgb(225, 225, 225) };
        var left = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(16, 12, 8, 8) };
        left.Controls.Add(_dates);
        left.Controls.Add(new Label { Text = "Backups", Font = Ui.Section, Dock = DockStyle.Top, Height = 32 });
        split.Panel1.Controls.Add(left);

        var right = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(12, 12, 16, 8) };
        var pathBar = new Panel { Dock = DockStyle.Top, Height = 40, Padding = new Padding(0, 0, 0, 8) };
        var pathBox = new Panel { Dock = DockStyle.Fill, BorderStyle = BorderStyle.FixedSingle, Padding = new Padding(8, 7, 8, 4), BackColor = Color.White };
        pathBox.Controls.Add(_dir);
        _up.Dock = DockStyle.Left; _up.MinimumSize = new Size(70, 32); _up.Margin = new Padding(0);
        pathBar.Controls.Add(pathBox); pathBar.Controls.Add(new Panel { Dock = DockStyle.Left, Width = 8 }); pathBar.Controls.Add(_up);
        right.Controls.Add(_items); right.Controls.Add(pathBar);
        right.Controls.Add(new Label { Text = "Tick what to restore. Double-click a folder to open it.", Dock = DockStyle.Top, Height = 30, ForeColor = Ui.Muted });
        split.Panel2.Controls.Add(right);

        Controls.Add(split); Controls.Add(bar);
        Controls.Add(Ui.Header("Browse and restore", "Choose a backup on the left, tick files or folders, then restore them."));
        ResumeLayout(true);
        split.SplitterDistance = (int)(300 * DeviceDpi / 96f);

        Ui.Columns(_items, ("Name", 420, HorizontalAlignment.Left), ("Size", 110, HorizontalAlignment.Right), ("Changed", 170, HorizontalAlignment.Left));
        _items.Resize += (_, _) => Ui.FillColumn(_items, 0);
        _items.AccessibleName = "Files and folders in the chosen backup";
        _dates.AccessibleName = "Backups, newest first";
        _dates.DrawItem += (_, e) =>
        {
            if (e.Index < 0) return;
            e.DrawBackground();
            var sel = (e.State & DrawItemState.Selected) != 0;
            using var back = new SolidBrush(sel ? Color.FromArgb(220, 238, 238) : Color.White);
            e.Graphics.FillRectangle(back, e.Bounds);
            TextRenderer.DrawText(e.Graphics, _dates.Items[e.Index].ToString(), _dates.Font, new Rectangle(e.Bounds.X + 6, e.Bounds.Y, e.Bounds.Width - 6, e.Bounds.Height),
                sel ? Color.FromArgb(0, 70, 70) : Color.Black, TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
            e.DrawFocusRectangle();
        };
        _dates.SelectedIndexChanged += async (_, _) => { if (_dates.SelectedIndex >= 0 && _snaps.Count > 0) await ShowDir(_snaps[_snaps.Count - 1 - _dates.SelectedIndex].id, null); };
        _items.ItemActivate += async (_, _) => { if (_items.SelectedItems.Count == 1 && _items.SelectedItems[0].Tag is (string p, "dir")) await ShowDir(_cur!, p); };
        _items.KeyDown += async (_, e) => { if (e.KeyCode == Keys.Back) await GoUp(); };
        _items.ItemChecked += (_, _) => UpdateButtons();
        _up.Click += async (_, _) => await GoUp();
        _orig.Click += async (_, _) => await Restore(null);
        _other.Click += async (_, _) =>
        {
            using var d = new FolderBrowserDialog { Description = "Choose where to put the restored files", UseDescriptionForTitle = true };
            if (d.ShowDialog(this) == DialogResult.OK) await Restore(d.SelectedPath);
        };
        Shown += async (_, _) => await LoadSnapshots();
        UpdateButtons();
    }

    void UpdateButtons()
    {
        var n = _items.CheckedItems.Count;
        _orig.Enabled = _other.Enabled = n > 0;
        _orig.Text = n > 1 ? $"Restore {n} items to original place" : "Restore to original place";
        _up.Enabled = _curDir != null;
    }

    void Busy(bool on, string text = "") { _busy.Visible = on; UseWaitCursor = on; _status.ForeColor = Color.Black; _status.Text = text; }
    void Fail(string text) { _busy.Visible = false; UseWaitCursor = false; _status.ForeColor = Ui.Error; _status.Text = text; }

    async Task<JsonObject?> Call(string cmd, JsonObject? args, int timeout)
    {
        try
        {
            var r = await Task.Run(() => Pipe.Call(cmd, args, timeout));
            if (r["ok"]?.GetValue<bool>() == true) return r;
            Fail(r["error"]?.GetValue<string>() ?? "Something went wrong.");
        }
        catch (Exception ex) { Fail("The backup service did not answer: " + ex.Message); }
        return null;
    }

    async Task LoadSnapshots()
    {
        Busy(true, "Reading the list of backups from the box ...");
        var r = await Call("snapshots", null, 180000);
        if (r == null) return;
        _snaps = r["snapshots"]!.AsArray().Select(n => (n!["id"]!.GetValue<string>(), n["time"]!.GetValue<DateTime>().ToLocalTime(),
            n["paths"]!.AsArray().Select(p => p!.GetValue<string>()).ToList())).ToList();
        _dates.Items.Clear();
        foreach (var s in Enumerable.Reverse(_snaps)) _dates.Items.Add(Label(s.time));
        Busy(false, _snaps.Count == 0 ? "No backups yet. The first backup appears here when it has finished." : $"{_snaps.Count} backups on the box.");
        if (_snaps.Count > 0) _dates.SelectedIndex = 0;
    }

    static string Label(DateTime t) =>
        t.Date == DateTime.Today ? $"Today  {t:HH:mm}" : t.Date == DateTime.Today.AddDays(-1) ? $"Yesterday  {t:HH:mm}" : t.ToString("ddd d MMM yyyy  HH:mm");

    async Task GoUp()
    {
        if (_cur == null || _curDir == null) return;
        var top = _snaps.First(s => s.id == _cur).paths.Any(p => string.Equals(p.TrimEnd('\\'), _curDir.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase));
        await ShowDir(_cur, top ? null : Path.GetDirectoryName(_curDir.TrimEnd('\\')));
    }

    async Task ShowDir(string snap, string? dir)
    {
        _cur = snap; _curDir = dir;
        _items.Items.Clear(); _dir.Text = dir ?? "All backed-up folders";
        if (dir == null)
        {
            foreach (var p in _snaps.First(s => s.id == snap).paths)
                _items.Items.Add(new ListViewItem(new[] { p, "", "" }) { Tag = (p, "dir"), ImageIndex = -1 });
            Busy(false, "Double-click a folder to open it.");
            UpdateButtons(); return;
        }
        Busy(true, "Reading the folder from the box ...");
        var r = await Call("ls", new JsonObject { ["snapshot"] = snap, ["dir"] = dir }, 180000);
        if (r == null || _curDir != dir) return;
        _items.BeginUpdate();
        foreach (var n in r["items"]!.AsArray().OrderBy(n => n!["type"]!.GetValue<string>() != "dir").ThenBy(n => n!["name"]!.GetValue<string>(), StringComparer.OrdinalIgnoreCase))
        {
            var type = n!["type"]!.GetValue<string>();
            var it = new ListViewItem(new[] { (type == "dir" ? "\U0001F4C1  " : "      ") + n["name"]!.GetValue<string>(),
                type == "dir" ? "" : Human(n["size"]!.GetValue<long>()), n["mtime"]!.GetValue<DateTime>().ToLocalTime().ToString("g") })
            { Tag = (n["path"]!.GetValue<string>(), type) };
            _items.Items.Add(it);
        }
        _items.EndUpdate();
        Busy(false, _items.Items.Count == 0 ? "This folder was empty in this backup." : $"{_items.Items.Count} items.");
        UpdateButtons();
    }

    async Task Restore(string? target)
    {
        var items = _items.CheckedItems.Cast<ListViewItem>().Select(i => (((string, string))i.Tag!).Item1).ToList();
        if (items.Count == 0 || _cur == null) return;
        if (target == null && MessageBox.Show(this,
                $"Put back {items.Count} item(s) where they were on {_dates.SelectedItem}?\n\nFiles that exist now with the same name are replaced by the backed-up version. To keep both, choose \"Restore to another folder\" instead.",
                "Restore to original place", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
        _orig.Enabled = _other.Enabled = false;
        Busy(true, $"Restoring {items.Count} item(s) ...");
        var r = await Call("restore", new JsonObject { ["snapshot"] = _cur, ["target"] = target ?? "", ["items"] = new JsonArray(items.Select(i => (JsonNode)i).ToArray()) }, 3600000);
        UpdateButtons();
        if (r == null) { _status.Text = "Restore failed: " + _status.Text; return; }
        _busy.Visible = false; UseWaitCursor = false;
        _status.ForeColor = Ui.Ok; _status.Text = r["message"]?.GetValue<string>() ?? "Restored.";
        foreach (ListViewItem i in _items.CheckedItems) i.Checked = false;
    }

    static string Human(long b) => b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : b >= 1 << 20 ? $"{b / (double)(1 << 20):0.0} MB" : b >= 1024 ? $"{b / 1024.0:0} KB" : $"{b} bytes";
}
