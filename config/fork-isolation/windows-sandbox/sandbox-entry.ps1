param(
  [Parameter(Mandatory=$true)][string]$UpstreamTag,
  [Parameter(Mandatory=$true)][string]$ShareRoot
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$work = Join-Path $env:USERPROFILE "OrcaIsolatedWork"
$tools = Join-Path $work "tools"
$out = Join-Path $ShareRoot "output"
New-Item -ItemType Directory -Force -Path $work,$tools,$out | Out-Null
$transcript = Join-Path $out ("sandbox-" + $UpstreamTag + "-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $transcript -Force | Out-Null
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  function Download([string]$Url,[string]$Dest) {
    Write-Host "Download $Url"
    & curl.exe --ssl-no-revoke --location --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 --connect-timeout 30 --speed-limit 2048 --speed-time 30 --max-time 900 --output $Dest $Url
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Dest)) { throw "Download failed ($LASTEXITCODE): $Url" }
  }
  # Node 24 portable runtime, matching package.json engines.
  $nodeDir = Join-Path $tools "node-v24.14.0-win-x64"
  if (-not (Test-Path (Join-Path $nodeDir "node.exe"))) {
    $zip = Join-Path $tools "node.zip"; Download "https://nodejs.org/dist/v24.14.0/node-v24.14.0-win-x64.zip" $zip; Expand-Archive -LiteralPath $zip -DestinationPath $tools -Force; Remove-Item $zip -Force
  }
  # Git for Windows MinGit, resolved from the official latest release assets.
  $gitDir = Join-Path $tools "git"
  if (-not (Test-Path (Join-Path $gitDir "cmd\git.exe"))) {
    $release = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/git-for-windows/git/releases/latest" -Headers @{ "User-Agent" = "Orca-Isolation" } -TimeoutSec 120
    $asset = $release.assets | Where-Object { $_.name -match "^MinGit-.*-64-bit\.zip$" } | Select-Object -First 1
    if (-not $asset) { throw "No MinGit x64 zip found in latest Git for Windows release." }
    $zip = Join-Path $tools "mingit.zip"; Download $asset.browser_download_url $zip; New-Item -ItemType Directory -Force -Path $gitDir | Out-Null; Expand-Archive -LiteralPath $zip -DestinationPath $gitDir -Force; Remove-Item $zip -Force
  }
  $env:Path = "$nodeDir;$gitDir\cmd;" + $env:Path
  $env:ELECTRON_RUN_AS_NODE = ""
  $npmPrefix = Join-Path $tools "npm-global"
  $env:npm_config_prefix = $npmPrefix
  New-Item -ItemType Directory -Force -Path $npmPrefix | Out-Null
  & (Join-Path $nodeDir "npm.cmd") install --global pnpm@12.18.0 --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "pnpm bootstrap failed." }
  $env:Path = "$npmPrefix;" + $env:Path
  $repo = Join-Path $work "orca-enhanced-multi-agent"
  if (-not (Test-Path $repo)) { git clone --branch poc/bot-group-enhanced https://github.com/xjin1070/orca-enhanced-multi-agent.git $repo; if ($LASTEXITCODE -ne 0) { throw "Fork clone failed." } }
  $isolation = Join-Path $work "isolation"
  & (Join-Path $ShareRoot "scripts\Invoke-LightIsolatedRelease.ps1") -UpstreamTag $UpstreamTag -Repo $repo -IsolationRoot $isolation -ForkRef "poc/bot-group-enhanced" -RemoveAfter
  if (-not $?) { throw "Isolated build script failed." }
  $manifest = Get-ChildItem (Join-Path $isolation "artifacts") -Recurse -Filter manifest.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($manifest) { Copy-Item $manifest.FullName (Join-Path $out ("manifest-" + $UpstreamTag + ".json")) -Force }
  # Optional disposable GUI/installer smoke: candidate installer supplied by host in share\input.
  $installer = Get-ChildItem (Join-Path $ShareRoot "input") -Filter "Orca-Enhanced-Setup-*.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($installer) {
    Write-Host "Testing installer inside disposable sandbox: $($installer.Name)"
    $setup = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait; if ($setup.ExitCode -ne 0) { throw "Installer exit $($setup.ExitCode)" }
    $installed = Join-Path $env:LOCALAPPDATA "Programs\Orca-Enhanced\Orca.exe"
    if (-not (Test-Path -LiteralPath $installed)) { throw "Installed Orca.exe missing." }
    $profile = Join-Path $work "smoke-profile"
    $app = Start-Process -FilePath $installed -ArgumentList "--user-data-dir=$profile","--orca-collab-identity","--orca-background-open" -PassThru; Start-Sleep -Seconds 18
    $main = Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $main) { throw "Installed app did not create a window." }
    Write-Host ("GUI_SMOKE title=" + $main.MainWindowTitle + " responding=" + $main.Responding)
    if (-not $main.Responding) { throw "Installed app window is not responding." }
    Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$env:LOCALAPPDATA\Programs\Orca-Enhanced\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
  }
  "SANDBOX_BUILD_OK $UpstreamTag" | Set-Content -Encoding UTF8 (Join-Path $out ("result-" + $UpstreamTag + ".txt"))
} catch {
  "SANDBOX_BUILD_FAILED $UpstreamTag : $($_.Exception.Message)" | Set-Content -Encoding UTF8 (Join-Path $out ("result-" + $UpstreamTag + ".txt")); throw
} finally { Stop-Transcript | Out-Null }
