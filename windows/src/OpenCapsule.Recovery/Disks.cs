using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace OpenCapsule.Recovery;

/// <summary>Lists physical disks (number, model, size, bus, GPT disk id) through the Windows storage
/// IOCTLs, so it works in Windows PE without PowerShell or WMI.</summary>
static class Disks
{
    public sealed record Disk(int Number, string Model, long Size, string Bus, bool Removable, Guid? GptId)
    {
        public string SizeText => Size >= 1L << 40 ? $"{Size / (double)(1L << 40):0.0} TB" : $"{Size / (double)(1L << 30):0} GB";
    }

    public static List<Disk> List()
    {
        var res = new List<Disk>();
        for (int n = 0; n < 32; n++)
        {
            using var h = CreateFile($@"\\.\PhysicalDrive{n}", 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (h.IsInvalid) continue;
            long size = 0;
            var geo = new byte[256];
            if (DeviceIoControl(h, 0x700A0, IntPtr.Zero, 0, geo, geo.Length, out _, IntPtr.Zero))   // IOCTL_DISK_GET_DRIVE_GEOMETRY_EX
                size = BitConverter.ToInt64(geo, 24);
            string model = "", bus = "";
            bool removable = false;
            var q = new byte[12];                                                                    // StorageDeviceProperty, PropertyStandardQuery
            var d = new byte[1024];
            if (DeviceIoControl(h, 0x2D1400, q, q.Length, d, d.Length, out _, IntPtr.Zero))       // IOCTL_STORAGE_QUERY_PROPERTY
            {
                removable = d[10] != 0;
                int vendorOff = BitConverter.ToInt32(d, 12), productOff = BitConverter.ToInt32(d, 16);
                int busType = BitConverter.ToInt32(d, 28);
                model = (Str(d, vendorOff) + " " + Str(d, productOff)).Trim();
                bus = busType switch { 7 => "USB", 17 => "NVMe", 11 => "SATA", 3 => "ATA", 1 => "SCSI", 10 => "SAS", 8 => "RAID", 15 => "Virtual", 18 => "SD", 12 => "SD", _ => "other" };
            }
            Guid? gpt = null;
            var lay = new byte[4096 * 4];
            if (DeviceIoControl(h, 0x70050, IntPtr.Zero, 0, lay, lay.Length, out _, IntPtr.Zero)    // IOCTL_DISK_GET_DRIVE_LAYOUT_EX
                && BitConverter.ToInt32(lay, 0) == 1)                                                // PARTITION_STYLE_GPT
                gpt = new Guid(lay.AsSpan(8, 16));
            res.Add(new Disk(n, model == "" ? "Disk" : model, size, bus, removable, gpt));
        }
        return res;
    }

    static string Str(byte[] d, int off)
    {
        if (off <= 0 || off >= d.Length) return "";
        int end = Array.IndexOf(d, (byte)0, off);
        return System.Text.Encoding.ASCII.GetString(d, off, (end < 0 ? d.Length : end) - off).Trim();
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(SafeFileHandle h, uint code, IntPtr inBuf, int inSize, byte[] outBuf, int outSize, out int ret, IntPtr ov);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(SafeFileHandle h, uint code, byte[] inBuf, int inSize, byte[] outBuf, int outSize, out int ret, IntPtr ov);
}
