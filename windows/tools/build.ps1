# Builds the three programs (self-contained, single file) and the installer.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$pub = Join-Path $root "out\publish"
foreach ($p in "OpenCapsule.Service", "OpenCapsule.Tray", "OpenCapsule.Ctl") {
  dotnet publish (Join-Path $root "src\$p") -c Release -o $pub -p:DebugType=none
  if ($LASTEXITCODE) { throw "build of $p failed" }
}
if (-not (Test-Path (Join-Path $root "third_party\restic\restic.exe"))) { throw "restic.exe missing: run tools\fetch_restic.ps1" }
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 not found" }
& $iscc (Join-Path $root "installer\OpenCapsuleBackup.iss")
if ($LASTEXITCODE) { throw "installer build failed" }
Get-ChildItem (Join-Path $root "out\OpenCapsuleBackupSetup-*.exe") | ForEach-Object { "$($_.Name)  $($_.Length) bytes  sha256 $((Get-FileHash $_ -Algorithm SHA256).Hash)" }
