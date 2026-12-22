namespace OpenCapsule.Tray;

/// <summary>Shared look for all windows: Segoe UI 10, a header band (title + one line of help), a scrolling
/// body, and a footer bar docked to the bottom so the main buttons are always visible, whatever the window
/// size or display scaling. Sizes are in 96-dpi pixels; WinForms scales them (AutoScaleMode.Dpi,
/// PerMonitorV2 in the project file).</summary>
static class Ui
{
    public static readonly Color Accent = Color.FromArgb(0, 110, 110);
    public static readonly Color HeaderBack = Color.FromArgb(238, 245, 245);
    public static readonly Color Muted = Color.FromArgb(90, 90, 90);
    public static readonly Color Error = Color.FromArgb(170, 30, 30);
    public static readonly Color Ok = Color.FromArgb(20, 110, 40);
    public static Font Base => new("Segoe UI", 10f);
    public static Font Small => new("Segoe UI", 9f);
    public static Font Title => new("Segoe UI Semibold", 15f);
    public static Font Section => new("Segoe UI Semibold", 11.5f);

    /// <summary>Call first in a form constructor (inside SuspendLayout).</summary>
    public static void Setup(Form f, string title, Size size, Size min)
    {
        f.AutoScaleDimensions = new SizeF(96F, 96F);
        f.AutoScaleMode = AutoScaleMode.Dpi;
        f.Font = Base;
        f.Text = title;
        try { f.Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!); } catch { }   // the OpenCapsule logo on every window
        f.FormBorderStyle = FormBorderStyle.Sizable;
        f.MaximizeBox = true;
        f.StartPosition = FormStartPosition.CenterScreen;
        f.ClientSize = size;
        f.MinimumSize = min;
        f.BackColor = Color.White;
        f.ShowIcon = false;
    }

    public static Panel Header(string title, string help)
    {
        var p = new Panel { Dock = DockStyle.Top, Height = 84, BackColor = HeaderBack, Padding = new Padding(24, 14, 24, 10) };
        var h = new Label { Text = help, Dock = DockStyle.Fill, Font = Base, ForeColor = Muted, AutoEllipsis = true };
        var t = new Label { Text = title, Dock = DockStyle.Top, Height = 34, Font = Title, ForeColor = Color.FromArgb(20, 40, 40) };
        p.Controls.Add(h); p.Controls.Add(t);
        return p;
    }

    /// <summary>Footer: status/error text on the left (read by screen readers), buttons on the right.</summary>
    public static (Panel bar, Label status, FlowLayoutPanel buttons, ProgressBar busy) Footer()
    {
        var bar = new Panel { Dock = DockStyle.Bottom, Height = 64, Padding = new Padding(24, 12, 24, 12), BackColor = Color.FromArgb(248, 248, 248) };
        var line = new Panel { Dock = DockStyle.Top, Height = 1, BackColor = Color.FromArgb(220, 220, 220) };
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Right, AutoSize = true, FlowDirection = FlowDirection.RightToLeft, WrapContents = false, Padding = new Padding(0) };
        var busy = new ProgressBar { Style = ProgressBarStyle.Marquee, Width = 90, Height = 8, Visible = false, Dock = DockStyle.Left };
        var status = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true, Padding = new Padding(8, 0, 8, 0) };
        status.AccessibleRole = AccessibleRole.StatusBar;
        bar.Controls.Add(status); bar.Controls.Add(busy); bar.Controls.Add(buttons); bar.Controls.Add(line);
        return (bar, status, buttons, busy);
    }

    public static Button Primary(string text)
    {
        var b = new Button { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, MinimumSize = new Size(0, 36), BackColor = Accent, ForeColor = Color.White,
                             FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI Semibold", 10f), Margin = new Padding(8, 0, 0, 0), Padding = new Padding(14, 2, 14, 2) };
        b.FlatAppearance.BorderSize = 0;
        b.EnabledChanged += (_, _) => b.BackColor = b.Enabled ? Accent : Color.FromArgb(170, 190, 190);
        return b;
    }

    public static Button Secondary(string text) =>
        new() { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, MinimumSize = new Size(0, 36), Margin = new Padding(8, 0, 0, 0), Padding = new Padding(12, 2, 12, 2) };

    /// <summary>Scrolling body with one column; add sections with AddSection/AddField.</summary>
    public static TableLayoutPanel Body()
    {
        var t = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, AutoScroll = true, Padding = new Padding(24, 12, 24, 16), GrowStyle = TableLayoutPanelGrowStyle.AddRows };
        t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        // keep a vertical scrollbar from forcing a horizontal one
        t.HorizontalScroll.Maximum = 0; t.AutoScrollMargin = new Size(0, 8);
        return t;
    }

    public static void AddSection(TableLayoutPanel t, string title, string? help = null)
    {
        t.Controls.Add(new Label { Text = title, Font = Section, AutoSize = true, Margin = new Padding(0, 18, 0, 2), ForeColor = Color.FromArgb(20, 40, 40) });
        if (help != null) t.Controls.Add(Hint(help));
    }

    public static Label Hint(string text) =>
        new() { Text = text, AutoSize = true, ForeColor = Muted, Font = Small, Margin = new Padding(0, 0, 0, 6), MaximumSize = new Size(700, 0) };

    /// <summary>Label above the control, hint below it, error line under that (hidden until needed).</summary>
    public static Label AddField(TableLayoutPanel t, string label, Control c, string? hint = null)
    {
        t.Controls.Add(new Label { Text = label, AutoSize = true, Margin = new Padding(0, 10, 0, 3) });
        c.Anchor = AnchorStyles.Left | AnchorStyles.Right;
        c.Margin = new Padding(0, 0, 0, 2);
        t.Controls.Add(c);
        if (hint != null) t.Controls.Add(Hint(hint));
        var err = new Label { AutoSize = true, ForeColor = Error, Visible = false, Margin = new Padding(0, 0, 0, 4) };
        t.Controls.Add(err);
        c.AccessibleName = label;
        return err;
    }

    /// <summary>Wraps hint labels to the body width when the window is resized.</summary>
    public static void WrapLabels(TableLayoutPanel t)
    {
        void Fit()
        {
            int w = Math.Max(200, t.ClientSize.Width - t.Padding.Horizontal - SystemInformation.VerticalScrollBarWidth - 4);
            foreach (Control c in t.Controls) if (c is Label l && l.AutoSize) l.MaximumSize = new Size(w, 0);
        }
        t.Resize += (_, _) => Fit();
        Fit();
    }

    /// <summary>ListView columns are not scaled by WinForms; widths are given in 96-dpi pixels.</summary>
    public static void Columns(ListView lv, params (string name, int width, HorizontalAlignment align)[] cols)
    {
        float k = lv.DeviceDpi / 96f;
        foreach (var c in cols) lv.Columns.Add(c.name, (int)(c.width * k), c.align);
    }

    /// <summary>Gives column <paramref name="fill"/> the width that is left.</summary>
    public static void FillColumn(ListView lv, int fill)
    {
        int used = 0;
        for (int i = 0; i < lv.Columns.Count; i++) if (i != fill) used += lv.Columns[i].Width;
        lv.Columns[fill].Width = Math.Max((int)(120 * lv.DeviceDpi / 96f), lv.ClientSize.Width - used - 4);
    }

    public static void ShowError(Label err, string? text) { err.Text = text ?? ""; err.Visible = !string.IsNullOrEmpty(text); }
}
