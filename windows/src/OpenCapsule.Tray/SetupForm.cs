using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Tray;

/// <summary>First setup: find the box, sign in with a backup user, choose folders, accept the disclaimer,
/// then save the recovery key (shown once). States: finding (loading), ready, field errors (on submit,
/// cleared on input), working (busy, inputs locked), failed (message + inputs kept), done.</summary>
sealed class SetupForm : Form
{
    readonly ComboBox _box = new() { DropDownStyle = ComboBoxStyle.DropDown };
    readonly Button _find = Ui.Secondary("Find box");
    readonly Label _findInfo = Ui.Hint("");
    readonly TextBox _user = new();
    readonly TextBox _pw = new() { UseSystemPasswordChar = true };
    readonly CheckBox _showPw = new() { Text = "Show password", AutoSize = true };
    readonly ListBox _paths = new() { Height = 120, IntegralHeight = false, HorizontalScrollbar = true };
    readonly CheckBox _existing = new() { Text = "This PC already has a backup on the box (I have its recovery key)", AutoSize = true };
    readonly TextBox _key = new() { Visible = false, CharacterCasing = CharacterCasing.Upper, Font = new Font("Consolas", 11f) };
    readonly CheckBox _accept = new() { Text = "I have read this and accept it", AutoSize = true };
    readonly Label _errBox, _errUser, _errPw, _errPaths, _errKey, _errAccept;
    readonly Label _status;
    readonly ProgressBar _busy;
    readonly Button _go = Ui.Primary("Set up backups");
    readonly Button _cancel = Ui.Secondary("Cancel");
    readonly TableLayoutPanel _body = Ui.Body();
    bool _done;

    public SetupForm()
    {
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup: set up", new Size(820, 820), new Size(560, 520));
        var (bar, status, buttons, busy) = Ui.Footer();
        _status = status; _busy = busy;
        buttons.Controls.Add(_go); buttons.Controls.Add(_cancel);
        AcceptButton = _go; CancelButton = _cancel;

        var t = _body;
        Ui.AddSection(t, "Your box");
        var boxRow = new TableLayoutPanel { ColumnCount = 2, AutoSize = true, Margin = new Padding(0) };
        boxRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); boxRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        _box.Anchor = AnchorStyles.Left | AnchorStyles.Right; _box.Margin = new Padding(0, 0, 8, 0);
        boxRow.Controls.Add(_box, 0, 0); boxRow.Controls.Add(_find, 1, 0);
        _errBox = Ui.AddField(t, "Box address", boxRow, "Found automatically on your network. You can also type its address, for example 192.168.1.20 or opencapsule.local.");
        _box.AccessibleName = "Box address";
        t.Controls.Add(_findInfo);

        Ui.AddSection(t, "Backup user", "A user you created on the Backups page of the box's web admin. Each PC can use its own user.");
        _errUser = Ui.AddField(t, "User name", _user);
        _errPw = Ui.AddField(t, "Password", _pw);
        t.Controls.Add(_showPw);

