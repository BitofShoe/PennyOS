param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [string]$InstallDir = "",
  [string]$ProofDir = "",
  [int]$Port = 44976,
  [int]$TimeoutSeconds = 45
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path (Split-Path -Parent $PSCommandPath) "..")).Path
$installerPath = (Resolve-Path $Installer).Path
if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA "Programs\PennyOSRuntimeCoexistence" }
if (-not $ProofDir) { $ProofDir = Join-Path $root "output\penny-runtime-coexistence" }
$ProofDir = [System.IO.Path]::GetFullPath($ProofDir)
[System.IO.Directory]::CreateDirectory($ProofDir) | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$receiptPath = Join-Path $ProofDir "penny-runtime-coexistence-$stamp.json"
$dataDir = Join-Path $ProofDir "isolated-data-$stamp"
$configDir = Join-Path $ProofDir "isolated-config-$stamp"
$stateDir = Join-Path $ProofDir "isolated-runtime-$stamp"
$desktopProcesses = @()
$installed = $false
$receipt = [ordered]@{ schema = "penny.runtime.coexistence-proof.v1"; startedAt = (Get-Date).ToString("o"); installer = $installerPath; installDir = $InstallDir; port = $Port; cliFirst = $null; desktopClients = @(); afterDesktopClose = $null; logs = $null; stop = $null; uninstall = $null; verdict = "running"; error = $null }

function Invoke-Host([string]$Command, [switch]$Force) {
  $node = Join-Path $InstallDir "penny-node.exe"
  $script = Join-Path $InstallDir "penny-runtime\scripts\penny-runtime-host.js"
  $arguments = @($script, $Command, "--json")
  if ($Force) { $arguments += "--force" }
  $line = & $node @arguments | Select-Object -Last 1
  if ($LASTEXITCODE -ne 0) { throw "Runtime host $Command failed: $line" }
  return $line | ConvertFrom-Json
}

function Wait-Capabilities {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $value = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/penny/capabilities" -TimeoutSec 2
      if ($value.protocolVersion -eq "penny.client.v1") { return $value }
    } catch {}
    Start-Sleep -Milliseconds 250
  }
  throw "Penny capabilities did not become ready on port $Port."
}

try {
  $install = Start-Process -FilePath $installerPath -ArgumentList @("/S", "/D=$InstallDir") -Wait -PassThru
  if ($install.ExitCode -ne 0) { throw "Installer exited with code $($install.ExitCode)." }
  $installed = $true
  $env:PATH = "C:\Windows\System32;C:\Windows;C:\Windows\System32\WindowsPowerShell\v1.0"
  $env:PENNY_TAURI_FORCE_SIDECAR = "1"
  $env:PENNY_TAURI_PORT = [string]$Port
  $env:PORT = [string]$Port
  $env:PENNY_DATA_DIR = $dataDir
  $env:PENNY_CONFIG_DIR = $configDir
  $env:PENNY_RUNTIME_STATE_DIR = $stateDir
  $env:PENNY_RUNTIME_IDLE_MS = "300000"
  $env:PENNY_SKIP_LMSTUDIO_PREP = "1"
  $env:PENNY_LMSTUDIO_DISABLE_CLI_DISCOVERY = "1"

  $cliFirst = Invoke-Host "ensure"
  $capabilities = Wait-Capabilities
  if ($cliFirst.manifest.bootId -ne $capabilities.runtime.bootId) { throw "CLI-first boot ID disagreed with live capabilities." }
  $receipt.cliFirst = $cliFirst

  $desktop = Join-Path $InstallDir "pennyos.exe"
  foreach ($index in 1..2) {
    $process = Start-Process -FilePath $desktop -WorkingDirectory $InstallDir -PassThru
    $desktopProcesses += $process
    Start-Sleep -Milliseconds 750
    $attached = Invoke-Host "inspect"
    if ($attached.manifest.bootId -ne $cliFirst.manifest.bootId -or $attached.manifest.pid -ne $cliFirst.manifest.pid) { throw "Desktop client $index did not attach to the CLI-first runtime." }
    $receipt.desktopClients += [ordered]@{ index = $index; processId = $process.Id; bootId = $attached.manifest.bootId; runtimePid = $attached.manifest.pid }
  }

  foreach ($process in $desktopProcesses) { if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force } }
  $desktopProcesses = @()
  Start-Sleep -Milliseconds 750
  $afterClose = Invoke-Host "inspect"
  $receipt.afterDesktopClose = $afterClose
  if ($afterClose.manifest.bootId -ne $cliFirst.manifest.bootId) { throw "CLI-first runtime did not survive desktop closure." }
  $receipt.logs = Invoke-Host "logs"
  $receipt.stop = Invoke-Host "stop" -Force

  $uninstaller = Join-Path $InstallDir "uninstall.exe"
  $uninstall = Start-Process -FilePath $uninstaller -ArgumentList @("/S") -Wait -PassThru
  Start-Sleep -Seconds 2
  $installed = $false
  $remaining = @(Get-CimInstance Win32_Process | Where-Object { ($_.Name -ieq "penny-node.exe" -or $_.Name -ieq "pennyos.exe") -and $_.CommandLine -match [regex]::Escape($InstallDir) } | Select-Object ProcessId, Name, CommandLine)
  $receipt.uninstall = [ordered]@{ exitCode = $uninstall.ExitCode; installDirExists = (Test-Path $InstallDir); remainingProcesses = $remaining }
  if ($uninstall.ExitCode -ne 0 -or (Test-Path $InstallDir) -or $remaining.Count -gt 0) { throw "Coexistence package cleanup failed." }
  $receipt.verdict = "passed"
} catch {
  $receipt.verdict = "failed"
  $receipt.error = $_.Exception.Message
  throw
} finally {
  foreach ($process in $desktopProcesses) { if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } }
  try { Invoke-Host "stop" -Force | Out-Null } catch {}
  if ($installed -and (Test-Path (Join-Path $InstallDir "uninstall.exe"))) { Start-Process -FilePath (Join-Path $InstallDir "uninstall.exe") -ArgumentList @("/S") -Wait | Out-Null }
  $receipt.finishedAt = (Get-Date).ToString("o")
  $receipt | ConvertTo-Json -Depth 20 | Set-Content -Path $receiptPath -Encoding UTF8
  Write-Output ($receipt | ConvertTo-Json -Depth 20)
}
