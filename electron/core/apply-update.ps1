param(
  [Parameter(Mandatory = $true)]
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
$cfg = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json

function Write-UpdateLog([string]$message) {
  if ($cfg.logPath) {
    Add-Content -LiteralPath $cfg.logPath -Encoding UTF8 -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message)
  }
}

function Start-SytronicApp([string]$AppExe, [string]$AppDir, [object[]]$AppArgs) {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $AppExe
  $info.WorkingDirectory = $AppDir
  # CreateProcess directly. ShellExecute can block in non-interactive elevated
  # helpers on some Windows setups.
  $info.UseShellExecute = $false
  if ($AppArgs -and @($AppArgs).Count -gt 0) {
    $quoted = @()
    foreach ($argument in @($AppArgs)) {
      $text = [string]$argument
      if ($text -match '[\s"]') {
        $quoted += '"' + ($text -replace '"', '\"') + '"'
      } else {
        $quoted += $text
      }
    }
    $info.Arguments = $quoted -join ' '
  }
  [void][System.Diagnostics.Process]::Start($info)
}

$stage = $null
$failed = $false

try {
  Write-UpdateLog ("Update helper started. Target: {0}" -f $cfg.installDir)
  $exePath = Join-Path $cfg.installDir $cfg.exeName
  $parentPid = 0
  if ($cfg.parentPid) { $parentPid = [int]$cfg.parentPid }

  if ($parentPid -gt 0) {
    for ($i = 0; $i -lt 90; $i++) {
      if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 500
    }
  }

  $processName = [IO.Path]::GetFileNameWithoutExtension($cfg.exeName)
  for ($i = 0; $i -lt 80; $i++) {
    $remaining = @()
    try {
      $candidates = Get-Process -Name $processName -ErrorAction SilentlyContinue
      foreach ($candidate in $candidates) {
        try {
          if ($candidate.Path -and ([IO.Path]::GetFullPath($candidate.Path) -ieq [IO.Path]::GetFullPath($exePath))) {
            $remaining += $candidate
          }
        } catch { }
      }
    } catch { }
    if ($remaining.Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
  }

  $stageRoot = $cfg.workDir
  if (-not $stageRoot) { $stageRoot = Split-Path -Parent $cfg.zipPath }
  $stage = Join-Path $stageRoot ("stage-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $stage -Force | Out-Null
  Write-UpdateLog "Extracting update package."
  Expand-Archive -LiteralPath $cfg.zipPath -DestinationPath $stage -Force

  $stagedExe = Join-Path $stage $cfg.exeName
  $stagedAsar = Join-Path $stage 'resources\app.asar'
  if (-not (Test-Path -LiteralPath $stagedExe) -or -not (Test-Path -LiteralPath $stagedAsar)) {
    throw 'The update package is missing its application files.'
  }

  Get-ChildItem -LiteralPath $stage -Force | Where-Object { $_.Name -ne 'data' } | ForEach-Object {
    $target = Join-Path $cfg.installDir $_.Name
    if (Test-Path -LiteralPath $target) {
      Remove-Item -LiteralPath $target -Recurse -Force
    }
    Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
  }
  Write-UpdateLog "Application files replaced. The data folder was preserved."

  if ($cfg.relaunch -ne $false) {
    $arguments = @()
    if ($cfg.launchArgs) { $arguments = @($cfg.launchArgs) }
    Start-SytronicApp -AppExe $exePath -AppDir $cfg.installDir -AppArgs $arguments
    Write-UpdateLog ("Relaunched {0}" -f $exePath)
  } else {
    Write-UpdateLog "Relaunch skipped (test mode)."
  }
} catch {
  $failed = $true
  try { Write-UpdateLog ("ERROR: " + $_.Exception.Message) } catch { }
  if ($cfg.relaunch -ne $false) {
    try {
      $oldExe = Join-Path $cfg.installDir $cfg.exeName
      $oldArgs = @()
      if ($cfg.launchArgs) { $oldArgs = @($cfg.launchArgs) }
      Start-SytronicApp -AppExe $oldExe -AppDir $cfg.installDir -AppArgs $oldArgs
      try { Write-UpdateLog "Relaunched existing installation after failure." } catch { }
    } catch { }
  }
} finally {
  if ($stage -and (Test-Path -LiteralPath $stage)) {
    try { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue } catch { }
  }
}

if ($failed) { exit 1 }
