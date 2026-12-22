using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

namespace OpenCapsule.Tray;

/// <summary>The OpenCapsule logo (own design, BUG-001): a teal rounded tile with a white backup box (a small tower
/// with a drive slot) inside a circular backup arrow. One drawing for the app icon, the installer, the Start menu,
/// the window badge and every tray state:
///   idle = teal logo; backing up = an arrow moving up into the box; restoring = an arrow moving down out of it;
///   problem = teal logo with a small amber "!" mark; waiting / paused / not set up = grey with a dots / pause / dash mark.
/// Same teal as the web admin. No other company's logo or shapes.</summary>
static class Brand
{
    public static readonly Color Teal = Color.FromArgb(0, 110, 110);
    static readonly Color Amber = Color.FromArgb(232, 145, 0), Grey = Color.FromArgb(112, 117, 122);
    public const int Frames = 8;   // animation frames for backing up / restoring

    public static Bitmap Draw(string state, int frame, int size)
    {
        var bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.ScaleTransform(size / 32f, size / 32f);
        var tile = state switch { "paused" or "not-set-up" or "waiting" => Grey, _ => Teal };
        bool moving = state is "backing-up" or "restoring";

        using (var bg = Rounded(new RectangleF(0.5f, 0.5f, 31, 31), 8))
        using (var b = new SolidBrush(tile)) g.FillPath(b, bg);

        if (moving)
        {
            // the box sits higher; an arrow moves up into it (backing up) or down out of it (restoring)
            using (var box2 = Rounded(new RectangleF(9.5f, 3.5f, 13f, 12.5f), 2.6f))
            using (var w = new SolidBrush(Color.White)) g.FillPath(w, box2);
            using (var slot2 = new Pen(tile, 1.6f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(slot2, 12.5f, 7.5f, 19.5f, 7.5f);
            using (var led2 = new SolidBrush(tile)) g.FillEllipse(led2, 14.9f, 11f, 2.2f, 2.2f);
            float step = frame % Frames / (float)Frames;                       // 0 .. 1
            bool up = state == "backing-up";
            float y = up ? 29f - step * 11f : 17.5f + step * 11f;            // arrow tip position
            g.SetClip(new RectangleF(0, 16.8f, 32, 15.2f));                   // below the box only
            using (var p = new Pen(Color.White, 2.6f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            using (var w = new SolidBrush(Color.White))
            {
                if (up) { g.FillPolygon(w, new[] { new PointF(16, y - 1f), new PointF(10.5f, y + 5f), new PointF(21.5f, y + 5f) }); g.DrawLine(p, 16, y + 4f, 16, y + 11f); }
                else { g.FillPolygon(w, new[] { new PointF(16, y + 1f), new PointF(10.5f, y - 5f), new PointF(21.5f, y - 5f) }); g.DrawLine(p, 16, y - 4f, 16, y - 11f); }
            }
            g.ResetClip();
            return bmp;
        }

        // circular backup arrow around the box
        using (var pen = new Pen(Color.White, size <= 20 ? 2.6f : 2.2f) { StartCap = LineCap.Round, EndCap = LineCap.Flat })
        {
            g.TranslateTransform(16, 16);
            g.DrawArc(pen, -11.5f, -11.5f, 23, 23, -60, 290);
            PointF P(double deg, double r) => new((float)(Math.Cos(deg * Math.PI / 180) * r), (float)(Math.Sin(deg * Math.PI / 180) * r));
            using (var w = new SolidBrush(Color.White))
                g.FillPolygon(w, new[] { P(229, 14.8), P(229, 8.2), P(249, 11.5) });
            g.TranslateTransform(-16, -16);
        }

        // the box: a small white tower with a drive slot and a status light
        using (var box = Rounded(new RectangleF(11.2f, 9.5f, 9.6f, 13f), 2.2f))
        using (var w = new SolidBrush(Color.White)) g.FillPath(w, box);
        using (var slot = new Pen(tile, 1.4f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            g.DrawLine(slot, 13.4f, 13.2f, 18.6f, 13.2f);
        using (var led = new SolidBrush(tile)) g.FillEllipse(led, 15f, 18.2f, 2f, 2f);

        // state badge, bottom right
        if (state is "problem" or "no-service" or "paused" or "waiting" or "not-set-up")
        {
            using (var ring = new SolidBrush(Color.White)) g.FillEllipse(ring, 19.5f, 19.5f, 12.5f, 12.5f);
            using (var dot = new SolidBrush(state is "problem" or "no-service" ? Amber : tile)) g.FillEllipse(dot, 20.8f, 20.8f, 9.9f, 9.9f);
            using var p = new Pen(Color.White, 1.8f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            using var wb = new SolidBrush(Color.White);
            switch (state)
            {
                case "problem" or "no-service": g.DrawLine(p, 25.75f, 22.8f, 25.75f, 26.3f); g.FillEllipse(wb, 24.85f, 27.4f, 1.8f, 1.8f); break;
                case "paused": g.DrawLine(p, 24.2f, 23.2f, 24.2f, 28.3f); g.DrawLine(p, 27.3f, 23.2f, 27.3f, 28.3f); break;
                case "waiting": g.FillEllipse(wb, 22.4f, 25f, 1.6f, 1.6f); g.FillEllipse(wb, 24.95f, 25f, 1.6f, 1.6f); g.FillEllipse(wb, 27.5f, 25f, 1.6f, 1.6f); break;
                default: g.DrawLine(p, 23.3f, 25.75f, 28.2f, 25.75f); break;
            }
        }
        return bmp;
    }

    static GraphicsPath Rounded(RectangleF r, float rad)
    {
        var p = new GraphicsPath(); var d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure(); return p;
    }

    /// <summary>Writes a multi-size .ico (16 to 256 px, PNG entries) of the given state: the app icon file.</summary>
    public static void WriteIco(string path, string state = "idle")
    {
        int[] sizes = { 16, 20, 24, 32, 40, 48, 64, 256 };
        var pngs = sizes.Select(s => { using var b = Draw(state, 0, s); using var ms = new MemoryStream(); b.Save(ms, ImageFormat.Png); return ms.ToArray(); }).ToList();
        using var f = new BinaryWriter(File.Create(path));
        f.Write((short)0); f.Write((short)1); f.Write((short)sizes.Length);
        int offset = 6 + 16 * sizes.Length;
        for (int i = 0; i < sizes.Length; i++)
        {
            f.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i])); f.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i]));
            f.Write((byte)0); f.Write((byte)0); f.Write((short)1); f.Write((short)32);
            f.Write(pngs[i].Length); f.Write(offset); offset += pngs[i].Length;
        }
        foreach (var p in pngs) f.Write(p);
    }
}
