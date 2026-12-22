; OpenCapsule Backup for Windows: installer (Inno Setup 6). Built by tools\build.ps1.
#define AppVersion "0.1.4"
[Setup]
AppId={{5B1C7A3E-0C2B-4C59-9E4F-6F0C0A51CA01}
AppName=OpenCapsule Backup
AppVersion={#AppVersion}
AppPublisher=OpenCapsule (hobby project, no warranty)
DefaultDirName={autopf}\OpenCapsule Backup
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\out
OutputBaseFilename=OpenCapsuleBackupSetup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
LicenseFile=..\DISCLAIMER.md
WizardStyle=modern
SetupIconFile=..\assets\OpenCapsule.ico
UninstallDisplayIcon={app}\OpenCapsuleBackup.exe
UninstallDisplayName=OpenCapsule Backup
MinVersion=10.0

[Files]
Source: "..\out\publish\OpenCapsuleService.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\out\publish\OpenCapsuleBackup.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\out\publish\occtl.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\third_party\restic\restic.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\third_party\restic\LICENSE"; DestDir: "{app}\licences"; DestName: "restic-LICENSE.txt"
Source: "..\DISCLAIMER.md"; DestDir: "{app}"; DestName: "DISCLAIMER.txt"

[Dirs]
; settings, secrets (DPAPI) and logs: SYSTEM and Administrators only
Name: "{commonappdata}\OpenCapsule"; Permissions: admins-full system-full

[Run]
Filename: "{sys}\sc.exe"; Parameters: "create ""OpenCapsule Backup"" binPath= ""\""{app}\OpenCapsuleService.exe\"""" start= auto DisplayName= ""OpenCapsule Backup"""; Flags: runhidden
Filename: "{sys}\sc.exe"; Parameters: "description ""OpenCapsule Backup"" ""Backs this PC up to an OpenCapsule box (hobby project, no warranty)."""; Flags: runhidden
Filename: "{sys}\sc.exe"; Parameters: "failure ""OpenCapsule Backup"" reset= 86400 actions= restart/60000/restart/60000/restart/600000"; Flags: runhidden
Filename: "{sys}\icacls.exe"; Parameters: """{commonappdata}\OpenCapsule"" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F"; Flags: runhidden
Filename: "{sys}\sc.exe"; Parameters: "start ""OpenCapsule Backup"""; Flags: runhidden
Filename: "{app}\OpenCapsuleBackup.exe"; Parameters: "--status"; Description: "Open OpenCapsule Backup"; Flags: postinstall nowait skipifsilent runasoriginaluser

[Registry]
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "OpenCapsuleBackup"; ValueData: """{app}\OpenCapsuleBackup.exe"""; Flags: uninsdeletevalue

[UninstallRun]
Filename: "{sys}\sc.exe"; Parameters: "stop ""OpenCapsule Backup"""; Flags: runhidden; RunOnceId: "StopSvc"
Filename: "{sys}\taskkill.exe"; Parameters: "/f /im OpenCapsuleBackup.exe"; Flags: runhidden; RunOnceId: "KillTray"
Filename: "{sys}\sc.exe"; Parameters: "delete ""OpenCapsule Backup"""; Flags: runhidden; RunOnceId: "DeleteSvc"

[Messages]
FinishedLabel=OpenCapsule Backup is installed. Set it up from the tray icon. The backups on the box are never deleted by uninstalling.

[Code]
{ Upgrade: stop the running service, tray icon and engine so their files can be replaced. Settings, recovery
  key and history in ProgramData are kept. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var rc: Integer;
begin
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop "OpenCapsule Backup"', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im OpenCapsuleBackup.exe', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im restic.exe', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Sleep(3000);
  Result := '';
end;
