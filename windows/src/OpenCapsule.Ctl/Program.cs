using System.Text.Json;
using System.Text.Json.Nodes;
using OpenCapsule.Common;

// occtl: command line for the OpenCapsule Backup service (tests and power users).
//   occtl status | backup-now [--wait] | cancel | skip | pause on|off | history | discover | settings
//   occtl setup <host> <user> <folder>[;<folder>...]       (password from OC_BOX_PASSWORD; prints the new recovery key)
//   occtl snapshots | ls <snapshot> [<folder>] | restore <snapshot> <target|original> <path> [<path> ...]
//   occtl set <key> <value>        (frequency hourly|daily|weekly|manual, automatic, on_battery, space_limit_gb, use_vss)
var a = args;
if (a.Length == 0) { Console.WriteLine("usage: occtl status|backup-now [--wait]|cancel|skip|pause on|off|history|discover|settings|setup|snapshots|ls|restore|set"); return 2; }
JsonObject R(string cmd, JsonObject? o = null, int t = 600000) => Pipe.Call(cmd, o, t);
int Show(JsonObject o) { Console.WriteLine(o.ToJsonString(new JsonSerializerOptions { WriteIndented = true })); return o["ok"]?.GetValue<bool>() == true ? 0 : 1; }
try
{
    switch (a[0])
    {
        case "backup-now":
            {
                var o = R("backup-now");
                if (!(o["ok"]?.GetValue<bool>() ?? false) || !a.Contains("--wait")) return Show(o);
                Thread.Sleep(1500);
                string last = "";
                while (true)
                {
                    var s = R("status")["status"]!;
                    var msg = $"{s["State"]}: {s["Message"]}";
                    if (msg != last) { Console.WriteLine($"{DateTime.Now:HH:mm:ss} {msg}"); last = msg; }
                    if (s["State"]!.GetValue<string>() != "backing-up") return s["LastResult"]?.GetValue<string>() == "ok" ? 0 : 1;
                    Thread.Sleep(2000);
                }
            }
        case "pause": return Show(R("pause", new JsonObject { ["on"] = a.Length > 1 && a[1] == "on" }));
        case "setup":
            return Show(R("setup", new JsonObject
            {
                ["host"] = a[1], ["user"] = a[2], ["password"] = Environment.GetEnvironmentVariable("OC_BOX_PASSWORD") ?? "",
                ["paths"] = new JsonArray(a[3].Split(';').Select(p => (JsonNode)p).ToArray()),
                ["recovery_key"] = Environment.GetEnvironmentVariable("OC_RECOVERY_KEY"),
            }));
        case "ls": return Show(R("ls", new JsonObject { ["snapshot"] = a[1], ["dir"] = a.Length > 2 ? a[2] : "" }));
        case "restore":
            return Show(R("restore", new JsonObject
            {
                ["snapshot"] = a[1], ["target"] = a[2] == "original" ? "" : a[2],
                ["items"] = new JsonArray(a.Skip(3).Select(p => (JsonNode)p).ToArray()),
            }));
        case "set":
            {
                JsonNode v = a[2] is "true" or "false" ? JsonValue.Create(a[2] == "true") : int.TryParse(a[2], out var n) ? JsonValue.Create(n) : JsonValue.Create(a[2]);
                return Show(R("set", new JsonObject { [a[1]] = v }));
            }
        default: return Show(R(a[0]));
    }
}
catch (TimeoutException) { Console.Error.WriteLine("The OpenCapsule Backup service is not running."); return 3; }
