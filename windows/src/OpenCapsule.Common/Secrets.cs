using System.Security.Cryptography;
using System.Text;

namespace OpenCapsule.Common;

/// <summary>DPAPI (machine scope): only this PC can decrypt; files stay in %ProgramData%\OpenCapsule,
/// which the installer restricts to SYSTEM and Administrators.</summary>
public static class Secrets
{
    static readonly byte[] Entropy = Encoding.UTF8.GetBytes("OpenCapsule Backup v1");

    public static string Protect(string clear) =>
        Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(clear), Entropy, DataProtectionScope.LocalMachine));

    public static string Unprotect(string protectedB64) =>
        protectedB64 == "" ? "" : Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(protectedB64), Entropy, DataProtectionScope.LocalMachine));

    /// <summary>Recovery key: 8 groups of 4 characters from an alphabet without look-alikes (I/1, O/0).</summary>
    public static string NewRecoveryKey()
    {
        const string abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var b = RandomNumberGenerator.GetBytes(32);
        var sb = new StringBuilder();
        for (int i = 0; i < 32; i++)
        {
            if (i > 0 && i % 4 == 0) sb.Append('-');
            sb.Append(abc[b[i] % abc.Length]);
        }
        return sb.ToString();   // 32 chars * 5 bits = 160 bits
    }
}
