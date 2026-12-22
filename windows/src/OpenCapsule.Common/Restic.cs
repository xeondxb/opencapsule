using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenCapsule.Common;

/// <summary>Runs the bundled restic.exe (BSD-2-Clause, unmodified) against the repository on the box.
/// The repository password (= the user's recovery key) is passed in the environment, never on the
/// command line.</summary>
public sealed class Restic
{
    public string Exe { get; }
    public string Repo { get; }
    readonly string _key;
    public string CacheDir { get; }

    public Restic(string repo, string recoveryKey, string? exe = null)
    {
        Exe = exe ?? Path.Combine(AppContext.BaseDirectory, "restic.exe");
        Repo = repo; _key = recoveryKey;
        CacheDir = Path.Combine(AppSettings.Dir, "cache");
    }

    public sealed record Result(int Code, string Out, string Err);

    ProcessStartInfo Psi(IEnumerable<string> args)
    {
        var psi = new ProcessStartInfo(Exe)
        {
            RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false,
            CreateNoWindow = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        psi.Environment["RESTIC_REPOSITORY"] = Repo;
        psi.Environment["RESTIC_PASSWORD"] = _key;
        psi.Environment["RESTIC_CACHE_DIR"] = CacheDir;
        psi.Environment["RESTIC_PROGRESS_FPS"] = "2";
        return psi;
    }

    public Result Run(params string[] args) => Run((IEnumerable<string>)args);

    public Result Run(IEnumerable<string> args, Action<string>? onLine = null, CancellationToken ct = default, Action<Process>? started = null)
    {
        using var p = Process.Start(Psi(args))!;
        started?.Invoke(p);
        try { p.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }
        var err = new StringBuilder();
        p.ErrorDataReceived += (_, e) => { if (e.Data != null) lock (err) err.AppendLine(e.Data); };
        p.BeginErrorReadLine();
        var outp = new StringBuilder();
        using var reg = ct.Register(() => { try { p.Kill(true); } catch { } });
        string? line;
        while ((line = p.StandardOutput.ReadLine()) != null)
        {
            if (onLine != null) onLine(line); else outp.AppendLine(line);
        }
        p.WaitForExit();
        return new Result(p.ExitCode, outp.ToString(), err.ToString());
    }

    /// <summary>True when the repository exists and opens with the key.</summary>
    public bool Exists() => Run("cat", "config", "--no-lock").Code == 0;

    /// <summary>The repository's own ID (from its encrypted config), or "" if it cannot be opened.</summary>
    public string RepoId()
    {
        var r = Run("cat", "config", "--no-lock");
        if (r.Code != 0) return "";
        try { return System.Text.Json.Nodes.JsonNode.Parse(r.Out)?["id"]?.GetValue<string>() ?? ""; } catch { return ""; }
    }

    public Result Init() => Run("init", "--repository-version", "2");

    public sealed record Snapshot(string Id, DateTime Time, string Host, List<string> Paths, string ShortId);

    public List<Snapshot> Snapshots()
    {
        var r = Run("snapshots", "--json", "--no-lock");
        if (r.Code != 0) throw new InvalidOperationException(Clean(r.Err));
        var list = new List<Snapshot>();
        foreach (var n in JsonNode.Parse(r.Out)!.AsArray())
            list.Add(new Snapshot(n!["id"]!.GetValue<string>(), n["time"]!.GetValue<DateTime>(), n["hostname"]?.GetValue<string>() ?? "",
                n["paths"]!.AsArray().Select(x => x!.GetValue<string>()).ToList(), n["short_id"]?.GetValue<string>() ?? ""));
        return list.OrderBy(s => s.Time).ToList();
    }

    public sealed record Node(string Path, string Name, string Type, long Size, DateTime MTime);

    /// <summary>Entries of one snapshot below a folder (one level), for the restore browser.</summary>
    public List<Node> List(string snapshotId, string? dir = null, bool recursive = false)
    {
        var args = new List<string> { "ls", "--json", "--no-lock", snapshotId };
        if (dir != null) args.Add(dir);
        if (recursive) args.Add("--recursive");
        var r = Run(args);
        if (r.Code != 0) throw new InvalidOperationException(Clean(r.Err));
        var res = new List<Node>();
        foreach (var l in r.Out.Split('\n'))
        {
            if (string.IsNullOrWhiteSpace(l)) continue;
            var n = JsonNode.Parse(l)!;
            if (n["struct_type"]?.GetValue<string>() != "node") continue;
            var p = n["path"]!.GetValue<string>();
            if (dir != null && !recursive)
            {
                var parent = p.TrimEnd('/');
                parent = parent[..Math.Max(0, parent.LastIndexOf('/'))];
                if (!string.Equals(parent.TrimEnd('/'), dir.TrimEnd('/'), StringComparison.OrdinalIgnoreCase)) continue;
            }
            res.Add(new Node(p, n["name"]!.GetValue<string>(), n["type"]!.GetValue<string>(), n["size"]?.GetValue<long>() ?? 0,
                n["mtime"]?.GetValue<DateTime>() ?? default));
        }
        return res;
    }

    /// <summary>Restores files/folders of a snapshot ("id" or "id:/C/folder") into target.</summary>
    public Result Restore(string snapshotId, IEnumerable<string> includes, string target, CancellationToken ct = default)
    {
        var args = new List<string> { "restore", snapshotId, "--target", target, "--no-lock" };
        foreach (var i in includes) { args.Add("--include"); args.Add(i); }
        return Run(args, null, ct);
    }

    public static string Clean(string err)
    {
        var lines = err.Split('\n').Select(l => l.Trim()).Where(l => l != "").ToList();
        return lines.Count == 0 ? "unknown error" : string.Join(" ", lines.TakeLast(3));
    }

    /// <summary>restic shows Windows paths as /C/Users/...; converts back to C:\Users\....</summary>
    public static string ToWindowsPath(string resticPath)
    {
        var p = resticPath.TrimStart('/');
        if (p.Length >= 1 && (p.Length == 1 || p[1] == '/')) p = p[0] + ":" + (p.Length > 1 ? p[1..] : "\\");
        return p.Replace('/', '\\');
    }

    public static string ToResticPath(string windowsPath)
    {
        var full = Path.GetFullPath(windowsPath).TrimEnd('\\');
        return "/" + full[0] + full[2..].Replace('\\', '/');
    }
}
