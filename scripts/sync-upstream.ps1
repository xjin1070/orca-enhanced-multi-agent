<#
.SYNOPSIS
  Rebase the Orca PoC branch onto stablyai/orca main and force-push it to the user's fork.
.DESCRIPTION
  Safe to run repeatedly. It never touches the installed Orca, its profile or the fork's upstream-mirror main branch.
  If upstream edits overlap the PoC and a rebase conflict occurs, the rebase is aborted and the local branch is left unchanged.
#>
[CmdletBinding()]
param(
  [string]$Remote = 'origin',
  [string]$Upstream = 'upstream',
  [string]$Branch = 'poc/bot-group-enhanced'
)
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$backupRoot = 'D:\Users\xjin1\orca\poc-install-backup\sync'
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
function Write-SyncLog([string]$Message) {
  $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  Write-Output $line
  Add-Content -LiteralPath (Join-Path $backupRoot 'sync.log') -Value $line -Encoding UTF8
}
Push-Location $repo
try {
  $dirty = @(git status --porcelain)
  if ($dirty.Count -gt 0) { Write-SyncLog 'Working tree has uncommitted changes; sync skipped.'; exit 2 }
  $current = (git branch --show-current).Trim()
  if ($current -ne $Branch) { Write-SyncLog "Expected branch $Branch, found $current; sync skipped."; exit 2 }
  git fetch --no-tags $Upstream "+refs/heads/main:refs/remotes/$Upstream/main" 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'git fetch upstream failed' }
  $pending = [int](git rev-list --count "HEAD..$Upstream/main")
  if ($pending -eq 0) { Write-SyncLog 'Already current with upstream/main.'; exit 0 }
  $before = (git rev-parse HEAD).Trim()
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backupRef = "refs/backup/upstream-sync-$stamp"
  git update-ref $backupRef $before
  Write-SyncLog "Upstream has $pending new commit(s); rebasing $before onto $Upstream/main."
  $rebaseOutput = @(git rebase "$Upstream/main" 2>&1 | ForEach-Object { "$_" })
  if ($LASTEXITCODE -ne 0) {
    git rebase --abort 2>$null | Out-Null
    $conflicts = @(git diff --name-only --diff-filter=U)
    Write-SyncLog ('Rebase needs manual conflict resolution; local branch left unchanged. Backup ref: ' + $backupRef + '. Details: ' + ($rebaseOutput -join ' | '))
    exit 3
  }
  $after = (git rev-parse HEAD).Trim()
  $pushOutput = @(& git push --force-with-lease $Remote "HEAD:refs/heads/$Branch" 2>&1 | ForEach-Object { "$_" })
  if ($LASTEXITCODE -ne 0) {
    git reset --hard $before 2>$null | Out-Null
    Write-SyncLog ('Fork push failed; restored local branch to ' + $before + '. ' + ($pushOutput -join ' | '))
    exit 4
  }
  Write-SyncLog "Synced: $before -> $after; pushed $Remote/$Branch."
} catch {
  Write-SyncLog ('Sync error: ' + $_.Exception.Message)
  exit 1
} finally {
  Pop-Location
}
