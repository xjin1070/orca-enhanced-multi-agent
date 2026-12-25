[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$UpstreamTag,
  [string]$Repo = "D:\Users\xjin1\orca\orca-poc",
  [string]$IsolationRoot = "D:\Users\xjin1\orca\isolation",
  [string]$ForkRef = "poc/bot-group-enhanced",
  [switch]$PlanOnly,
  [switch]$SkipInstall,
  [switch]$SkipBuild,
  [switch]$SkipTests,
  [switch]$RemoveAfter
)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
function Run([string]$File, [string[]]$Arguments) {
  Write-Host ("> " + $File + " " + ($Arguments -join " "))
  if ($PlanOnly) { return }
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE): $File $($Arguments -join " ")" }
}
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$safeTag = $UpstreamTag -replace "[^A-Za-z0-9._-]", "_"
$branch = "iso/$safeTag-$stamp"
$worktree = Join-Path $IsolationRoot "worktrees\$safeTag-$stamp"
$artifact = Join-Path $IsolationRoot "artifacts\$safeTag-$stamp"
$logs = Join-Path $artifact "logs"
Write-Host "Upstream tag : $UpstreamTag"
Write-Host "Isolated tree: $worktree"
Write-Host "Artifacts    : $artifact"
Write-Host "No desktop shortcut, installed Orca, private profile or running process will be modified."
if ($PlanOnly) {
  Write-Host "PLAN: fetch upstream tag, create temporary worktree/branch, merge, resolve README/package conflicts, pnpm install, build CLI + desktop, run focused tests."
  return
}
New-Item -ItemType Directory -Force -Path (Split-Path $worktree -Parent), $logs | Out-Null
& git -C $Repo rev-parse --verify --quiet "refs/tags/$UpstreamTag" | Out-Null
if ($LASTEXITCODE -ne 0) { Run "git" @("-C", $Repo, "fetch", "upstream", "refs/tags/$UpstreamTag`:refs/tags/$UpstreamTag") }
Run "git" @("-C", $Repo, "worktree", "add", "-b", $branch, $worktree, $ForkRef)
function RunGitShow([string]$Spec) {
  $out = & git -C $worktree show $Spec
  if ($LASTEXITCODE -ne 0) { throw "Cannot read $Spec from upstream tag." }
  return ($out -join "`n")
}
$upstreamPkg = (RunGitShow "$UpstreamTag^{}:package.json") | ConvertFrom-Json
$isAncestor = $false
& git -C $worktree merge-base --is-ancestor "refs/tags/$UpstreamTag" HEAD
if ($LASTEXITCODE -eq 0) { $isAncestor = $true }
if (-not $isAncestor) {
  & git -C $worktree merge --no-ff --no-commit "$UpstreamTag^{}"
  if ($LASTEXITCODE -ne 0) {
    $unmerged = @(& git -C $worktree diff --name-only --diff-filter=U)
    $unexpected = @($unmerged | Where-Object { $_ -notin @("README.md", "package.json") })
    if ($unexpected.Count -gt 0) { throw "Unresolved upstream conflicts need review in $worktree`: $($unexpected -join ', ')" }
    if ($unmerged -contains "README.md") { Run "git" @("-C", $worktree, "checkout", "--ours", "README.md"); Run "git" @("-C", $worktree, "add", "README.md") }
    if ($unmerged -contains "package.json") {
      $text = Get-Content -Raw (Join-Path $worktree "package.json")
      $oursPattern = "(?s)<<<<<<< [^\r\n]+\r?\n(.*?)=======\r?\n.*?>>>>>>> [^\r\n]+"
      $text = [regex]::Replace($text, $oursPattern, { param($m) $m.Groups[1].Value })
      $text = [regex]::Replace($text, '"version"\s*:\s*"[^"]+"', '"version": "' + $upstreamPkg.version + '"', 1)
      [IO.File]::WriteAllText((Join-Path $worktree "package.json"), $text, (New-Object Text.UTF8Encoding($false)))
      Run "git" @("-C", $worktree, "add", "package.json")
    }
  }
  & git -C $worktree commit -m "Merge upstream $UpstreamTag into isolated collaboration build" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Isolated merge commit failed." }
}
$head = (& git -C $worktree rev-parse HEAD).Trim()
$env:ELECTRON_RUN_AS_NODE = ""
if (-not $SkipInstall) { Run "pnpm" @("--dir", $worktree, "install", "--frozen-lockfile") }
if (-not $SkipBuild) {
  Run "pnpm" @("--dir", $worktree, "run", "build:cli")
  Run "node" @((Join-Path $worktree "config\scripts\desktop-build\execution\run-electron-vite-build.mjs"))
}
if (-not $SkipTests) {
  Run "pnpm" @("--dir", $worktree, "exec", "vitest", "run", "--config", "config/vitest.config.ts", "src/main/runtime/rpc/methods/bot-group-collaboration.test.ts", "src/renderer/src/components/bots/BotGroupTaskPool.test.tsx", "src/renderer/src/components/bots/bot-output-files.test.ts", "src/renderer/src/components/bots/BotGroupProgressBoard.test.tsx", "src/renderer/src/components/bots/bot-group-workflow.test.tsx")
}
$manifest = @{ upstreamTag = $UpstreamTag; upstreamVersion = $upstreamPkg.version; isolatedCommit = $head; worktree = $worktree; artifacts = $artifact; createdAt = (Get-Date).ToString("o"); desktopUntouched = $true }
$manifest | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $artifact "manifest.json")
Write-Host "Isolated build complete: $head"
Write-Host "Manifest: $(Join-Path $artifact 'manifest.json')"
if ($RemoveAfter -and -not $PlanOnly) { Run "git" @("-C", $Repo, "worktree", "remove", "--force", $worktree) }
