using OpenCapsule.Service;

// OpenCapsule Backup service. Runs as LocalSystem (needed for VSS snapshots).
//   OpenCapsuleService.exe            as a Windows service (installed by the setup)
//   OpenCapsuleService.exe --console  in a console window (tests)
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(o => o.ServiceName = "OpenCapsule Backup");
builder.Services.AddSingleton<Engine>();
builder.Services.AddHostedService<Scheduler>();
builder.Services.AddHostedService<PipeServer>();
if (Microsoft.Extensions.Hosting.WindowsServices.WindowsServiceHelpers.IsWindowsService())
    builder.Logging.AddEventLog(s => s.SourceName = "OpenCapsule Backup");
var host = builder.Build();
try { System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.BelowNormal; } catch { }
host.Run();
