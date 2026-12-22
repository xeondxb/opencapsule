using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Service;

/// <summary>Does the work: backups (VSS + restic), keep rules, restores. One job at a time.</summary>
public sealed class Engine
{
    readonly ILogger<Engine> _log;
    readonly object _gate = new();
    public Status Status { get; } = new();
    public AppSettings Settings { get; private set; } = AppSettings.Load();
    CancellationTokenSource? _jobCts;
    public bool Busy { get; private set; }
    static string HistoryFile => Path.Combine(AppSettings.Dir, "history.json");
    static string LogFile => Path.Combine(AppSettings.Dir, "backup.log");

    public Engine(ILogger<Engine> log)
    {
        _log = log;
        Directory.CreateDirectory(AppSettings.Dir);
        { var s0 = Settings; if (s0.UpgradeDefaults()) { s0.CheckPending = s0.Configured; SaveSettings(s0); Log("default exclusions updated (version 2): emulator/VM disks, caches, build output, cloud folders"); } }
        var h = History();
        var last = h.LastOrDefault(e => e.Result == "ok" && e.Kind != "wholepc");
        Status.LastBackup = last?.End;
        Status.LastWholePc = h.LastOrDefault(e => e.Result == "ok" && e.Kind == "wholepc")?.End;
        Status.LastResult = h.LastOrDefault()?.Result ?? "";
        Refresh();
    }

    public void Refresh()
    {
        Status.Configured = Settings.Configured;
        Status.BoxHost = Settings.BoxHost;
        Status.BoxName = Settings.BoxName;
        Status.NeedsFirstBackupOk = Settings.Configured && !Settings.FirstBackupConfirmed;
        Status.User = Settings.User;
        Status.Paths = Settings.Paths.ToList();
        Status.WholePc = Settings.WholePc;
        Status.Frequency = Settings.Automatic ? Settings.Frequency.ToString().ToLowerInvariant() : "manual";
        if (!Busy) Status.State = !Settings.Configured ? "not-set-up" : Settings.Paused ? "paused"
            : Status.LastResult == "interrupted" ? "waiting" : Status.LastResult == "failed" ? "problem" : "idle";   // "stopped" = idle
    }

