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
  # Node 24 portable runtime, matching package.json engines. Prefer host-prepared cache in mapped share.
  $nodeDir = Join-Path $tools "node-v24.14.0-win-x64"
  if (-not (Test-Path (Join-Path $nodeDir "node.exe"))) {
    $zip = Join-Path $tools "node.zip"
    $cachedNode = Join-Path $ShareRoot "tools\node-v24.14.0-win-x64.zip"
    if (Test-Path -LiteralPath $cachedNode) { Copy-Item -LiteralPath $cachedNode -Destination $zip -Force } else { Download "https://nodejs.org/dist/v24.14.0/node-v24.14.0-win-x64.zip" $zip }
    Expand-Archive -LiteralPath $zip -DestinationPath $tools -Force; Remove-Item $zip -Force
  }
  # Git from host-prepared cache. Archive builds need it for the CLI build-identity rev-parse check.
  $sourceZip = Join-Path $ShareRoot "input\orca-source.zip"
  $gitDir = Join-Path $tools "git"
  if (-not (Test-Path (Join-Path $gitDir "cmd\git.exe"))) {
    $zip = Join-Path $tools "mingit.zip"
    $cachedGit = Join-Path $ShareRoot "tools\MinGit-2.56.1.2-64-bit.zip"
    if (Test-Path -LiteralPath $cachedGit) { Copy-Item -LiteralPath $cachedGit -Destination $zip -Force } else { Download "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip" $zip }
    New-Item -ItemType Directory -Force -Path $gitDir | Out-Null; Expand-Archive -LiteralPath $zip -DestinationPath $gitDir -Force; Remove-Item $zip -Force
  }
  $env:Path = "$nodeDir;$gitDir\cmd;" + $env:Path
  $env:ELECTRON_RUN_AS_NODE = ""
  $npmPrefix = Join-Path $tools "npm-global"
  $env:npm_config_prefix = $npmPrefix
  New-Item -ItemType Directory -Force -Path $npmPrefix | Out-Null
  & (Join-Path $nodeDir "npm.cmd") install --global pnpm@12.18.0 --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "pnpm bootstrap failed." }
  $env:Path = "$npmPrefix;" + $env:Path
  function Step([string]$Name, [scriptblock]$Command) {
    Write-Host "STEP $Name"
    $saved = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    & $Command 2>&1 | ForEach-Object { Write-Host $_ }
    $code = $LASTEXITCODE; $ErrorActionPreference = $saved
    if ($code -ne 0) { throw "$Name failed ($code)" }
  }
  $repo = Join-Path $work "orca-enhanced-multi-agent"
  $manifestPath = $null
  if (Test-Path -LiteralPath $sourceZip) {
    Write-Host "Extracting mapped committed source archive (GitHub clone not required)."
    New-Item -ItemType Directory -Force -Path $repo | Out-Null
    Expand-Archive -LiteralPath $sourceZip -DestinationPath $repo -Force
    $package = Get-Content -Raw (Join-Path $repo "package.json") | ConvertFrom-Json
    $sourceCommitPath = Join-Path $ShareRoot "input\orca-source.commit"
    $archiveCommit = if (Test-Path -LiteralPath $sourceCommitPath) { (Get-Content -Raw $sourceCommitPath).Trim() } else { "unknown" }
    # Materialize a real local git snapshot so CLI build identity can resolve a full HEAD hash.
    $savedGitEA = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    & git -C $repo init -q; if ($LASTEXITCODE -ne 0) { throw "git init failed" }
    & git -C $repo config user.email "sandbox@localhost"; & git -C $repo config user.name "Orca Sandbox"
    & git -C $repo add -A; if ($LASTEXITCODE -ne 0) { throw "git add snapshot failed" }
    & git -C $repo commit -q -m "Sandbox snapshot of $archiveCommit"; if ($LASTEXITCODE -ne 0) { throw "git snapshot commit failed" }
    $snapshotCommit = (& git -C $repo rev-parse HEAD).Trim(); $ErrorActionPreference = $savedGitEA
    Write-Host "Sandbox git snapshot: $snapshotCommit (source archive $archiveCommit)"
    # Disposable sandbox has no Visual Studio C++ build tools; skip native postinstall and run the JS-only build prerequisites explicitly.
    Step "pnpm install --frozen-lockfile --ignore-scripts" { pnpm --dir $repo install --frozen-lockfile --ignore-scripts }
    Step "build workspace packages" { node (Join-Path $repo "config\scripts\workspace-package-build\build-workspace-packages.mjs") }
    $bunDir = Join-Path $repo "node_modules\bun\bin"; New-Item -ItemType Directory -Force -Path $bunDir | Out-Null
    $cachedBun = Join-Path $ShareRoot "tools\bun-1.5.0-win-x64.exe"
    if (Test-Path -LiteralPath $cachedBun) {
      Copy-Item -LiteralPath $cachedBun -Destination (Join-Path $bunDir "bun.exe") -Force; Copy-Item -LiteralPath $cachedBun -Destination (Join-Path $bunDir "bunx.exe") -Force
      # Warm the 160 MB binary once so the build's 2-second version probe does not time out on cold VM I/O.
      Write-Host "Warm cached Bun runtime"
      & (Join-Path $bunDir "bun.exe") --version | ForEach-Object { Write-Host $_ }
      if ($LASTEXITCODE -ne 0) { throw "Cached Bun runtime failed to start ($LASTEXITCODE)." }
    } else { Step "install Bun binary" { node (Join-Path $repo "node_modules\bun\install.js") } }
    Step "build:cli" { pnpm --dir $repo run build:cli }
    Step "desktop build" { Push-Location $repo; try { node (Join-Path $repo "config\scripts\desktop-build\execution\run-electron-vite-build.mjs") } finally { Pop-Location } }
    Step "collaboration tests" { pnpm --dir $repo exec vitest run --config config/vitest.config.ts src/main/runtime/rpc/methods/bot-group-collaboration.test.ts src/renderer/src/components/bots/BotGroupTaskPool.test.tsx src/renderer/src/components/bots/bot-output-files.test.ts src/renderer/src/components/bots/BotGroupProgressBoard.test.tsx src/renderer/src/components/bots/bot-group-workflow.test.tsx }
    $manifestPath = Join-Path $out ("manifest-" + $UpstreamTag + ".json")
    @{ upstreamTag = $UpstreamTag; packageVersion = $package.version; source = "mapped committed source archive"; sourceCommit = $archiveCommit; snapshotCommit = $snapshotCommit; sandboxed = $true; createdAt = (Get-Date).ToString("o") } | ConvertTo-Json | Set-Content -Encoding UTF8 $manifestPath
  } else {
    if (-not (Test-Path $repo)) {
      $bundle = Join-Path $ShareRoot "input\orca-source.bundle"
      if (Test-Path -LiteralPath $bundle) {
        Write-Host "Cloning fork from mapped source bundle."
        & git clone --branch poc/bot-group-enhanced $bundle $repo 2>&1 | ForEach-Object { Write-Host $_ }
        if ($LASTEXITCODE -ne 0) { throw "Bundle clone failed ($LASTEXITCODE)." }
      } else {
        $cloned = $false
        for ($attempt = 1; $attempt -le 3 -and -not $cloned; $attempt += 1) {
          if (Test-Path $repo) { Remove-Item -LiteralPath $repo -Recurse -Force -ErrorAction SilentlyContinue }
          Write-Host "Clone fork attempt $attempt/3"
          $savedErrorAction = $ErrorActionPreference; $ErrorActionPreference = "Continue"
          & git -c http.version=HTTP/1.1 -c http.postBuffer=524288000 clone --branch poc/bot-group-enhanced --single-branch https://github.com/xjin1070/orca-enhanced-multi-agent.git $repo 2>&1 | ForEach-Object { Write-Host $_ }
          $cloneExit = $LASTEXITCODE; $ErrorActionPreference = $savedErrorAction
          if ($cloneExit -eq 0) { $cloned = $true } else { Start-Sleep -Seconds (5 * $attempt) }
        }
        if (-not $cloned) { throw "Fork clone failed after 3 attempts." }
      }
    }
    & git -C $repo remote get-url upstream 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { & git -C $repo remote add upstream https://github.com/stablyai/orca.git }
    $isolation = Join-Path $work "isolation"
    & (Join-Path $ShareRoot "scripts\Invoke-LightIsolatedRelease.ps1") -UpstreamTag $UpstreamTag -Repo $repo -IsolationRoot $isolation -ForkRef "poc/bot-group-enhanced" -RemoveAfter
    if (-not $?) { throw "Isolated build script failed." }
    $manifest = Get-ChildItem (Join-Path $isolation "artifacts") -Recurse -Filter manifest.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($manifest) { $manifestPath = $manifest.FullName }
  }
  if ($manifestPath) {
    $manifestDest = Join-Path $out ("manifest-" + $UpstreamTag + ".json")
    if ([IO.Path]::GetFullPath($manifestPath) -ne [IO.Path]::GetFullPath($manifestDest)) { Copy-Item $manifestPath $manifestDest -Force }
  }
  # Core isolated build and regression tests succeeded; persist this before optional GUI smoke.
  "SANDBOX_BUILD_OK $UpstreamTag" | Set-Content -Encoding UTF8 (Join-Path $out ("result-" + $UpstreamTag + ".txt"))
  # Optional disposable installer/GUI smoke, bounded so a silent installer prompt cannot hang the sandbox.
  $smokeResult = "not-run"
  $installer = Get-ChildItem (Join-Path $ShareRoot "input") -Filter "Orca-Enhanced-Setup-*.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($installer) {
    try {
      $localInstaller = Join-Path $work $installer.Name
      Write-Host "Copying candidate installer into disposable VM: $($installer.Name)"
      Copy-Item -LiteralPath $installer.FullName -Destination $localInstaller -Force
      Write-Host "Testing installer inside disposable sandbox: $($installer.Name)"
      $setup = Start-Process -FilePath $localInstaller -ArgumentList "/S" -PassThru
      if (-not $setup.WaitForExit(180000)) { & taskkill.exe /PID $setup.Id /T /F | Out-Null; throw "installer did not exit within 180 seconds" }
      if ($setup.ExitCode -ne 0) { throw "Installer exit $($setup.ExitCode)" }
      $installed = Join-Path $env:LOCALAPPDATA "Programs\Orca-Enhanced\Orca.exe"
      if (-not (Test-Path -LiteralPath $installed)) { throw "Installed Orca.exe missing." }
      $profile = Join-Path $work "smoke-profile"
      $app = Start-Process -FilePath $installed -ArgumentList "--user-data-dir=$profile","--orca-collab-identity","--orca-background-open" -PassThru; Start-Sleep -Seconds 18
      $main = Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
      if (-not $main) { throw "Installed app did not create a window." }
      if (-not $main.Responding) { throw "Installed app window is not responding." }
      $smokeResult = "GUI_SMOKE_OK title=$($main.MainWindowTitle) responding=$($main.Responding)"
      Write-Host $smokeResult
      Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$env:LOCALAPPDATA\Programs\Orca-Enhanced\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
    } catch {
      $smokeResult = "GUI_SMOKE_FAILED $($_.Exception.Message)"
      Write-Host $smokeResult
    }
  }
  $smokeResult | Set-Content -Encoding UTF8 (Join-Path $out ("gui-smoke-" + $UpstreamTag + ".txt"))
  Start-Process shutdown.exe -ArgumentList "/s /t 8 /f" -WindowStyle Hidden -ErrorAction SilentlyContinue
} catch {
  "SANDBOX_BUILD_FAILED $UpstreamTag : $($_.Exception.Message)" | Set-Content -Encoding UTF8 (Join-Path $out ("result-" + $UpstreamTag + ".txt"))
  # Shut down this disposable VM after writing logs so failed runs never leave a protected window behind.
  Start-Process shutdown.exe -ArgumentList "/s /t 8 /f" -WindowStyle Hidden -ErrorAction SilentlyContinue
  throw
} finally { Stop-Transcript | Out-Null }
