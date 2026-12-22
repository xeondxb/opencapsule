using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>Settings: schedule, folders, exclusions, space, box. Loads in the background; "Save changes"
/// confirms in the footer; closing with unsaved changes asks first.</summary>
sealed class SettingsForm : Form
{
    readonly CheckBox _auto = new() { Text = "Back up automatically", AutoSize = true };
    readonly ComboBox _freq = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 220 };
    readonly CheckBox _batt = new() { Text = "Also back up when this PC runs on battery", AutoSize = true };
    readonly ListBox _paths = new() { Height = 120, IntegralHeight = false, HorizontalScrollbar = true };
    readonly TextBox _excl = new() { Multiline = true, Height = 110, ScrollBars = ScrollBars.Vertical, Font = new Font("Consolas", 10f) };
    readonly NumericUpDown _limit = new() { Maximum = 100000, Width = 120 };
    readonly NumericUpDown _remind = new() { Minimum = 1, Maximum = 90, Width = 120 };
    readonly CheckBox _wholePc = new() { Text = "Back up the whole PC: Windows, programs, settings and all files", AutoSize = true, Font = new Font("Segoe UI Semibold", 10f) };
    readonly ComboBox _wpDays = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 220 };
    readonly Label _box = new() { AutoSize = true, Margin = new Padding(0, 4, 0, 4) };
    readonly Label _errPaths = new() { AutoSize = true, ForeColor = Ui.Error, Visible = false };
    readonly Label _status;
    readonly ProgressBar _busy;
    readonly Button _save = Ui.Primary("Save changes");
    readonly Button _close = Ui.Secondary("Close");
    readonly TableLayoutPanel _body = Ui.Body();
    bool _dirty, _loading = true;
    static readonly string[] Freqs = { "Hourly", "Daily", "Weekly" };

    public SettingsForm()
    {
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup: settings", new Size(820, 820), new Size(560, 520));
        var (bar, status, buttons, busy) = Ui.Footer();
        _status = status; _busy = busy;
        buttons.Controls.Add(_save); buttons.Controls.Add(_close);
        CancelButton = _close;
        var t = _body;

        Ui.AddSection(t, "Schedule");
        t.Controls.Add(_auto);
        _freq.Items.AddRange(new object[] { "Every hour", "Once a day", "Once a week" });
        Ui.AddField(t, "How often", _freq, "Backups that were missed while the PC was off or asleep run as soon as it is back.");
        _freq.Anchor = AnchorStyles.Left;
        t.Controls.Add(_batt);

        Ui.AddSection(t, "What to back up");
        _paths.Anchor = AnchorStyles.Left | AnchorStyles.Right; _paths.AccessibleName = "Folders to back up";
        t.Controls.Add(_paths);
        var pb = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 6, 0, 0) };
        var add = Ui.Secondary("Add folder..."); add.Margin = new Padding(0, 0, 8, 0);
        var rem = Ui.Secondary("Remove selected"); rem.Margin = new Padding(0);
        pb.Controls.Add(add); pb.Controls.Add(rem); t.Controls.Add(pb); t.Controls.Add(_errPaths);
        Ui.AddField(t, "Leave out", _excl, "One pattern per line, for example *.tmp or a folder name such as node_modules. The defaults leave out caches, temporary files, emulator and virtual machine disks, build output and cloud folders.");
        var sizes = Ui.Secondary("Show sizes of the biggest folders..."); sizes.Margin = new Padding(0, 6, 0, 0);
        sizes.Click += (_, _) => { using var sm = new SummaryForm(firstBackup: false); sm.ShowDialog(this); _ = Load2(); };
        t.Controls.Add(sizes);

        Ui.AddSection(t, "Whole PC", "For a new disk or a new PC: the recovery USB stick puts the whole Windows disk back, so the PC starts exactly as it was. Runs in addition to the folder backups, only changed parts are sent.");
        t.Controls.Add(_wholePc);
        _wpDays.Items.AddRange(new object[] { "Every day", "Every 2 days", "Once a week" });
        Ui.AddField(t, "How often", _wpDays, "The first whole PC backup takes long (all of the Windows disk); later ones are quick.");
        _wpDays.Anchor = AnchorStyles.Left;

        Ui.AddSection(t, "Space and reminders");
        Ui.AddField(t, "Space limit for this PC (GB)", _limit, "0 = no limit of its own. The limit set for your user on the box still applies.");
        _limit.Anchor = AnchorStyles.Left;
        Ui.AddField(t, "Remind me when there was no backup for (days)", _remind);
        _remind.Anchor = AnchorStyles.Left;

        Ui.AddSection(t, "Box");
        t.Controls.Add(_box);
        var more = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 6, 0, 0) };
        var change = Ui.Secondary("Change box or user..."); change.Margin = new Padding(0, 0, 8, 0);
        var log = Ui.Secondary("Export log..."); log.Margin = new Padding(0);
        more.Controls.Add(change); more.Controls.Add(log); t.Controls.Add(more);

        Controls.Add(t); Controls.Add(bar); Controls.Add(Ui.Header("Settings", "Changes apply from the next backup."));
        Ui.WrapLabels(t);
        ResumeLayout(true);

        void Dirty() { if (_loading) return; _dirty = true; _status.ForeColor = Color.Black; _status.Text = "You have unsaved changes."; }
        _auto.CheckedChanged += (_, _) => { _freq.Enabled = _auto.Checked; Dirty(); };
        _freq.SelectedIndexChanged += (_, _) => Dirty();
        _batt.CheckedChanged += (_, _) => Dirty();
        _wholePc.CheckedChanged += (_, _) => { _wpDays.Enabled = _wholePc.Checked; Dirty(); };
        _wpDays.SelectedIndexChanged += (_, _) => Dirty();
        _excl.TextChanged += (_, _) => Dirty();
        _limit.ValueChanged += (_, _) => Dirty();
        _remind.ValueChanged += (_, _) => Dirty();
        add.Click += (_, _) =>
        {
            using var d = new FolderBrowserDialog { Description = "Choose a folder or drive to back up", UseDescriptionForTitle = true };
            if (d.ShowDialog(this) == DialogResult.OK && !_paths.Items.Contains(d.SelectedPath)) { _paths.Items.Add(d.SelectedPath); Ui.ShowError(_errPaths, null); Dirty(); }
        };
        rem.Click += (_, _) => { if (_paths.SelectedItem != null) { _paths.Items.Remove(_paths.SelectedItem); Dirty(); } };
        change.Click += (_, _) => { using var f = new SetupForm(); f.ShowDialog(this); _ = Load2(); };
        log.Click += (_, _) =>
        {
            using var d = new SaveFileDialog { FileName = "OpenCapsule Backup log.txt", Filter = "Text file|*.txt" };
            if (d.ShowDialog(this) != DialogResult.OK) return;
            try { File.Copy(Path.Combine(AppSettings.Dir, "backup.log"), d.FileName, true); _status.ForeColor = Ui.Ok; _status.Text = "Log saved to " + d.FileName; }
            catch (Exception ex) { _status.ForeColor = Ui.Error; _status.Text = "The log could not be saved: " + ex.Message; }
        };
        _save.Click += async (_, _) => await Save();
        _close.Click += (_, _) => Close();
        FormClosing += (_, e) =>
        {
            if (!_dirty || e.CloseReason != CloseReason.UserClosing) return;
            var a = MessageBox.Show(this, "Save your changes before closing?", "Unsaved changes", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (a == DialogResult.Cancel) e.Cancel = true;
            else if (a == DialogResult.Yes) { e.Cancel = true; _ = Save().ContinueWith(_ => BeginInvoke(() => { if (!_dirty) Close(); })); }
        };
        Shown += async (_, _) => await Load2();
    }

    async Task Load2()
    {
        _loading = true; _busy.Visible = true; _body.Enabled = false; _status.Text = "Loading settings ...";
        try
        {
            var r = await Task.Run(() => Pipe.Call("settings"));
            if (r["ok"]?.GetValue<bool>() != true) throw new Exception(r["error"]?.GetValue<string>());
            var s = r["settings"]!.AsObject();
            _auto.Checked = s["Automatic"]?.GetValue<bool>() ?? true;
            var f = s["Frequency"]?.GetValue<string>() ?? "Hourly";
            _freq.SelectedIndex = Math.Max(0, Array.IndexOf(Freqs, f));
            if (f == "Manual") _auto.Checked = false;
            _freq.Enabled = _auto.Checked;
            _batt.Checked = s["OnBattery"]?.GetValue<bool>() ?? false;
            _wholePc.Checked = s["WholePc"]?.GetValue<bool>() ?? false;
            var wd = s["WholePcDays"]?.GetValue<int>() ?? 1;
            _wpDays.SelectedIndex = wd >= 7 ? 2 : wd >= 2 ? 1 : 0;
            _wpDays.Enabled = _wholePc.Checked;
            _paths.Items.Clear(); foreach (var p in (s["Paths"] as JsonArray) ?? new()) _paths.Items.Add(p!.GetValue<string>());
            _excl.Text = string.Join("\r\n", (s["Excludes"] as JsonArray)?.Select(x => x!.GetValue<string>()) ?? Array.Empty<string>());
            _limit.Value = s["SpaceLimitGB"]?.GetValue<int>() ?? 0;
            _remind.Value = Math.Clamp(s["ReminderDays"]?.GetValue<int>() ?? 7, 1, 90);
            var bn = s["BoxName"]?.GetValue<string>() ?? "";
            _box.Text = $"Box {(bn != "" ? bn + " " : "")}at {s["BoxHost"]}, backup user {s["User"]}. Backups are encrypted on this PC with your recovery key."
                + (s["RepoId"]?.GetValue<string>() is string id && id.Length >= 8 ? $" Backup store ID {id[..8]}: if the box gets a new address, the app finds it again by this ID." : "");
            _body.Enabled = true; _status.Text = ""; _dirty = false;
        }
        catch (Exception ex) { _status.ForeColor = Ui.Error; _status.Text = "Settings could not be loaded: " + ex.Message; }
        finally { _busy.Visible = false; _loading = false; }
    }

    async Task Save()
    {
        if (_paths.Items.Count == 0) { Ui.ShowError(_errPaths, "Add at least one folder to back up."); _paths.Focus(); return; }
        _busy.Visible = true; _save.Enabled = false; _status.ForeColor = Color.Black; _status.Text = "Saving ...";
        try
        {
            var args = new JsonObject
            {
                ["automatic"] = _auto.Checked, ["frequency"] = _auto.Checked ? Freqs[Math.Max(0, _freq.SelectedIndex)] : "Manual",
                ["on_battery"] = _batt.Checked,
                ["whole_pc"] = _wholePc.Checked, ["whole_pc_days"] = _wpDays.SelectedIndex == 2 ? 7 : _wpDays.SelectedIndex == 1 ? 2 : 1, ["space_limit_gb"] = (int)_limit.Value, ["reminder_days"] = (int)_remind.Value,
                ["paths"] = new JsonArray(_paths.Items.Cast<string>().Select(p => (JsonNode)p).ToArray()),
                ["excludes"] = new JsonArray(_excl.Lines.Select(l => l.Trim()).Where(l => l != "").Select(l => (JsonNode)l).ToArray()),
            };
            var r = await Task.Run(() => Pipe.Call("set", args));
            if (r["ok"]?.GetValue<bool>() == true) { _dirty = false; _status.ForeColor = Ui.Ok; _status.Text = "Changes saved. They apply from the next backup."; }
            else { _status.ForeColor = Ui.Error; _status.Text = "Not saved: " + r["error"]?.GetValue<string>(); }
        }
        catch (Exception ex) { _status.ForeColor = Ui.Error; _status.Text = "Not saved: the backup service did not answer (" + ex.Message + ")."; }
        finally { _busy.Visible = false; _save.Enabled = true; }
    }
}
