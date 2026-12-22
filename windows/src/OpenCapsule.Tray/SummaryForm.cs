using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>"What will be backed up" (BUG-001): before the first backup, the total size and the biggest
/// folders, each with a tick box to leave it out. Also reachable later from Settings.</summary>
sealed class SummaryForm : Form
{
    readonly Label _total = new() { AutoSize = true, Font = new Font("Segoe UI Semibold", 15f), ForeColor = Color.FromArgb(32, 33, 36), Margin = new Padding(0, 0, 0, 4) };
    readonly Label _sub = Ui.Hint("");
    readonly ListView _list = new() { View = View.Details, CheckBoxes = true, FullRowSelect = true, HeaderStyle = ColumnHeaderStyle.Nonclickable, Height = 360, Dock = DockStyle.Fill };
    readonly Button _start = Ui.Primary("Start first backup");
    readonly Button _later = Ui.Secondary("Not now");
    readonly Label _status;
    readonly ProgressBar _busy;
    readonly System.Windows.Forms.Timer _poll = new() { Interval = 1000 };
    readonly bool _first;
    long _bytes;

    public SummaryForm(bool firstBackup)
    {
        _first = firstBackup;
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup: what will be backed up", new Size(900, 720), new Size(620, 480));
        var (bar, status, buttons, busy) = Ui.Footer();
        _status = status; _busy = busy;
        if (!firstBackup) _start.Text = "Leave out ticked folders";
        buttons.Controls.Add(_start); buttons.Controls.Add(_later);
        CancelButton = _later;
        _start.Enabled = false;

        var t = Ui.Body();
        Ui.AddSection(t, "Size of your backup", "Adding up the folders you chose, without what is already left out (caches, temporary files, emulator and virtual machine disks). Only names and sizes are read.");
        t.Controls.Add(_total); t.Controls.Add(_sub);
        Ui.AddSection(t, "Biggest folders", "Tick a folder to leave it out of every backup. You can change this later in Settings, Leave out.");
        Ui.Columns(_list, ("Leave out / folder", 560, HorizontalAlignment.Left), ("Size", 120, HorizontalAlignment.Right), ("Share", 90, HorizontalAlignment.Right));
        _list.AccessibleName = "Biggest folders";
        t.Controls.Add(_list);
        Ui.WrapLabels(t);
        Controls.Add(t); Controls.Add(bar);
        Controls.Add(Ui.Header("What will be backed up", firstBackup ? "Check this before the first backup: it is the one that takes long." : "The biggest folders in your backup."));
        ResumeLayout(true);

        _list.ItemChecked += (_, _) => UpdateTotal();
        _later.Click += (_, _) => Close();
        _start.Click += async (_, _) => await Apply();
        _poll.Tick += (_, _) => Poll();
        Shown += (_, _) => { try { Pipe.Call("estimate-start"); } catch { Fail(); return; } _busy.Visible = true; _status.Text = "Adding up sizes ..."; _poll.Start(); };
        FormClosed += (_, _) => _poll.Stop();
        Resize += (_, _) => Ui.FillColumn(_list, 0);
    }

    void Fail() { _status.ForeColor = Ui.Error; _status.Text = "The backup service is not running."; }

    void Poll()
    {
        JsonNode r;
        try { r = Pipe.Call("estimate"); } catch { Fail(); _poll.Stop(); return; }
        _bytes = r["bytes"]!.GetValue<long>();
        var files = r["files"]!.GetValue<long>();
        var skipped = r["skipped_bytes"]!.GetValue<long>();
        var done = r["done"]!.GetValue<bool>();
        _sub.Text = $"{files:N0} files" + (skipped > 0 ? $"; {StatusForm.Human(skipped)} already left out by the default rules" : "")
                  + (done ? "" : $"\nNow: {r["current"]?.GetValue<string>()}");
        if (!done) { _total.Text = $"{StatusForm.Human(_bytes)} so far ..."; return; }
        _poll.Stop(); _busy.Visible = false;
        _list.BeginUpdate(); _list.Items.Clear();
        foreach (var f in r["biggest"]!.AsArray())
        {
            var b = f!["bytes"]!.GetValue<long>();
            var it = new ListViewItem(f["path"]!.GetValue<string>()) { Tag = b };
            it.SubItems.Add(StatusForm.Human(b));
            it.SubItems.Add(_bytes > 0 ? $"{100.0 * b / _bytes:0}%" : "");
            _list.Items.Add(it);
        }
        _list.EndUpdate();
        Ui.FillColumn(_list, 0);
        UpdateTotal();
        _start.Enabled = true;
        _status.ForeColor = Ui.Ok; _status.Text = "Ready.";
    }

    void UpdateTotal()
    {
        var left = _list.CheckedItems.Cast<ListViewItem>().Sum(i => (long)i.Tag!);
        _total.Text = left > 0 ? $"{StatusForm.Human(_bytes - left)} to back up ({StatusForm.Human(left)} left out)" : $"{StatusForm.Human(_bytes)} to back up";
    }

    async Task Apply()
    {
        _start.Enabled = false; _busy.Visible = true; _status.ForeColor = Color.Black; _status.Text = "Saving ...";
        var leaveOut = _list.CheckedItems.Cast<ListViewItem>().Select(i => i.Text).ToList();
        try
        {
            await Task.Run(() =>
            {
                if (leaveOut.Count > 0)
                {
                    var s = Pipe.Call("settings")["settings"]!;
                    var ex = s["Excludes"]!.AsArray().Select(x => x!.GetValue<string>()).ToList();
                    foreach (var p in leaveOut) if (!ex.Contains(p, StringComparer.OrdinalIgnoreCase)) ex.Add(p);
                    var r = Pipe.Call("set", new JsonObject { ["excludes"] = new JsonArray(ex.Select(x => (JsonNode)x!).ToArray()) });
                    if (r["ok"]?.GetValue<bool>() != true) throw new Exception(r["error"]?.GetValue<string>());
                }
                if (_first) Pipe.Call("first-ok");
            });
            Close();
        }
        catch (Exception ex) { _busy.Visible = false; _start.Enabled = true; _status.ForeColor = Ui.Error; _status.Text = "Could not save: " + ex.Message; }
    }
}
