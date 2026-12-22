using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenCapsule.Common;

/// <summary>Service status as shown by the tray app.</summary>
public sealed class Status
{
    public string State { get; set; } = "idle";     // idle | backing-up | restoring | problem | not-set-up | paused
    public string Message { get; set; } = "";
    public double Percent { get; set; }
    public long BytesDone { get; set; }
    public long BytesTotal { get; set; }
    public long FilesDone { get; set; }
    public long FilesTotal { get; set; }
    public long SecondsLeft { get; set; }
    public string CurrentFile { get; set; } = "";
    public DateTime? LastBackup { get; set; }
    public string LastResult { get; set; } = "";
    public DateTime? NextBackup { get; set; }
    public string BoxHost { get; set; } = "";
    public string BoxName { get; set; } = "";
    public bool? BoxConnected { get; set; }          // null = not checked yet
    public bool NeedsFirstBackupOk { get; set; }
    public string CheckResult { get; set; } = "";     // last repository check, in plain words
    public DateTime? CheckedAt { get; set; }
    public string User { get; set; } = "";
    public List<string> Paths { get; set; } = new();
    public string Frequency { get; set; } = "";
    public string Phase { get; set; } = "";          // connecting | snapshot | scanning | sending | tidying
    public DateTime? Started { get; set; }
    public string Kind { get; set; } = "";          // what is running: folders | wholepc
    public bool WholePc { get; set; }
    public DateTime? LastWholePc { get; set; }
    public DateTime? NextWholePc { get; set; }
    public long NewSoFar { get; set; }
    public long ChangedSoFar { get; set; }
    public long UnchangedSoFar { get; set; }
    public double BytesPerSecond { get; set; }
    public List<FileEvent> Recent { get; set; } = new();   // newest first, new and changed files only
    public bool Configured { get; set; }
}

public sealed class FileEvent
{
    public DateTime Time { get; set; }
    public string Action { get; set; } = "";    // new | changed
    public string Path { get; set; } = "";
    public long Size { get; set; }
}

public sealed class HistoryEntry
{
    public DateTime Start { get; set; }
    public DateTime End { get; set; }
    public string Result { get; set; } = "";       // ok | failed | skipped | interrupted
    public string Detail { get; set; } = "";
    public string SnapshotId { get; set; } = "";
    public string Kind { get; set; } = "folders";   // folders | wholepc
    public long FilesNew { get; set; }
    public long FilesChanged { get; set; }
    public long FilesUnmodified { get; set; }
    public long DataAdded { get; set; }             // bytes sent to the box (after dedup + compression)
    public long TotalBytes { get; set; }
}

/// <summary>Named-pipe protocol between the tray app / occtl and the service: one JSON request line,
/// one JSON answer line. Only local Administrators and SYSTEM may connect (pipe ACL set by the service),
/// and setup commands need Administrator rights anyway.</summary>
public static class Pipe
{
    public const string Name = "OpenCapsuleBackup";

    public static JsonObject Call(string cmd, JsonObject? args = null, int timeoutMs = 15000)
    {
        using var c = new NamedPipeClientStream(".", Name, PipeDirection.InOut, PipeOptions.None);
        c.Connect(Math.Min(timeoutMs, 5000));   // waiting for the answer itself is not limited
        var req = new JsonObject { ["cmd"] = cmd, ["args"] = args ?? new JsonObject() };
        var w = new StreamWriter(c, new UTF8Encoding(false)) { AutoFlush = true };
        var r = new StreamReader(c, Encoding.UTF8);
        w.WriteLine(req.ToJsonString());
        var line = r.ReadLine() ?? "{\"ok\":false,\"error\":\"no answer\"}";
        return JsonNode.Parse(line)!.AsObject();
    }

    public static T? Get<T>(JsonObject o, string key) =>
        o.TryGetPropertyValue(key, out var n) && n != null ? n.Deserialize<T>() : default;
}
