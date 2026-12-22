using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32;
using OpenCapsule.Common;

namespace OpenCapsule.Service;

/// <summary>Whole PC backup (milestone 2): the Windows disk's layout plus its volumes, so the recovery USB
/// stick can rebuild the disk. The EFI and reserved partitions are re-created on restore (boot files are
/// written new with bcdboot); see docs/milestone2_whole_pc.md.</summary>
public static class WholePc
{
    public static string Dir => Path.Combine(AppSettings.Dir, "wholepc");
    public static string LayoutFile => Path.Combine(Dir, "disk-layout.json");

    public sealed record Volume(string Letter, long Size, string FileSystem, string Label);

    /// <summary>Reads the layout of the disk that holds Windows and writes disk-layout.json (with a short
    /// readme for people). Returns the volumes with a drive letter to back up (NTFS only).</summary>
    public static List<Volume> CaptureLayout()
    {
        Directory.CreateDirectory(Dir);
        var winDrive = Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.Windows))![0];
        // Storage cmdlets give the GPT types and offsets; run in Windows PowerShell (always present)
        var ps = $@"$ErrorActionPreference='Stop'
$n=(Get-Partition -DriveLetter {winDrive}).DiskNumber
$d=Get-Disk -Number $n
$parts=Get-Partition -DiskNumber $n | Sort-Object Offset | ForEach-Object {{
  $v=$null; try {{ $v=$_ | Get-Volume -ErrorAction Stop }} catch {{}}
  [pscustomobject]@{{ number=$_.PartitionNumber; offset=$_.Offset; size=$_.Size; type=""$($_.Type)""; gpt_type=$_.GptType; mbr_type=$_.MbrType;
    letter=""$($_.DriveLetter)"".Trim([char]0); is_boot=$_.IsBoot; is_system=$_.IsSystem; is_active=$_.IsActive;
    file_system=$(if($v){{$v.FileSystem}}else{{''}}); label=$(if($v){{$v.FileSystemLabel}}else{{''}}) }} }}
[pscustomobject]@{{ created=(Get-Date).ToUniversalTime().ToString('o'); computer=$env:COMPUTERNAME; windows_drive='{winDrive}';
  disk=[pscustomobject]@{{ number=$n; model=$d.FriendlyName; size=$d.Size; guid=""$($d.Guid)""; serial=""$($d.SerialNumber)"".Trim(); partition_style=""$($d.PartitionStyle)""; logical_sector=$d.LogicalSectorSize }};
  partitions=@($parts) }} | ConvertTo-Json -Depth 5";
        var psi = new ProcessStartInfo("powershell.exe") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
        psi.ArgumentList.Add("-NoProfile"); psi.ArgumentList.Add("-NonInteractive"); psi.ArgumentList.Add("-Command"); psi.ArgumentList.Add(ps);
        using var p = Process.Start(psi)!;
        var json = p.StandardOutput.ReadToEnd(); var err = p.StandardError.ReadToEnd();
        p.WaitForExit(60000);
        if (p.ExitCode != 0 || string.IsNullOrWhiteSpace(json)) throw new InvalidOperationException("The disk layout could not be read: " + err.Trim());
        var node = JsonNode.Parse(json)!.AsObject();
        node["note"] = "Written by OpenCapsule Backup. The recovery USB stick uses it to re-create this disk's partitions. EFI and reserved partitions are re-created; boot files are written new with bcdboot.";
        File.WriteAllText(LayoutFile, node.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

        var vols = new List<Volume>();
        foreach (var part in node["partitions"]!.AsArray())
        {
            var letter = part!["letter"]?.GetValue<string>() ?? "";
            var fs = part["file_system"]?.GetValue<string>() ?? "";
            if (letter.Length == 1 && fs.Equals("NTFS", StringComparison.OrdinalIgnoreCase))
                vols.Add(new Volume(letter, part["size"]!.GetValue<long>(), fs, part["label"]?.GetValue<string>() ?? ""));
        }
        return vols;
    }

    /// <summary>Things Windows itself says not to back up, plus the usual ones (as restic --iexclude patterns).</summary>
    public static List<string> Excludes(string drive)
    {
        var x = new List<string>
        {
            $@"{drive}:\pagefile.sys", $@"{drive}:\hiberfil.sys", $@"{drive}:\swapfile.sys", $@"{drive}:\DumpStack.log.tmp",
            $@"{drive}:\$Recycle.Bin", $@"{drive}:\System Volume Information", $@"{drive}:\Windows\Temp\*",
            $@"{drive}:\Windows\SoftwareDistribution\Download\*", $@"{drive}:\Windows\memory.dmp", $@"{drive}:\Windows\Minidump\*",
            $@"{drive}:\Users\*\AppData\Local\Temp\*", $@"{drive}:\ProgramData\OpenCapsule\cache",
        };
        try
        {
            using var k = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\BackupRestore\FilesNotToBackup");
            if (k != null)
                foreach (var name in k.GetValueNames())
                    if (k.GetValue(name) is string[] list)
                        foreach (var raw in list)
                        {
                            var e = Environment.ExpandEnvironmentVariables(raw.Trim());
                            var recursive = e.EndsWith(" /s", StringComparison.OrdinalIgnoreCase);
                            if (recursive) e = e[..^3].TrimEnd();
                            if (e.StartsWith("\\")) e = drive + ":" + e;                    // "\pagefile.sys" style
                            if (e.Length < 3 || e[1] != ':' || char.ToUpperInvariant(e[0]) != char.ToUpperInvariant(drive[0])) continue;
                            if (e.Contains('%')) continue;                                    // unresolved per-user variable
                            x.Add(e);
                        }
        }
        catch { }
        return x.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }
}
