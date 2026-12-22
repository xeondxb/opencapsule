using System.Text.RegularExpressions;
using OpenCapsule.Common;

namespace OpenCapsule.Service;

/// <summary>"What will be backed up" (BUG-001): walks the chosen folders once, skips what the exclusions leave
/// out, and adds up sizes per folder (up to three levels deep), so the user sees the total and the biggest
/// folders before the first backup. Reads names and sizes only; never file contents.</summary>
public sealed class Estimate
{
    public sealed class Folder { public string Path { get; set; } = ""; public long Bytes { get; set; } public long Files { get; set; } }
    public bool Running { get; private set; }
    public bool Done { get; private set; }
    public long Bytes, Files, SkippedBytes;
    public string Current = "";
    public DateTime Started;
    readonly Dictionary<string, Folder> _folders = new(StringComparer.OrdinalIgnoreCase);
    List<Regex> _rx = new();

    public void Start(IEnumerable<string> roots, IEnumerable<string> excludes)
    {
        lock (this) { if (Running) return; Running = true; Done = false; }
        Bytes = Files = SkippedBytes = 0; _folders.Clear(); Started = DateTime.Now;
        _rx = excludes.Select(ToRegex).ToList();
        var list = roots.ToList();
        new Thread(() =>
        {
            try { foreach (var r in list) Walk(r, r, 0); }
            finally { Current = ""; Done = true; Running = false; }
        }) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "estimate" }.Start();
    }

    /// <summary>restic --iexclude semantics, simplified: a pattern without a leading separator matches any run of
    /// path parts; * matches within one part. Case-insensitive.</summary>
    static Regex ToRegex(string pattern)
    {
        var p = pattern.Replace('/', '\\').Trim('\\');
        var parts = p.Split('\\').Select(x => Regex.Escape(x).Replace(@"\*", @"[^\\]*").Replace(@"\?", @"[^\\]"));
        return new Regex(@"(^|\\)" + string.Join(@"\\", parts) + @"(\\|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }

    bool Excluded(string path) => _rx.Any(r => r.IsMatch(path));

    long Walk(string root, string dir, int depth)
    {
        long sum = 0, files = 0;
        Current = dir;
        try
        {
            var di = new DirectoryInfo(dir);
            foreach (var f in di.EnumerateFiles("*", new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint }))
            {
                if (Excluded(f.FullName)) { SkippedBytes += f.Length; continue; }
                sum += f.Length; files++;
            }
            Interlocked.Add(ref Bytes, sum); Interlocked.Add(ref Files, files);
            foreach (var d in di.EnumerateDirectories("*", new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint }))
            {
                if (Excluded(d.FullName)) continue;
                sum += Walk(root, d.FullName, depth + 1);
            }
        }
        catch { }
        if (depth >= 1 && depth <= 3) lock (_folders) _folders[dir] = new Folder { Path = dir, Bytes = sum, Files = files };
        return sum;
    }

    /// <summary>The biggest folders, without listing a parent and its only big child twice.</summary>
    public List<Folder> Biggest(int n = 15)
    {
        List<Folder> all;
        lock (_folders) all = _folders.Values.OrderByDescending(f => f.Bytes).ToList();
        var pick = new List<Folder>();
        foreach (var f in all)
        {
            if (pick.Count >= n) break;
            if (f.Bytes == 0) continue;
            // skip a parent whose size is almost all in one child that is (or will be) listed
            var child = all.FirstOrDefault(c => c.Path.StartsWith(f.Path + "\\", StringComparison.OrdinalIgnoreCase) && c.Bytes >= f.Bytes * 0.9);
            if (child != null && f.Bytes > 0) continue;
            if (pick.Any(p => f.Path.StartsWith(p.Path + "\\", StringComparison.OrdinalIgnoreCase))) continue;
            pick.Add(f);
        }
        return pick;
    }
}