        Ui.AddSection(t, "What to back up", "Your user folder is chosen for you. Add other folders or whole drives if you like.");
        _paths.Anchor = AnchorStyles.Left | AnchorStyles.Right;
        t.Controls.Add(_paths); _paths.AccessibleName = "Folders to back up";
        var pathButtons = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 6, 0, 0) };
        var add = Ui.Secondary("Add folder..."); add.Margin = new Padding(0, 0, 8, 0);
        var rem = Ui.Secondary("Remove selected"); rem.Margin = new Padding(0);
        pathButtons.Controls.Add(add); pathButtons.Controls.Add(rem);
        t.Controls.Add(pathButtons);
        _errPaths = new Label { AutoSize = true, ForeColor = Ui.Error, Visible = false }; t.Controls.Add(_errPaths);

        Ui.AddSection(t, "Recovery key", "Your backups are encrypted on this PC. A new recovery key is made for you in the next step.");
        t.Controls.Add(_existing);
        _key.Anchor = AnchorStyles.Left | AnchorStyles.Right; _key.AccessibleName = "Recovery key";
        t.Controls.Add(_key);
        _errKey = new Label { AutoSize = true, ForeColor = Ui.Error, Visible = false }; t.Controls.Add(_errKey);

        Ui.AddSection(t, "Before you start");
        var disc = new Label { Text = Program.Disclaimer, AutoSize = true, Padding = new Padding(12), BackColor = Color.FromArgb(253, 246, 236),
                               BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(0, 4, 0, 8) };
        t.Controls.Add(disc);
        t.Controls.Add(_accept);
        _errAccept = new Label { AutoSize = true, ForeColor = Ui.Error, Visible = false }; t.Controls.Add(_errAccept);

        Controls.Add(t); Controls.Add(bar); Controls.Add(Ui.Header("Set up backups", "Back this PC up to your OpenCapsule box: automatically every hour, encrypted on this PC."));
        Ui.WrapLabels(t);
        ResumeLayout(true);

        _paths.Items.Add(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
        add.Click += (_, _) =>
        {
            using var d = new FolderBrowserDialog { Description = "Choose a folder or drive to back up", UseDescriptionForTitle = true };
            if (d.ShowDialog(this) == DialogResult.OK && !_paths.Items.Contains(d.SelectedPath)) { _paths.Items.Add(d.SelectedPath); Ui.ShowError(_errPaths, null); }
        };
        rem.Click += (_, _) => { if (_paths.SelectedItem != null) _paths.Items.Remove(_paths.SelectedItem); };
        _showPw.CheckedChanged += (_, _) => _pw.UseSystemPasswordChar = !_showPw.Checked;
        _existing.CheckedChanged += (_, _) => { _key.Visible = _existing.Checked; if (_existing.Checked) _key.Focus(); else Ui.ShowError(_errKey, null); };
        _box.TextChanged += (_, _) => Ui.ShowError(_errBox, null);
        _user.TextChanged += (_, _) => Ui.ShowError(_errUser, null);
        _pw.TextChanged += (_, _) => Ui.ShowError(_errPw, null);
        _key.TextChanged += (_, _) => Ui.ShowError(_errKey, null);
        _accept.CheckedChanged += (_, _) => Ui.ShowError(_errAccept, null);
        _find.Click += async (_, _) => await Find();
        _go.Click += async (_, _) => { if (_done) Close(); else await Go(); };
        _cancel.Click += (_, _) => Close();
        Shown += async (_, _) => await Find();
    }

    void Busy(bool on, string text = "")
    {
        _busy.Visible = on; _body.Enabled = !on; _go.Enabled = !on;
        _status.ForeColor = Color.Black; _status.Text = text;
        UseWaitCursor = on;
    }

    readonly List<(string host, string name)> _found = new();
    /// <summary>The address from the box field ("Name (192.168.1.20)" or a typed address).</summary>
    string BoxHost() { var t = _box.Text.Trim(); var i = t.LastIndexOf('('); return i >= 0 && t.EndsWith(")") ? t[(i + 1)..^1].Trim() : t; }
    string BoxName() { var h = BoxHost(); return _found.FirstOrDefault(f => f.host == h).name ?? ""; }

    async Task Find()
    {
        _find.Enabled = false; _findInfo.ForeColor = Ui.Muted; _findInfo.Text = "Looking for your box on the network ...";
        try
        {
            var r = await Task.Run(() => Pipe.Call("discover", null, 20000));
            // every box found, shown as "name (address)"; the user picks one when there are several
            _found.Clear();
            foreach (var b in r["boxes"]?.AsArray() ?? new JsonArray())
            {
                var h = b!["host"]!.GetValue<string>(); var n = b["name"]?.GetValue<string>() ?? "";
                if (_found.All(f => f.host != h)) _found.Add((h, n));
            }
            var hosts = _found.Select(f => f.name != "" && f.name != f.host ? $"{f.name} ({f.host})" : f.host).ToList();
            _box.Items.Clear(); foreach (var h in hosts) _box.Items.Add(h);
            if (hosts.Count > 0 && _box.Text == "") _box.SelectedIndex = 0;
            _findInfo.ForeColor = hosts.Count > 0 ? Ui.Ok : Ui.Muted;
            _findInfo.Text = hosts.Count switch
            {
                0 => "No box found automatically. Type its address; it is shown on the Overview page of the box's web admin.",
                1 => $"Found your box at {hosts[0]}.",
                _ => $"Found {hosts.Count} boxes. Choose one from the list.",
            };
        }
        catch
        {
            _findInfo.ForeColor = Ui.Error;
            _findInfo.Text = "The OpenCapsule Backup service is not running, so the box cannot be searched. Restart the PC or reinstall the app.";
        }
        finally { _find.Enabled = true; }
    }

    async Task Go()
    {
        Ui.ShowError(_errBox, _box.Text.Trim() == "" ? "Enter the box address, or choose Find box." : null);
        Ui.ShowError(_errUser, _user.Text.Trim() == "" ? "Enter the backup user's name." : null);
        Ui.ShowError(_errPw, _pw.Text == "" ? "Enter the backup user's password." : null);
        Ui.ShowError(_errPaths, _paths.Items.Count == 0 ? "Add at least one folder to back up." : null);
        Ui.ShowError(_errKey, _existing.Checked && _key.Text.Replace("-", "").Trim().Length != 32 ? "Enter the whole recovery key: 8 groups of 4 letters and digits." : null);
        Ui.ShowError(_errAccept, !_accept.Checked ? "Tick the box to confirm you accept the disclaimer." : null);
        var first = new (Label err, Control c)[] { (_errBox, _box), (_errUser, _user), (_errPw, _pw), (_errPaths, _paths), (_errKey, _key), (_errAccept, _accept) }
            .FirstOrDefault(x => x.err.Visible);
        if (first.c != null) { first.c.Focus(); _body.ScrollControlIntoView(first.c); _status.ForeColor = Ui.Error; _status.Text = "Check the fields marked in red."; return; }

        Busy(true, "Signing in to the box and preparing your backup ...");
        JsonObject r;
        try
        {
            var args = new JsonObject
            {
                ["host"] = BoxHost(), ["box_name"] = BoxName(), ["user"] = _user.Text.Trim(), ["password"] = _pw.Text,
                ["paths"] = new JsonArray(_paths.Items.Cast<string>().Select(p => (JsonNode)p).ToArray()),
                ["recovery_key"] = _existing.Checked ? _key.Text.Trim() : null,
            };
            r = await Task.Run(() => Pipe.Call("setup", args, 180000));
        }
        catch (Exception ex) { Busy(false); _status.ForeColor = Ui.Error; _status.Text = "The backup service did not answer: " + ex.Message; return; }
        Busy(false);
        if (r["ok"]?.GetValue<bool>() != true)
        {
            var msg = r["error"]?.GetValue<string>() ?? "Setup did not work.";
            var target = msg.Contains("name or password") ? _errPw : msg.Contains("reached") ? _errBox : msg.Contains("recovery key") ? _errKey : null;
            if (target != null) Ui.ShowError(target, msg);
            _status.ForeColor = Ui.Error; _status.Text = msg + " Your entries are kept; correct them and try again.";
            return;
        }
        var key = r["recovery_key"]?.GetValue<string>();
        if (key != null)
        {
            using (var k = new RecoveryKeyForm(key)) k.ShowDialog(this);
            // a new backup: show total size and biggest folders first; the first backup starts from there
            using (var sm = new SummaryForm(firstBackup: true)) sm.ShowDialog(this);
        }
        else try { Pipe.Call("backup-now"); } catch { }
        _done = true; _body.Enabled = false; _cancel.Visible = false; _go.Text = "Close window";
        _status.ForeColor = Ui.Ok;
        _status.Text = "Backups are set up. Double-click the tray icon to watch the backup; after the first one, it runs every hour.";
        _go.Focus();
    }
}

