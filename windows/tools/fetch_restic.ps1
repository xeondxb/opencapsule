# Downloads restic (BSD-2-Clause) from its official GitHub release and checks the SHA-256 against the
# release's SHA256SUMS. Puts restic.exe + LICENSE into third_party\restic\ (git-ignored binary).
param([string]$Version = "0.17.3")
$ErrorActionPreference = "Stop"
$dir = Join-Path $PSScriptRoot "..\third_party\restic"; New-Item -ItemType Directory -Force $dir | Out-Null
$base = "https://github.com/restic/restic/releases/download/v$Version"
$zip = "restic_${Version}_windows_amd64.zip"
Invoke-WebRequest "$base/$zip" -OutFile (Join-Path $dir $zip) -UseBasicParsing
$sums = (Invoke-WebRequest "$base/SHA256SUMS" -UseBasicParsing).Content
$want = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($zip) }) -replace '\s.*$',''
$got = (Get-FileHash (Join-Path $dir $zip) -Algorithm SHA256).Hash.ToLower()
if ($want -ne $got) { throw "SHA-256 mismatch for $zip (want $want, got $got)" }
Expand-Archive (Join-Path $dir $zip) -DestinationPath $dir -Force
Move-Item -Force (Join-Path $dir "restic_${Version}_windows_amd64.exe") (Join-Path $dir "restic.exe")
Invoke-WebRequest "https://raw.githubusercontent.com/restic/restic/v$Version/LICENSE" -OutFile (Join-Path $dir "LICENSE") -UseBasicParsing
Remove-Item (Join-Path $dir $zip)
"restic $Version ok, sha256 $got"
