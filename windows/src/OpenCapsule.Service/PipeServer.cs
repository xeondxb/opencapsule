using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using OpenCapsule.Common;

namespace OpenCapsule.Service;

/// <summary>Local named pipe for the tray app and occtl. Everyone signed in may read the status and
/// start/skip a backup; setup, settings, browsing and restoring need an elevated Administrator
/// (checked by impersonating the caller), because the service restores files as SYSTEM.</summary>
public sealed class PipeServer : BackgroundService
{
    readonly Engine _e;
    public PipeServer(Engine e) => _e = e;
    static readonly HashSet<string> AdminOnly = new() { "setup", "set", "snapshots", "ls", "restore", "settings", "estimate-start", "estimate", "first-ok" };   // status, history, backup-now, cancel, skip: everyone signed in

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            var sec = new PipeSecurity();
            sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null), PipeAccessRights.ReadWrite, AccessControlType.Allow));
            sec.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            sec.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User!, PipeAccessRights.FullControl, AccessControlType.Allow));
            NamedPipeServerStream srv;
            try
            {
                srv = NamedPipeServerStreamAcl.Create(Pipe.Name, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, sec);
            }
            catch (Exception ex) { _e.Log("pipe: " + ex.Message); await Task.Delay(5000, stop); continue; }
            try { await srv.WaitForConnectionAsync(stop); }
            catch { srv.Dispose(); break; }
            _ = Task.Run(() => Serve(srv));
        }
    }

    void Serve(NamedPipeServerStream srv)
    {
        using (srv)
        {
            try
            {
                var r = new StreamReader(srv, Encoding.UTF8);
                var w = new StreamWriter(srv, new UTF8Encoding(false)) { AutoFlush = true };
                var line = r.ReadLine();
                if (line == null) return;
                var req = JsonNode.Parse(line)!.AsObject();
                var cmd = req["cmd"]?.GetValue<string>() ?? "";
                var args = req["args"] as JsonObject ?? new JsonObject();
                bool admin = false;
                var me = WindowsIdentity.GetCurrent().User;
                srv.RunAsClient(() =>
                {
                    var c = WindowsIdentity.GetCurrent();
                    admin = new WindowsPrincipal(c).IsInRole(WindowsBuiltInRole.Administrator) || c.IsSystem
                            || (c.User != null && c.User == me);   // same account as the service (console test run)
                });
                JsonObject ans;
                if (AdminOnly.Contains(cmd) && !admin)
                    ans = Err("This needs administrator rights. Open it from the tray menu and allow the Windows prompt.");
                else
                {
                    try { ans = Handle(cmd, args); }
                    catch (Exception ex) { ans = Err(ex.Message); }
                }
                w.WriteLine(ans.ToJsonString());
            }
            catch (Exception ex) { _e.Log("pipe: " + ex.Message); }
        }
    }

    static JsonObject Ok(string msg = "") => new() { ["ok"] = true, ["message"] = msg };
    static JsonObject Err(string msg) => new() { ["ok"] = false, ["error"] = msg };

    JsonObject Handle(string cmd, JsonObject a)
    {
        string S(string k) => a[k]?.GetValue<string>() ?? "";
        switch (cmd)
        {
            case "status":
                _e.Refresh();
                lock (_e.Status.Recent) return new JsonObject { ["ok"] = true, ["status"] = JsonSerializer.SerializeToNode(_e.Status) };
            case "estimate-start":
                if (!_e.Settings.Configured) return Err("Not set up yet.");
                _e.Estimate.Start(_e.Settings.Paths, _e.Settings.Excludes);
                return Ok("Adding up sizes ...");
            case "estimate":
                {
                    var est = _e.Estimate;
                    var arr = new JsonArray();
                    foreach (var f in est.Biggest(15)) arr.Add(new JsonObject { ["path"] = f.Path, ["bytes"] = f.Bytes });
                    return new JsonObject { ["ok"] = true, ["running"] = est.Running, ["done"] = est.Done, ["bytes"] = est.Bytes, ["files"] = est.Files,
                        ["skipped_bytes"] = est.SkippedBytes, ["current"] = est.Current, ["biggest"] = arr };
                }
            case "first-ok":
                {
                    var s = _e.Settings; s.FirstBackupConfirmed = true; _e.SaveSettings(s);
                    return _e.TryStartBackup("first backup, after the summary") ? Ok("First backup started.") : Ok("Saved. The backup starts with the schedule.");
                }
            case "backup-now":
                if (!_e.Settings.FirstBackupConfirmed) { var s0 = _e.Settings; s0.FirstBackupConfirmed = true; _e.SaveSettings(s0); }
                if (!_e.Settings.Configured) return Err("Not set up yet.");
                {
                    var wp = a["wholepc"]?.GetValue<bool>() == true;
                    if (wp && !_e.Settings.WholePc) return Err("Whole PC backup is switched off in the settings.");
                    return _e.TryStartBackup(wp ? "Back up whole PC now" : "Back Up Now", wp) ? Ok(wp ? "Whole PC backup started." : "Backup started.") : Err("A backup is already running.");
                }
            case "cancel":
                _e.Cancel(); return Ok("Stopping the backup.");
            case "skip":
                {
                    var s = _e.Settings; s.SkipUntil = DateTime.Now + (s.Frequency == Frequency.Daily ? TimeSpan.FromDays(1) : s.Frequency == Frequency.Weekly ? TimeSpan.FromDays(7) : TimeSpan.FromHours(1));
                    _e.SaveSettings(s); return Ok("The next backup is skipped.");
                }
            case "pause":
                { var s = _e.Settings; s.Paused = a["on"]?.GetValue<bool>() ?? !s.Paused; _e.SaveSettings(s); return Ok(s.Paused ? "Backups paused." : "Backups resumed."); }
            case "settings":
                {
                    var s = AppSettings.FromJson(AppSettings.ToJson(_e.Settings))!;
                    s.PasswordProtected = s.PasswordProtected == "" ? "" : "set"; s.RecoveryKeyProtected = s.RecoveryKeyProtected == "" ? "" : "set";
                    return new JsonObject { ["ok"] = true, ["settings"] = JsonNode.Parse(AppSettings.ToJson(s)) };
                }
            case "set":
                {
                    var s = _e.Settings;
                    if (a["frequency"] != null) s.Frequency = Enum.Parse<Frequency>(S("frequency"), true);
                    if (a["automatic"] != null) s.Automatic = a["automatic"]!.GetValue<bool>();
                    if (a["on_battery"] != null) s.OnBattery = a["on_battery"]!.GetValue<bool>();
                    if (a["space_limit_gb"] != null) s.SpaceLimitGB = a["space_limit_gb"]!.GetValue<int>();
                    if (a["reminder_days"] != null) s.ReminderDays = a["reminder_days"]!.GetValue<int>();
                    if (a["paths"] is JsonArray p) s.Paths = p.Select(x => x!.GetValue<string>()).ToList();
                    if (a["excludes"] is JsonArray x2) s.Excludes = x2.Select(x => x!.GetValue<string>()).ToList();
                    if (a["use_vss"] != null) s.UseVss = a["use_vss"]!.GetValue<bool>();
                    if (a["whole_pc"] != null) s.WholePc = a["whole_pc"]!.GetValue<bool>();
                    if (a["whole_pc_days"] != null) s.WholePcDays = Math.Clamp(a["whole_pc_days"]!.GetValue<int>(), 1, 30);
                    _e.SaveSettings(s); return Ok("Settings saved.");
                }
            case "discover":
                {
                    var arr = new JsonArray();
                    foreach (var f in Box.Discover()) arr.Add(new JsonObject { ["host"] = f.Host, ["name"] = f.Name, ["how"] = f.How });
                    return new JsonObject { ["ok"] = true, ["boxes"] = arr };
                }
            case "setup":
                {
                    var paths = (a["paths"] as JsonArray)?.Select(x => x!.GetValue<string>()).ToList() ?? new();
                    if (paths.Count == 0) return Err("Choose at least one folder or drive to back up.");
                    var (ok, msg, key) = _e.Setup(S("host"), S("user"), S("password"), paths, a["recovery_key"]?.GetValue<string>(), a["box_name"]?.GetValue<string>() ?? "");
                    var o = ok ? Ok(msg) : Err(msg);
                    if (key != null) o["recovery_key"] = key;
                    return o;
                }
            case "history":
                return new JsonObject { ["ok"] = true, ["history"] = JsonSerializer.SerializeToNode(_e.History().TakeLast(200).ToList()) };
            case "snapshots":
                {
                    var arr = new JsonArray();
                    foreach (var s in _e.ResticForBrowse().Snapshots())
                        arr.Add(new JsonObject { ["id"] = s.Id, ["short_id"] = s.ShortId, ["time"] = s.Time, ["host"] = s.Host, ["paths"] = new JsonArray(s.Paths.Select(p => (JsonNode)Restic.ToWindowsPath(p)).ToArray()) });
                    return new JsonObject { ["ok"] = true, ["snapshots"] = arr };
                }
            case "ls":
                {
                    var dir = S("dir");
                    var arr = new JsonArray();
                    foreach (var n in _e.ResticForBrowse().List(S("snapshot"), dir == "" ? null : Restic.ToResticPath(dir), a["recursive"]?.GetValue<bool>() ?? false))
                        arr.Add(new JsonObject { ["path"] = Restic.ToWindowsPath(n.Path), ["name"] = n.Name, ["type"] = n.Type, ["size"] = n.Size, ["mtime"] = n.MTime });
                    return new JsonObject { ["ok"] = true, ["items"] = arr };
                }
            case "restore":
                {
                    var items = (a["items"] as JsonArray)?.Select(x => x!.GetValue<string>()).ToList() ?? new();
                    var t = S("target");
                    var (ok, msg) = _e.Restore(S("snapshot"), items, t == "" ? null : t);
                    return ok ? Ok(msg) : Err(msg);
                }
            default:
                return Err("unknown command " + cmd);
        }
    }
}