/// <summary>Shows the recovery key once. The window can only be closed after the user confirms that the
/// key is saved outside this PC.</summary>
sealed class RecoveryKeyForm : Form
{
    readonly CheckBox _saved = new() { Text = "I have saved my recovery key outside this PC", AutoSize = true, Font = new Font("Segoe UI Semibold", 10.5f) };

    public RecoveryKeyForm(string key)
    {
        SuspendLayout();
        Ui.Setup(this, "OpenCapsule Backup: your recovery key", new Size(760, 620), new Size(560, 480));
        StartPosition = FormStartPosition.CenterParent;
        var (bar, status, buttons, _) = Ui.Footer();
        var cont = Ui.Primary("Continue"); cont.Enabled = false;
        buttons.Controls.Add(cont); AcceptButton = cont;

        var t = Ui.Body();
        t.Controls.Add(new Label { Text = "This key is the only way to read your backups, for example on a new PC or after this PC's disk fails. " +
                                          "Keep it somewhere outside this PC: a USB stick, a password manager or on paper.", AutoSize = true, Margin = new Padding(0, 8, 0, 12) });
        var groups = key.Split('-');
        var shown = string.Join("-", groups.Take(4)) + "\n" + string.Join("-", groups.Skip(4));
        var keyBox = new Label
        {
            Text = shown, Font = new Font("Consolas", 22f, FontStyle.Bold), TextAlign = ContentAlignment.MiddleCenter, AutoSize = false,
            Height = 110, Anchor = AnchorStyles.Left | AnchorStyles.Right, BackColor = Color.FromArgb(240, 247, 247), BorderStyle = BorderStyle.FixedSingle,
            ForeColor = Color.FromArgb(10, 60, 60), Margin = new Padding(0, 0, 0, 12), AccessibleName = "Recovery key " + key,
        };
        t.Controls.Add(keyBox);
        var actions = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 0, 0, 4) };
        var save = Ui.Secondary("Save to a file..."); save.Margin = new Padding(0, 0, 8, 0);
        var copy = Ui.Secondary("Copy key"); copy.Margin = new Padding(0, 0, 8, 0);
        var print = Ui.Secondary("Print..."); print.Margin = new Padding(0);
        actions.Controls.AddRange(new Control[] { save, copy, print });
        t.Controls.Add(actions);
        var feedback = new Label { AutoSize = true, ForeColor = Ui.Ok, Margin = new Padding(0, 4, 0, 12) };
        t.Controls.Add(feedback);
        t.Controls.Add(new Label
        {
            Text = "Nobody can make a new key for you: not the box and not OpenCapsule. Without it the backups cannot be read.",
            AutoSize = true, Padding = new Padding(12), BackColor = Color.FromArgb(253, 246, 236), BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(0, 4, 0, 12),
        });
        t.Controls.Add(_saved);
        Controls.Add(t); Controls.Add(bar); Controls.Add(Ui.Header("Save your recovery key", "It is shown only now."));
        Ui.WrapLabels(t);
        ResumeLayout(true);

        save.Click += (_, _) =>
        {
            using var d = new SaveFileDialog { FileName = $"OpenCapsule recovery key {Environment.MachineName}.txt", Filter = "Text file|*.txt", Title = "Save the recovery key (ideally on a USB stick)" };
            if (d.ShowDialog(this) != DialogResult.OK) return;
            File.WriteAllText(d.FileName, $"OpenCapsule Backup recovery key for the PC {Environment.MachineName}\r\n\r\n{key}\r\n\r\nKeep it safe and private. You need it to read your backups.\r\n");
            feedback.Text = "Saved to " + d.FileName;
            if (Path.GetPathRoot(d.FileName)?.StartsWith("C", StringComparison.OrdinalIgnoreCase) == true)
                feedback.Text += ". This is on this PC: also copy it somewhere else.";
        };
        copy.Click += (_, _) => { Clipboard.SetText(key); feedback.Text = "Copied. Paste it into your password manager."; };
        print.Click += (_, _) =>
        {
            using var doc = new System.Drawing.Printing.PrintDocument { DocumentName = "OpenCapsule recovery key" };
            doc.PrintPage += (_, e) =>
            {
                using var f1 = new Font("Segoe UI", 12f); using var f2 = new Font("Consolas", 18f, FontStyle.Bold);
                e.Graphics!.DrawString($"OpenCapsule Backup recovery key for the PC {Environment.MachineName}", f1, Brushes.Black, 80, 100);
                e.Graphics.DrawString(key, f2, Brushes.Black, 80, 150);
                e.Graphics.DrawString("Keep it safe and private. You need it to read your backups.", f1, Brushes.Black, 80, 210);
            };
            using var pd = new PrintDialog { Document = doc, UseEXDialog = true };
            if (pd.ShowDialog(this) == DialogResult.OK) { doc.Print(); feedback.Text = "Sent to the printer."; }
        };
        _saved.CheckedChanged += (_, _) => { cont.Enabled = _saved.Checked; status.Text = ""; };
        cont.Click += (_, _) => Close();
        FormClosing += (_, e) =>
        {
            if (_saved.Checked || e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            status.ForeColor = Ui.Error; status.Text = "Save the key first, then tick the box above.";
            _saved.Focus();
        };
    }
}
