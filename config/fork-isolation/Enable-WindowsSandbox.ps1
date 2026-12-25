#Requires -RunAsAdministrator
[CmdletBinding()]
param([switch]$NoRestart)
$ErrorActionPreference = "Stop"
Write-Host "Enabling Windows Sandbox. This changes Windows optional features and normally requires a restart."
$result = Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart:$true
$result | Select-Object RestartNeeded,Online | Format-List | Out-Host
if ($result.RestartNeeded -and -not $NoRestart) { Write-Host "Restart Windows, then run New-OrcaSandbox.ps1 -UpstreamTag <tag> -Launch." } else { Write-Host "Feature request completed. If WindowsSandbox.exe is absent, restart Windows first." }
