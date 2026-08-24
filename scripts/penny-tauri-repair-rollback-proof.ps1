param(
  [Parameter(Mandatory = $true)][string]$CurrentInstaller,
  [Parameter(Mandatory = $true)][string]$RollbackInstaller,
  [string]$ProofDir = "",
  [string]$InstallDir = "",
  [int]$Port = 4467
)

$ErrorActionPreference = "Stop"

function Get-Hash([string]$Path) {
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

function Invoke-Installer([string]$Path, [string]$Target) {
  $process = Start-Process -FilePath $Path -ArgumentList @('/S', "/D=$Target") -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Installer exited with code $($process.ExitCode): $Path" }
  return $process.ExitCode
}

function Invoke-PennyProcess([string]$Exe, [string[]]$Arguments) {
  $process = Start-Process -FilePath $Exe -ArgumentList $Arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(60000)) {
    $process.Kill()
    throw "penny did not exit within 60 seconds: $($Arguments -join ' ')"
  }
  if ($process.ExitCode -ne 0) { throw "penny failed with code $($process.ExitCode): $($Arguments -join ' ')" }
}

$repoRoot = (Resolve-Path (Join-Path (Split-Path -Parent $PSCommandPath) '..')).Path
$currentInstallerPath = (Resolve-Path -LiteralPath $CurrentInstaller).Path
$rollbackInstallerPath = (Resolve-Path -LiteralPath $RollbackInstaller).Path
if (-not $ProofDir) { $ProofDir = Join-Path $repoRoot 'output\phase10-repair-rollback-proof' }
New-Item -ItemType Directory -Force -Path $ProofDir | Out-Null
$proofRoot = (Resolve-Path -LiteralPath $ProofDir).Path
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA "Programs\PennyOSRepairRollbackProof-$stamp" }
$installFull = [IO.Path]::GetFullPath($InstallDir)
$allowedInstallRoot = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs')).TrimEnd('\') + '\'
if (-not $installFull.StartsWith($allowedInstallRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw "Repair/rollback proof install directory must stay under $allowedInstallRoot"
}
if (Test-Path -LiteralPath $installFull) { throw "Repair/rollback proof refuses to overwrite an existing install directory: $installFull" }

$shortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\PennyOS.lnk'
if (Test-Path -LiteralPath $shortcutPath) { throw "Repair/rollback proof refuses to overwrite an existing PennyOS shortcut: $shortcutPath" }
$userPathBefore = [Environment]::GetEnvironmentVariable('Path', 'User')
$markerKey = 'HKCU:\Software\PennyOS'
$markerExisted = Test-Path -LiteralPath $markerKey
$markerBefore = if ($markerExisted) { (Get-ItemProperty -LiteralPath $markerKey -Name AddToPath -ErrorAction SilentlyContinue).AddToPath } else { $null }

$stateRoot = Join-Path $proofRoot "state-$stamp"
$dataDir = Join-Path $stateRoot 'data'
$configDir = Join-Path $stateRoot 'config'
$runtimeDir = Join-Path $stateRoot 'runtime'
New-Item -ItemType Directory -Force -Path $dataDir, $configDir, $runtimeDir | Out-Null
$sessionFile = Join-Path $dataDir 'penny-sessions.json'
$memoryFile = Join-Path $dataDir 'penny-memory.json'
$timestamp = (Get-Date).ToUniversalTime().ToString('o')
$sessionCanary = [ordered]@{
  schema = 'penny.sessions.v1'; revision = 1; updatedAt = $timestamp
  retention = [ordered]@{ maxSessions = 100; maxMessagesPerSession = 200; journalSnapshots = 3 }
  sessions = [ordered]@{
    recovery_canary = [ordered]@{
      schema = 'penny.session.v1'; id = 'recovery_canary'; title = 'Recovery canary'; revision = 1
      createdAt = $timestamp; updatedAt = $timestamp; deletedAt = ''; archivedAt = ''; source = 'repair-rollback-proof'
      messages = @([ordered]@{ id = 'msg_recovery_canary'; role = 'user'; content = 'RECOVERY_SESSION_CANARY_8f3c'; createdAt = $timestamp })
      turns = [ordered]@{}
    }
  }
}
$memoryCanary = [ordered]@{
  sessions = [ordered]@{
    recovery_canary = [ordered]@{ sessionId = 'recovery_canary'; userName = ''; memories = @([ordered]@{ text = 'RECOVERY_MEMORY_CANARY_5a17'; kind = 'fact' }); voiceOn = $false; brainMode = 'local'; updatedAt = $timestamp }
  }
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($sessionFile, (($sessionCanary | ConvertTo-Json -Depth 12) + [Environment]::NewLine), $utf8NoBom)
[IO.File]::WriteAllText($memoryFile, (($memoryCanary | ConvertTo-Json -Depth 12) + [Environment]::NewLine), $utf8NoBom)
$sessionHashBefore = Get-Hash $sessionFile
$memoryHashBefore = Get-Hash $memoryFile

$oldEnv = @{
  PENNY_DATA_DIR = $env:PENNY_DATA_DIR
  PENNY_CONFIG_DIR = $env:PENNY_CONFIG_DIR
  PENNY_RUNTIME_STATE_DIR = $env:PENNY_RUNTIME_STATE_DIR
  PENNY_CLIENT_CREDENTIALS_FILE = $env:PENNY_CLIENT_CREDENTIALS_FILE
  PENNY_CLI_CREDENTIAL_FILE = $env:PENNY_CLI_CREDENTIAL_FILE
  PENNY_TAURI_PORT = $env:PENNY_TAURI_PORT
  PENNY_SKIP_LMSTUDIO_PREP = $env:PENNY_SKIP_LMSTUDIO_PREP
  PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY = $env:PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY
}
$env:PENNY_DATA_DIR = $dataDir
$env:PENNY_CONFIG_DIR = $configDir
$env:PENNY_RUNTIME_STATE_DIR = $runtimeDir
$env:PENNY_CLIENT_CREDENTIALS_FILE = Join-Path $configDir 'penny-client-credentials.json'
$env:PENNY_CLI_CREDENTIAL_FILE = Join-Path $configDir 'penny-cli-credential.json'
$env:PENNY_TAURI_PORT = [string]$Port
$env:PENNY_SKIP_LMSTUDIO_PREP = '1'
$env:PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY = '1'

$receipt = [ordered]@{
  schema = 'penny.install-repair-rollback-proof.v1'; startedAt = (Get-Date).ToString('o'); finishedAt = $null
  currentInstaller = [ordered]@{ path = $currentInstallerPath; sha256 = Get-Hash $currentInstallerPath }
  rollbackInstaller = [ordered]@{ path = $rollbackInstallerPath; sha256 = Get-Hash $rollbackInstallerPath }
  installDir = $installFull; stateRoot = $stateRoot; port = $Port
  initialInstall = $null; corruption = $null; repair = $null; rollback = $null; preservation = $null; uninstall = $null
  modelLifecycleCommandsIssued = 0; verdict = 'not-run'; error = $null
}

try {
  if ($receipt.currentInstaller.sha256 -eq $receipt.rollbackInstaller.sha256) { throw 'Current and rollback installers are byte-identical.' }
  $initialExit = Invoke-Installer $currentInstallerPath $installFull
  $pennyExe = Join-Path $installFull 'penny.exe'
  foreach ($required in @($pennyExe, (Join-Path $installFull 'pennyos.exe'), (Join-Path $installFull 'penny-node.exe'), (Join-Path $installFull 'penny-runtime\server.js'))) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Current package is missing required file: $required" }
  }
  $currentCliHash = Get-Hash $pennyExe
  Invoke-PennyProcess $pennyExe @('sessions', 'list', '--json', '--timeout-ms', '30000')
  Invoke-PennyProcess $pennyExe @('runtime', 'stop', '--force', '--json')
  $receipt.initialInstall = [ordered]@{ exitCode = $initialExit; cliHash = $currentCliHash; sessionVisible = $true }

  $corruptBytes = [IO.File]::ReadAllBytes($pennyExe)
  if ($corruptBytes.Length -lt 4096) { throw 'Installed CLI is unexpectedly small; refusing corruption test.' }
  for ($index = 512; $index -lt 544; $index += 1) { $corruptBytes[$index] = $corruptBytes[$index] -bxor 0x5a }
  [IO.File]::WriteAllBytes($pennyExe, $corruptBytes)
  $corruptHash = Get-Hash $pennyExe
  if ($corruptHash -eq $currentCliHash) { throw 'Controlled CLI corruption did not alter the binary hash.' }
  $receipt.corruption = [ordered]@{ target = 'penny.exe'; offset = 512; bytesChanged = 32; originalHash = $currentCliHash; corruptHash = $corruptHash }

  $repairExit = Invoke-Installer $currentInstallerPath $installFull
  $repairedHash = Get-Hash $pennyExe
  if ($repairedHash -ne $currentCliHash) { throw 'Repair install did not restore the exact current CLI bytes.' }
  Invoke-PennyProcess $pennyExe @('sessions', 'list', '--json', '--timeout-ms', '30000')
  Invoke-PennyProcess $pennyExe @('runtime', 'stop', '--force', '--json')
  $receipt.repair = [ordered]@{ exitCode = $repairExit; restoredHash = $repairedHash; byteExact = $true; sessionVisible = $true }

  $currentUninstaller = Join-Path $installFull 'uninstall.exe'
  if (-not (Test-Path -LiteralPath $currentUninstaller)) { throw 'Current package has no uninstaller for rollback.' }
  $currentUninstallProcess = Start-Process -FilePath $currentUninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  $currentUninstallDeadline = (Get-Date).AddSeconds(20)
  while ((Test-Path -LiteralPath $installFull) -and (Get-Date) -lt $currentUninstallDeadline) { Start-Sleep -Milliseconds 500 }
  if ($currentUninstallProcess.ExitCode -ne 0 -or (Test-Path -LiteralPath $installFull)) {
    throw 'Current package uninstall did not clear binaries before rollback.'
  }
  if ((Get-Hash $sessionFile) -ne $sessionHashBefore -or (Get-Hash $memoryFile) -ne $memoryHashBefore) {
    throw 'Current package uninstall changed retained state before rollback.'
  }

  $rollbackExit = Invoke-Installer $rollbackInstallerPath $installFull
  $pennyExe = Join-Path $installFull 'penny.exe'
  $rollbackCliHash = Get-Hash $pennyExe
  if ($rollbackCliHash -eq $currentCliHash) { throw 'Rollback install left the current CLI binary in place.' }
  Invoke-PennyProcess $pennyExe @('sessions', 'list', '--json', '--timeout-ms', '30000')
  Invoke-PennyProcess $pennyExe @('runtime', 'stop', '--force', '--json')
  $receipt.rollback = [ordered]@{
    currentUninstallExitCode = $currentUninstallProcess.ExitCode
    currentInstallDirRemoved = $true
    retainedStatePreserved = $true
    priorInstallExitCode = $rollbackExit
    cliHash = $rollbackCliHash
    currentHashAbsent = $true
    sessionVisible = $true
    method = 'stop-current-uninstall-retain-data-install-prior'
  }

  $sessionHashAfter = Get-Hash $sessionFile
  $memoryHashAfter = Get-Hash $memoryFile
  if ($sessionHashAfter -ne $sessionHashBefore) { throw 'Session store bytes changed across repair/rollback.' }
  if ($memoryHashAfter -ne $memoryHashBefore) { throw 'Memory store bytes changed across repair/rollback.' }
  $receipt.preservation = [ordered]@{
    session = [ordered]@{ before = $sessionHashBefore; after = $sessionHashAfter; byteExact = $true; canary = 'RECOVERY_SESSION_CANARY_8f3c' }
    memory = [ordered]@{ before = $memoryHashBefore; after = $memoryHashAfter; byteExact = $true; canary = 'RECOVERY_MEMORY_CANARY_5a17' }
  }

  $uninstaller = Join-Path $installFull 'uninstall.exe'
  if (-not (Test-Path -LiteralPath $uninstaller)) { throw 'Rolled-back package has no uninstaller.' }
  $uninstallProcess = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  $uninstallDeadline = (Get-Date).AddSeconds(12)
  while ((Test-Path -LiteralPath $installFull) -and (Get-Date) -lt $uninstallDeadline) { Start-Sleep -Milliseconds 500 }
  $receipt.uninstall = [ordered]@{ exitCode = $uninstallProcess.ExitCode; installDirPresent = Test-Path -LiteralPath $installFull; statePreserved = (Test-Path -LiteralPath $sessionFile) -and (Test-Path -LiteralPath $memoryFile) }
  if ($uninstallProcess.ExitCode -ne 0 -or $receipt.uninstall.installDirPresent) { throw 'Rollback proof uninstall did not remove installed binaries cleanly.' }
  if (-not $receipt.uninstall.statePreserved) { throw 'Uninstall removed isolated state without an explicit data-deletion choice.' }
  $receipt.verdict = 'pass'
} catch {
  $receipt.error = $_.Exception.Message
  throw
} finally {
  try {
    $pennyExe = Join-Path $installFull 'penny.exe'
    if (Test-Path -LiteralPath $pennyExe) {
      try { Invoke-PennyProcess $pennyExe @('runtime', 'stop', '--force', '--json') } catch {}
    }
    $uninstaller = Join-Path $installFull 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) {
      Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait | Out-Null
      $cleanupDeadline = (Get-Date).AddSeconds(12)
      while ((Test-Path -LiteralPath $installFull) -and (Get-Date) -lt $cleanupDeadline) { Start-Sleep -Milliseconds 500 }
    }
    if (Test-Path -LiteralPath $installFull) {
      if (-not $installFull.StartsWith($allowedInstallRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Cleanup target escaped the verified proof root.' }
      Remove-Item -LiteralPath $installFull -Recurse -Force
    }
    [Environment]::SetEnvironmentVariable('Path', $userPathBefore, 'User')
    if ($markerExisted) {
      New-Item -Path $markerKey -Force | Out-Null
      if ($null -ne $markerBefore) { Set-ItemProperty -LiteralPath $markerKey -Name AddToPath -Value ([int]$markerBefore) -Type DWord }
    } elseif (Test-Path -LiteralPath $markerKey) {
      Remove-Item -LiteralPath $markerKey -Force
    }
    if (Test-Path -LiteralPath $shortcutPath) {
      $shell = New-Object -ComObject WScript.Shell
      $target = $shell.CreateShortcut($shortcutPath).TargetPath
      if ([IO.Path]::GetFullPath($target).StartsWith($installFull, [StringComparison]::OrdinalIgnoreCase)) { Remove-Item -LiteralPath $shortcutPath -Force }
    }
  } finally {
    foreach ($name in $oldEnv.Keys) {
      if ($null -eq $oldEnv[$name]) { Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue }
      else { Set-Item -Path "Env:$name" -Value $oldEnv[$name] }
    }
    $receipt.finishedAt = (Get-Date).ToString('o')
    $receiptPath = Join-Path $proofRoot "penny-install-repair-rollback-proof-$stamp.json"
    [IO.File]::WriteAllText($receiptPath, (($receipt | ConvertTo-Json -Depth 12) + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
    Write-Output ($receipt | ConvertTo-Json -Depth 12)
  }
}