    public void Log(string msg)
    {
        _log.LogInformation("{msg}", msg);
        try { File.AppendAllText(LogFile, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {msg}{Environment.NewLine}"); } catch { }
    }

    public List<HistoryEntry> History()
    {
        try { return JsonSerializer.Deserialize<List<HistoryEntry>>(File.ReadAllText(HistoryFile)) ?? new(); } catch { return new(); }
    }

    void AddHistory(HistoryEntry e)
    {
        var h = History(); h.Add(e);
        if (h.Count > 1000) h = h.Skip(h.Count - 1000).ToList();
        File.WriteAllText(HistoryFile, JsonSerializer.Serialize(h, new JsonSerializerOptions { WriteIndented = true }));
    }

    public void SaveSettings(AppSettings s) { lock (_gate) { Settings = s; s.Save(); Refresh(); } }

    Restic NewRestic() => new(Settings.RepoPath, Secrets.Unprotect(Settings.RecoveryKeyProtected));

    /// <summary>Setup from the tray app: signs in, then opens the existing repository with the given
    /// recovery key, or creates a new one (new key). Returns (ok, message, recoveryKeyIfNew).</summary>
    public (bool ok, string msg, string? newKey) Setup(string host, string user, string password, List<string> paths, string? existingKey, string boxName = "")
    {
        if (Busy) return (false, "A backup is running. Try again when it has finished.", null);
        var s = AppSettings.FromJson(AppSettings.ToJson(Settings))!;
        s.BoxHost = host.Trim(); s.User = user.Trim(); s.Paths = paths;
        var err = AppSettings.TestRepo != null ? null : Box.Connect(s.ShareUnc, s.User, password);
        if (err != null) return (false, err, null);
        var key = string.IsNullOrWhiteSpace(existingKey) ? Secrets.NewRecoveryKey() : existingKey.Trim().ToUpperInvariant();
        var r = new Restic(s.RepoPath, key);
        string? newKey = null;
        if (!Directory.Exists(s.RepoPath) || !File.Exists(Path.Combine(s.RepoPath, "config")))
        {
            if (!string.IsNullOrWhiteSpace(existingKey)) return (false, "There is no backup of this PC on the box to open with that key.", null);
            Directory.CreateDirectory(Path.GetDirectoryName(s.RepoPath)!);
            var init = r.Init();
            if (init.Code != 0) return (false, "Could not create the backup on the box: " + Restic.Clean(init.Err), null);
            newKey = key;
            Log($"new backup created on the box for {s.PcName}");
        }
        else if (!r.Exists())
            return (false, "A backup of this PC already exists on the box, and the recovery key does not open it.", null);
        s.PasswordProtected = Secrets.Protect(password);
        s.RecoveryKeyProtected = Secrets.Protect(key);
        s.BoxName = boxName.Trim();
        s.RepoId = r.RepoId();
        if (newKey != null) s.FirstBackupConfirmed = false;   // a new backup: show the size summary before the first one
        SaveSettings(s);
        Status.BoxConnected = true;
        return (true, newKey != null ? "Set up. Save your recovery key now." : "Connected to the existing backup.", newKey);
    }

    string? SignIn()
    {
        if (AppSettings.TestRepo != null) return Directory.Exists(Path.GetDirectoryName(AppSettings.TestRepo)) ? null : "test folder missing";
        if (!Box.Reachable(Settings.BoxHost) && !FindMovedBox())
            return $"The box cannot be reached at {Settings.BoxHost}, and it was not found elsewhere on the network. Is it switched on and connected?";
        return Box.Connect(Settings.ShareUnc, Settings.User, Secrets.Unprotect(Settings.PasswordProtected));
    }

    DateTime _searchAt = DateTime.MinValue;

    /// <summary>True when the box answers again (at its address, or found at a new one; searching the network
    /// at most every 2 minutes).</summary>
    public bool BoxBack()
    {
        if (AppSettings.TestRepo != null) return true;
        if (Box.Reachable(Settings.BoxHost)) return true;
        if ((DateTime.Now - _searchAt).TotalMinutes < 2) return false;
        _searchAt = DateTime.Now;
        return FindMovedBox();
    }

    /// <summary>The box got a new address (e.g. a new DHCP lease, or its fallback address): search the network
    /// and switch only to a box where this user can sign in AND this PC's backup already exists.</summary>
    bool FindMovedBox()
    {
        var pw = Secrets.Unprotect(Settings.PasswordProtected);
        foreach (var f in Box.Discover())
        {
            if (f.Host == Settings.BoxHost || !Box.Reachable(f.Host)) continue;
            var unc = $@"\\{f.Host}\{Settings.Share}";
            if (Box.Connect(unc, Settings.User, pw) != null) continue;
            var repo = Path.Combine(unc, Settings.Folder, Settings.PcName);
            if (!File.Exists(Path.Combine(repo, "config"))) continue;
            // same box? only if exactly this PC's backup store is there (its ID), not just any box with a backup user
            if (Settings.RepoId != "")
            {
                var id = new Restic(repo, Secrets.Unprotect(Settings.RecoveryKeyProtected)).RepoId();
                if (id != Settings.RepoId) { Log($"box at {f.Host} has a different backup store; not used"); continue; }
            }
            Log($"the box moved from {Settings.BoxHost} to {f.Host}; using the new address");
            var s = Settings; s.BoxHost = f.Host; if (f.Name != "") s.BoxName = f.Name; SaveSettings(s);
            Status.BoxConnected = true;
            return true;
        }
        return false;
    }

    public bool TryStartBackup(string why, bool wholePc = false)
    {
        lock (_gate)
        {
            if (Busy || !Settings.Configured) return false;
            Busy = true;
        }
        // system-wide lock (BUG-001): one backup job per PC, even with a second service copy or a test run.
        // Held by the job's own thread from start to end; a second job that cannot get it is refused.
        Mutex job;
        try
        {
            job = NewJobLock();
            if (!job.WaitOne(0)) { job.Dispose(); Busy = false; Log($"backup refused ({why}): another backup job is running on this PC"); return false; }
        }
        catch (AbandonedMutexException) { job = null!; }      // previous holder crashed: we own it now
        catch (Exception ex) { Busy = false; Log("backup refused: job lock unavailable: " + ex.Message); return false; }
        job?.ReleaseMutex(); job?.Dispose();                  // re-taken on the job thread (a mutex belongs to its thread)
        _jobCts = new CancellationTokenSource();
        var ct = _jobCts.Token;
        Log($"backup job start: {why}{(wholePc ? " (whole PC)" : "")}");
        var t = new Thread(() =>
        {
            using var m = NewJobLock();
            bool have;
            try { have = m.WaitOne(0); } catch (AbandonedMutexException) { have = true; }
            try
            {
                if (!have) { Log($"backup refused ({why}): another backup job is running on this PC"); return; }
                Backup(why, ct, wholePc);
            }
            finally { if (have) try { m.ReleaseMutex(); } catch { } Busy = false; Refresh(); Log("backup job end"); }
        }) { IsBackground = true, Name = "backup-job" };
        t.Start();
        return true;
    }

    public void Cancel() => _jobCts?.Cancel();

    /// <summary>The one-job lock: Global\ for the service (all sessions); a console test run without the
    /// privilege to create global objects falls back to this session's Local\ name.</summary>
    static Mutex NewJobLock()
    {
        try { return new Mutex(false, @"Global\OpenCapsuleBackupJob"); }
        catch (UnauthorizedAccessException) { return new Mutex(false, @"Local\OpenCapsuleBackupJob"); }
    }

    public readonly Estimate Estimate = new();

    /// <summary>Read-only health check of this PC's backup store (BUG-001: leftovers of parallel or interrupted
    /// runs). Never deletes a snapshot: it only (1) removes STALE locks of dead restic processes ("unlock" keeps
    /// live ones), (2) runs "check" (structure, no data download) and (3) counts snapshots. Data that interrupted
    /// runs uploaded but never finished is unreferenced; the normal daily prune frees it.</summary>
    public string CheckRepo(Restic r)
    {
        Status.Phase = "checking"; Status.Message = "Checking the backups on the box ...";
        var unlock = r.Run("unlock");
        var chk = r.Run("check", "--no-cache");
        var snaps = r.Snapshots();
        var text = chk.Code == 0
            ? $"Backups checked: no errors. {snaps.Count} complete backup(s) of this PC on the box."
            : "The check found a problem: " + Restic.Clean(chk.Err + chk.Out) + " Nothing was deleted.";
        if (chk.Out.Contains("not referenced", StringComparison.OrdinalIgnoreCase) || chk.Err.Contains("not referenced", StringComparison.OrdinalIgnoreCase))
            text += " Some data from interrupted backups is unused; the daily tidy-up frees it.";
        Status.CheckResult = text; Status.CheckedAt = DateTime.Now;
        Log("repository check: exit " + chk.Code + ", unlock exit " + unlock.Code + ": " + text);
        Log("check output: " + (chk.Out + " " + chk.Err).Replace('\n', ' ').Trim());
        return text;
    }

    void Backup(string why, CancellationToken ct, bool wholePc = false)
    {
        var e = new HistoryEntry { Start = DateTime.Now, Kind = wholePc ? "wholepc" : "folders" };
        Status.Kind = e.Kind;
        Status.State = "backing-up"; Status.Message = "Connecting to the box ..."; Status.Percent = 0;
        Status.Phase = "connecting"; Status.Started = DateTime.Now; Status.CurrentFile = "";
        Status.LastResult = "";        // a new backup is running: no leftover "failed" from an earlier attempt
        Status.NewSoFar = Status.ChangedSoFar = Status.UnchangedSoFar = 0; Status.BytesPerSecond = 0;
        lock (Status.Recent) Status.Recent.Clear();
        Status.BytesDone = Status.BytesTotal = Status.FilesDone = Status.FilesTotal = Status.SecondsLeft = 0;
        Log($"backup started ({why})");
        try
        {
            var err = SignIn();
            if (err != null) throw new BoxGoneException(err);
            if (Settings.SpaceLimitGB > 0 && FolderSize(Settings.RepoPath) > Settings.SpaceLimitGB * (1L << 30))
                throw new IOException($"The backup has reached your space limit of {Settings.SpaceLimitGB} GB.");
            var r = NewRestic();
            var args = new List<string> { "backup", "--json", "--host", Settings.PcName, "--tag", wholePc ? "wholepc" : "opencapsule", "--exclude-caches", "--verbose=2" };
            var vss = Settings.UseVss || wholePc;
            if (vss) args.Add("--use-fs-snapshot");
            if (wholePc)
            {
                // the disk layout goes into the same backup, so the recovery stick can rebuild the disk
                Status.Phase = "layout"; Status.Message = "Reading the layout of the Windows disk ...";
                var vols = WholePc.CaptureLayout();
                foreach (var v in vols) foreach (var x in WholePc.Excludes(v.Letter)) { args.Add("--iexclude"); args.Add(x); }
                foreach (var x in Settings.Excludes.Where(x => !x.Contains('\\'))) { args.Add("--iexclude"); args.Add(x); }   // *.tmp etc.
                args.AddRange(vols.Select(v => v.Letter + ":\\"));
                args.Add(WholePc.Dir);
                Log("whole PC: volumes " + string.Join(", ", vols.Select(v => v.Letter + ":")));
            }
            else
            {
                foreach (var x in Settings.Excludes) { args.Add("--iexclude"); args.Add(x); }
                args.AddRange(Settings.Paths);
            }
            Status.Phase = vss ? "snapshot" : "scanning";
            Status.Message = vss ? "Freezing a snapshot of the disk, so open files are saved consistently ..." : "Looking for new and changed files ...";
            string summaryErr = "";
            var res = r.Run(args, line => OnBackupLine(line, e, ref summaryErr), ct);
            if (ct.IsCancellationRequested) { e.Result = "stopped"; e.Detail = "Stopped by you. The next backup follows your schedule (or choose Back up now)."; }
            else if (res.Code == 0 || (res.Code == 3 && e.SnapshotId != ""))
            {
                e.Result = "ok";
                e.Detail = res.Code == 3 ? "Some files could not be read (in use or no access); the rest is saved." : "";
            }
            else
            {
                e.Result = AppSettings.TestRepo != null || Box.Reachable(Settings.BoxHost) ? "failed" : "interrupted";
                e.Detail = e.Result == "interrupted" ? "The connection to the box was lost. The backup continues by itself when the box is back."
                                                     : Restic.Clean(res.Err + summaryErr);
            }
            if (e.Result == "ok") Keep(r);
            if (e.Result == "ok" && Settings.CheckPending) { CheckRepo(r); var s2 = Settings; s2.CheckPending = false; SaveSettings(s2); }
            if (e.Result == "ok" && Settings.RepoId == "") { var s1 = Settings; s1.RepoId = r.RepoId(); if (s1.RepoId != "") SaveSettings(s1); }
            Status.BoxConnected = e.Result != "interrupted";
            WriteBoxStatus(e);
        }
        catch (Exception ex)
        {
            // box not reachable = wait for it and continue by itself (like Time Machine), never "failed"
            e.Result = ct.IsCancellationRequested ? "stopped" : ex is BoxGoneException || (ex is IOException && AppSettings.TestRepo == null && !Box.Reachable(Settings.BoxHost)) ? "interrupted" : "failed";
            e.Detail = ex.Message;
        }
        e.End = DateTime.Now;
        Status.Phase = ""; Status.CurrentFile = "";
        AddHistory(e);
        Status.LastResult = e.Result;
        if (e.Result == "ok") { if (wholePc) Status.LastWholePc = e.End; else Status.LastBackup = e.End; }
        Status.Kind = "";
        Status.Message = e.Result == "ok"
            ? (wholePc ? "Whole PC backed up: " : "Backed up: ") + $"{e.FilesNew} new, {e.FilesChanged} changed files; {Human(e.DataAdded)} sent to the box."
            : e.Detail;
        Log($"backup {e.Result}: {Status.Message}");
    }

    void OnBackupLine(string line, HistoryEntry e, ref string err)
    {
        JsonNode? n;
        try { n = JsonNode.Parse(line); } catch { return; }
        switch (n?["message_type"]?.GetValue<string>())
        {
            case "status":
                if ((DateTime.Now - _liveAt).TotalSeconds >= 15) { _liveAt = DateTime.Now; WriteLive(); }
                Status.Phase = (n["bytes_done"]?.GetValue<long>() ?? 0) > 0 ? "sending" : "scanning";
                Status.Percent = (n["percent_done"]?.GetValue<double>() ?? 0) * 100;
                Status.BytesDone = n["bytes_done"]?.GetValue<long>() ?? 0;
                Status.BytesTotal = n["total_bytes"]?.GetValue<long>() ?? 0;
                Status.FilesDone = n["files_done"]?.GetValue<long>() ?? 0;
                Status.FilesTotal = n["total_files"]?.GetValue<long>() ?? 0;
                Status.SecondsLeft = n["seconds_remaining"]?.GetValue<long>() ?? 0;
                Status.CurrentFile = n["current_files"]?.AsArray().FirstOrDefault()?.GetValue<string>() ?? "";
                var secs = (DateTime.Now - (Status.Started ?? DateTime.Now)).TotalSeconds;
                Status.BytesPerSecond = secs > 1 ? Status.BytesDone / secs : 0;
                Status.Message = $"{Human(Status.BytesDone)} of {Human(Status.BytesTotal)}" +
                                 (Status.SecondsLeft > 0 ? $", about {Eta(Status.SecondsLeft)} left" : "");
                break;
            case "verbose_status":
                {
                    var item = n["item"]?.GetValue<string>() ?? "";
                    if (item.EndsWith('/') || item.EndsWith('\\')) break;     // folders
                    switch (n["action"]?.GetValue<string>())
                    {
                        case "new": Status.NewSoFar++; AddRecent("new", item, n["data_size"]?.GetValue<long>() ?? 0); break;
                        case "modified": Status.ChangedSoFar++; AddRecent("changed", item, n["data_size"]?.GetValue<long>() ?? 0); break;
                        case "unchanged": Status.UnchangedSoFar++; break;
                    }
                    break;
                }
            case "summary":
                e.SnapshotId = n["snapshot_id"]?.GetValue<string>() ?? "";
                e.FilesNew = n["files_new"]?.GetValue<long>() ?? 0;
                e.FilesChanged = n["files_changed"]?.GetValue<long>() ?? 0;
                e.FilesUnmodified = n["files_unmodified"]?.GetValue<long>() ?? 0;
                e.DataAdded = n["data_added_packed"]?.GetValue<long>() ?? n["data_added"]?.GetValue<long>() ?? 0;
                e.TotalBytes = n["total_bytes_processed"]?.GetValue<long>() ?? 0;
                break;
            case "error":
                err += " " + (n["error"]?["message"]?.GetValue<string>() ?? "");
                break;
        }
    }

    void AddRecent(string action, string item, long size)
    {
        var ev = new FileEvent { Time = DateTime.Now, Action = action, Path = item.StartsWith('/') ? Restic.ToWindowsPath(item) : item, Size = size };
        lock (Status.Recent) { Status.Recent.Insert(0, ev); if (Status.Recent.Count > 100) Status.Recent.RemoveAt(100); }
    }

    /// <summary>Keep rules (plan): hourly for 24 h, daily for a month, weekly after that. Old data is
    /// removed from the box once a day (prune).</summary>
    void Keep(Restic r)
    {
        Status.Phase = "tidying"; Status.Message = "Removing backups that are no longer kept (hourly for a day, daily for a month, then weekly) ...";
        var f = r.Run("forget", "--host", Settings.PcName, "--keep-hourly", "24", "--keep-daily", "31", "--keep-weekly", "10000");
        if (f.Code != 0) Log("keep rules: " + Restic.Clean(f.Err));
        var stamp = Path.Combine(AppSettings.Dir, "last-prune");
        if (!File.Exists(stamp) || File.GetLastWriteTime(stamp) < DateTime.Now.AddDays(-1))
        {
            r.Run("unlock");                       // removes only stale locks (e.g. after the box went away)
            var p = r.Run("prune", "--max-unused", "10%");
            if (p.Code == 0) File.WriteAllText(stamp, DateTime.Now.ToString("o")); else Log("prune: " + Restic.Clean(p.Err));
        }
    }

    DateTime _liveAt = DateTime.MinValue;

    /// <summary>Live progress for the box's web admin (next firmware): "&lt;PC&gt;.status.json" next to the
    /// repository, rewritten every 15 s during a backup and once at the end. Contains no file names.</summary>
    void WriteLive()
    {
        try
        {
            var o = new JsonObject
            {
                ["agent"] = "OpenCapsule Backup for Windows", ["version"] = "0.1.1", ["pc"] = Settings.PcName,
                ["state"] = "backing-up", ["phase"] = Status.Phase, ["percent"] = Math.Round(Status.Percent, 1),
                ["seconds_left"] = Status.SecondsLeft, ["bytes_done"] = Status.BytesDone, ["bytes_total"] = Status.BytesTotal,
                ["started"] = Status.Started?.ToUniversalTime().ToString("o"), ["updated"] = DateTime.UtcNow.ToString("o"),
                ["last_backup"] = Status.LastBackup?.ToUniversalTime().ToString("o"),
            };
            File.WriteAllText(Settings.RepoPath + ".status.json", o.ToJsonString());
        }
        catch { }
    }

    /// <summary>Small status file next to the repository, for the box's Backups page (next firmware).</summary>
    void WriteBoxStatus(HistoryEntry e)
    {
        try
        {
            var o = new JsonObject
            {
                ["agent"] = "OpenCapsule Backup for Windows", ["version"] = "0.1.1", ["pc"] = Settings.PcName,
                ["state"] = "idle", ["updated"] = DateTime.UtcNow.ToString("o"),
                ["last_backup"] = e.End.ToUniversalTime().ToString("o"), ["result"] = e.Result,
                ["bytes_processed"] = e.TotalBytes,
            };
            File.WriteAllText(Settings.RepoPath + ".status.json", o.ToJsonString());
        }
        catch (Exception ex) { Log("status file: " + ex.Message); }
    }

    public (bool ok, string msg) Restore(string snapshot, List<string> items, string? target)
    {
        if (Busy) return (false, "A backup is running. Try again when it has finished.");
        Busy = true; Status.State = "restoring"; Status.Message = "Restoring ...";
        try
        {
            var err = SignIn();
            if (err != null) return (false, err);
            var r = NewRestic();
            var done = new List<string>();
            foreach (var raw in items)
            {
                // each item is restored into a hidden staging folder on the same disk, then moved to where it
                // belongs, then the staging folder is removed; the item counts as restored when it is there
                var item = Path.GetFullPath(raw).TrimEnd('\\');
                var dest = target == null ? item : FreeName(Path.Combine(target, Path.GetFileName(item)));
                var parent = Path.GetDirectoryName(dest)!;
                Directory.CreateDirectory(parent);
                var tmp = Path.Combine(parent, ".opencapsule-restore-" + Guid.NewGuid().ToString("N")[..8]);
                try
                {
                    // "<snapshot>:<folder of the item>" starts the restore at that folder, so no copies of the
                    // parent folders (C, Users, ...) with their permissions are created in the staging folder
                    var src = Restic.ToResticPath(Path.GetDirectoryName(item)!);
                    var res = r.Restore($"{snapshot}:{src}", new[] { "/" + Path.GetFileName(item) }, tmp, default);
                    var got = Path.Combine(tmp, Path.GetFileName(item));
                    if (!File.Exists(got) && !Directory.Exists(got))
                        return (false, $"{item} could not be restored: " + Restic.Clean(res.Err));
                    if (File.Exists(got)) { File.SetAttributes(got, FileAttributes.Normal); File.Copy(got, dest, true); }
                    else MoveIntoPlace(got, dest);
                    done.Add(dest);
                }
                finally { ForceDelete(tmp); }
            }
            Log($"restored {done.Count} item(s) from {snapshot[..8]} to {target ?? "the original place"}");
            return (true, $"Restored {done.Count} item(s) to {target ?? "the original place"}.");
        }
        catch (Exception ex) { return (false, ex.Message); }
        finally { Busy = false; Refresh(); }
    }

    static void MoveIntoPlace(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (var d in Directory.GetDirectories(from, "*", SearchOption.AllDirectories))
            Directory.CreateDirectory(Path.Combine(to, Path.GetRelativePath(from, d)));
        foreach (var f in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            File.SetAttributes(f, FileAttributes.Normal);
            File.Copy(f, Path.Combine(to, Path.GetRelativePath(from, f)), true);
        }
    }

    /// <summary>"report.docx" -> "report (restored).docx", "(restored 2)" ... when the name is taken.</summary>
    static string FreeName(string path)
    {
        if (!File.Exists(path) && !Directory.Exists(path)) return path;
        var dir = Path.GetDirectoryName(path)!; var stem = Path.GetFileNameWithoutExtension(path); var ext = Path.GetExtension(path);
        for (int i = 1; ; i++)
        {
            var p = Path.Combine(dir, $"{stem} (restored{(i > 1 ? " " + i : "")}){ext}");
            if (!File.Exists(p) && !Directory.Exists(p)) return p;
        }
    }

    /// <summary>Removes a staging folder even when restic copied read-only/system marks onto its folders.</summary>
    static void ForceDelete(string dir)
    {
        try
        {
            if (!Directory.Exists(dir)) return;
            foreach (var e in Directory.EnumerateFileSystemEntries(dir, "*", SearchOption.AllDirectories))
                try { File.SetAttributes(e, FileAttributes.Normal); } catch { }
            new DirectoryInfo(dir).Attributes = FileAttributes.Normal;
            Directory.Delete(dir, true);
        }
        catch { }
    }

    public Restic ResticForBrowse() { var err = SignIn(); if (err != null) throw new IOException(err); return NewRestic(); }

    static long FolderSize(string dir)
    {
        try { return Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories).Sum(f => new FileInfo(f).Length); }
        catch { return 0; }
    }

    public static string Human(long b) => b >= 1L << 30 ? $"{b / (double)(1L << 30):0.0} GB" : b >= 1 << 20 ? $"{b / (double)(1 << 20):0.0} MB" : b >= 1024 ? $"{b / 1024.0:0} KB" : $"{b} bytes";
    static string Eta(long s) => s >= 3600 ? $"{s / 3600} h {s % 3600 / 60} min" : s >= 60 ? $"{s / 60} min" : $"{s} s";

    // ---- power ----
    [StructLayout(LayoutKind.Sequential)] struct SYSTEM_POWER_STATUS { public byte ACLineStatus, BatteryFlag, BatteryLifePercent, SystemStatusFlag; public int BatteryLifeTime, BatteryFullLifeTime; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS s);
    public static bool OnBattery() => GetSystemPowerStatus(out var s) && s.ACLineStatus == 0;
}

/// <summary>The box (or its share) could not be reached: the backup waits for it instead of failing.</summary>
sealed class BoxGoneException : Exception { public BoxGoneException(string m) : base(m) { } }
