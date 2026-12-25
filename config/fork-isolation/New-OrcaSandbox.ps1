[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$UpstreamTag,
  [string]$ShareRoot = "D:\Users\xjin1\orca\isolation\sandbox-share",
  [string]$ConfigPath = "D:\Users\xjin1\orca\isolation\Orca-Isolated-Build.wsb",
  [string]$InstallerPath,
  [switch]$Launch
)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
if ($UpstreamTag -notmatch "^[A-Za-z0-9._-]+$") { throw "UpstreamTag contains unsupported characters." }
$scripts = Join-Path $ShareRoot "scripts"
$inputDir = Join-Path $ShareRoot "input"
$outputDir = Join-Path $ShareRoot "output"
New-Item -ItemType Directory -Force -Path $scripts,$inputDir,$outputDir | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "windows-sandbox\sandbox-entry.ps1") -Destination $scripts -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "Invoke-LightIsolatedRelease.ps1") -Destination $scripts -Force
if ($InstallerPath) {
  if (-not (Test-Path -LiteralPath $InstallerPath -PathType Leaf)) { throw "Installer not found: $InstallerPath" }
  Copy-Item -LiteralPath $InstallerPath -Destination $inputDir -Force
  Get-FileHash -Algorithm SHA256 -LiteralPath $InstallerPath | Format-List | Out-Host
}
$sandboxScript = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\Users\WDAGUtilityAccount\Desktop\share\scripts\sandbox-entry.ps1 -UpstreamTag $UpstreamTag -ShareRoot C:\Users\WDAGUtilityAccount\Desktop\share"
$config = '<Configuration><Networking>Enable</Networking><vGPU>Disable</vGPU><MemoryInMB>8192</MemoryInMB><ClipboardRedirection>Disable</ClipboardRedirection><AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput><PrinterRedirection>Disable</PrinterRedirection><ProtectedClient>Enable</ProtectedClient><MappedFolders><MappedFolder><HostFolder>__SHARE__</HostFolder><SandboxFolder>C:\Users\WDAGUtilityAccount\Desktop\share</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder></MappedFolders><LogonCommand><Command>__COMMAND__</Command></LogonCommand></Configuration>'
$config = $config.Replace("__SHARE__", [System.Security.SecurityElement]::Escape($ShareRoot)).Replace("__COMMAND__", [System.Security.SecurityElement]::Escape($sandboxScript))
[IO.File]::WriteAllText($ConfigPath, $config, (New-Object Text.UTF8Encoding($false)))
Write-Host "Sandbox config: $ConfigPath"
Write-Host "Shared folder: $ShareRoot"
Write-Host "Result folder: $outputDir"
if ($InstallerPath) { Write-Host "Candidate installer copied to sandbox input for disposable GUI smoke test." }
$sandboxExe = "C:\Windows\System32\WindowsSandbox.exe"
if (-not (Test-Path -LiteralPath $sandboxExe)) {
  Write-Host "Windows Sandbox is not enabled. In an elevated PowerShell run config\fork-isolation\Enable-WindowsSandbox.ps1, restart Windows, then run this script again."
  return
}
if ($Launch) { Start-Process -FilePath $sandboxExe -ArgumentList (""" + $ConfigPath + """); Write-Host "Disposable sandbox started. Host desktop Orca instances are not used by the build." }
else { Write-Host "Ready. Double-click $ConfigPath or rerun with -Launch." }
