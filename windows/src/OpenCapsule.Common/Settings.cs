using System.Text.Json;
using System.Text.Json.Serialization;

namespace OpenCapsule.Common;

public enum Frequency { Hourly, Daily, Weekly, Manual }

/// <summary>Settings of the backup service, in %ProgramData%\OpenCapsule\settings.json.
/// Secrets (backup user's password, recovery key) are stored DPAPI-protected, never in clear text.</summary>
public sealed class AppSettings
{
    public string BoxHost { get; set; } = "";              // address or name of the box
    public string BoxName { get; set; } = "";              // the box's own name (Bonjour), shown to the user
    public string RepoId { get; set; } = "";               // ID of this PC's backup store on the box: identifies the box if its address changes
    public int DefaultsVersion { get; set; } = 0;          // which default exclusion set was merged in (UpgradeDefaults)
    public bool CheckPending { get; set; } = false;        // run a read-only repository check after the next backup (BUG-001)
    public bool FirstBackupConfirmed { get; set; } = true; // false right after setup: the first backup waits for the summary
    public string Share { get; set; } = "Backups";          // the backup user's SMB3 share on firmware 12b
    public string Folder { get; set; } = "OpenCapsule Windows";
    public string PcName { get; set; } = Environment.MachineName;
    public string User { get; set; } = "";                  // backup user from the box's web admin
    public string PasswordProtected { get; set; } = "";     // DPAPI
    public string RecoveryKeyProtected { get; set; } = "";  // DPAPI copy of the recovery key (repo password)
    public List<string> Paths { get; set; } = new();        // what to back up
    public List<string> Excludes { get; set; } = new() { "*.tmp", "~$*", "Thumbs.db", "$RECYCLE.BIN", "System Volume Information", "pagefile.sys", "hiberfil.sys", "swapfile.sys",
        // temporary files and caches that programs rebuild by themselves
        @"AppData\Local\Temp", @"AppData\Local\Microsoft\Windows\INetCache", @"AppData\Local\*\*\Cache", @"AppData\Local\*\*\Code Cache",
        @"AppData\Local\*\*\*\Cache", @"AppData\Local\CrashDumps", @"AppData\Local\NuGet\v3-cache", @"node_modules\.cache" };
    public Frequency Frequency { get; set; } = Frequency.Hourly;
    public bool Automatic { get; set; } = true;
    public bool OnBattery { get; set; } = false;
    public bool Paused { get; set; } = false;
    public int SpaceLimitGB { get; set; } = 0;              // 0 = no own limit
    public int ReminderDays { get; set; } = 7;
    public bool UseVss { get; set; } = true;
    public bool WholePc { get; set; } = false;               // milestone 2: Windows disk, for the recovery USB stick
    public int WholePcDays { get; set; } = 1;                // how often (days)
    public DateTime? SkipUntil { get; set; }

    /// <summary>Default exclusions, version 2 (BUG-001). Programs rebuild these, or they are huge disk images that
    /// change all the time. Shown and editable in Settings. Matched anywhere in a path (restic --iexclude).</summary>
    public static readonly string[] DefaultExcludesV2 =
    {
        // emulator and virtual machine disks
        @".android\avd", "*.qcow2", "*.vhd", "*.vhdx", "*.avhdx", "*.vmdk", "*.vdi", "*.vmem", "*.vmsn", "VirtualBox VMs",
        @"AppData\Local\Docker\wsl", @"AppData\Local\Android\Sdk", @".gradle\caches",
        // browser caches
        @"AppData\Local\*\*\User Data\*\Cache", @"AppData\Local\*\*\User Data\*\Code Cache", @"AppData\Local\*\*\User Data\*\GPUCache",
        @"AppData\Local\*\*\User Data\*\Service Worker\CacheStorage", @"AppData\Local\Mozilla\Firefox\Profiles\*\cache2",
        // developer packages and build output (rebuilt from source)
        "node_modules", @".nuget\packages", @".m2\repository", @"AppData\Local\npm-cache", @"AppData\Local\pip\cache", "__pycache__",
        @"bin\Debug", @"bin\Release", @"obj\Debug", @"obj\Release", @"target\debug", @"target\release", @"build\intermediates", ".next",
        // cloud folders: the files are already stored by the cloud service, and placeholders would be downloaded
        "OneDrive", "OneDrive - *", "iCloudDrive", "Dropbox\\.dropbox.cache",
    };

    /// <summary>Merges new default exclusions into saved settings once (existing users get them too).</summary>
    public bool UpgradeDefaults()
    {
        if (DefaultsVersion >= 2) return false;
        foreach (var x in DefaultExcludesV2) if (!Excludes.Contains(x, StringComparer.OrdinalIgnoreCase)) Excludes.Add(x);
        DefaultsVersion = 2;
        return true;
    }

    [JsonIgnore] public bool Configured => BoxHost != "" && User != "" && PasswordProtected != "" && RecoveryKeyProtected != "" && Paths.Count > 0;
    [JsonIgnore] public string ShareUnc => $@"\\{BoxHost}\{Share}";
    [JsonIgnore] public string RepoPath => TestRepo ?? $@"\\{BoxHost}\{Share}\{Folder}\{PcName}";
    /// <summary>Tests only (console run): OC_TEST_REPO = a local folder used instead of the box; no SMB sign-in.</summary>
    [JsonIgnore] public static string? TestRepo => Environment.GetEnvironmentVariable("OC_TEST_REPO") is { Length: > 0 } t ? t : null;

    public static string Dir => Environment.GetEnvironmentVariable("OC_DATA_DIR") is { Length: > 0 } d ? d   // tests only
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "OpenCapsule");
    public static string FilePath => Path.Combine(Dir, "settings.json");
    static readonly JsonSerializerOptions Json = new() { WriteIndented = true, Converters = { new JsonStringEnumConverter() } };

    public static AppSettings Load()
    {
        try { if (File.Exists(FilePath)) return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath), Json) ?? new(); }
        catch { }
        return new AppSettings();
    }

    public void Save()
    {
        Directory.CreateDirectory(Dir);
        var tmp = FilePath + ".new";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        File.Move(tmp, FilePath, true);
    }

    public static string ToJson(AppSettings s) => JsonSerializer.Serialize(s, Json);
    public static AppSettings? FromJson(string j) => JsonSerializer.Deserialize<AppSettings>(j, Json);
}
