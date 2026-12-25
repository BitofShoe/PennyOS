param(
  [string]$Installer = "",
  [string]$InstallDir = "",
  [string]$ProofDir = "",
  [int]$Port = 4317,
  [int]$TimeoutSeconds = 45,
  [switch]$AllowDevToolsOnPath,
  [switch]$AllowExistingPenny,
  [switch]$NoScreenshot,
  [switch]$KeepInstalled
)

$ErrorActionPreference = "Stop"

function Resolve-RepoRoot {
  if ($PSCommandPath) {
    $scriptDir = Split-Path -Parent $PSCommandPath
    $candidate = Join-Path $scriptDir ".."
    if (Test-Path $candidate) {
      return (Resolve-Path $candidate).Path
    }
  }
  return (Get-Location).Path
}

function Find-CommandSource {
  param([string]$Name)
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  return $null
}

function Get-DevToolPresence {
  return [ordered]@{
    node = Find-CommandSource "node"
    npm = Find-CommandSource "npm"
    cargo = Find-CommandSource "cargo"
    rustc = Find-CommandSource "rustc"
  }
}

function Test-AnyValue {
  param($Table)
  foreach ($key in $Table.Keys) {
    if ($Table[$key]) { return $true }
  }
  return $false
}

function Test-PennyStatus {
  param([int]$ProbePort)
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$ProbePort/api/penny/status" -UseBasicParsing -TimeoutSec 2
    $body = [string]$response.Content
    $parsed = $body | ConvertFrom-Json -ErrorAction SilentlyContinue
    return [pscustomobject]@{
      Ready = ([int]$response.StatusCode -eq 200 -and $parsed.name -eq "Penny")
      StatusCode = [int]$response.StatusCode
      Body = $body
    }
  } catch {
    return [pscustomobject]@{
      Ready = $false
      StatusCode = $null
      Body = $null
    }
  }
}

function Get-ProcessSnapshot {
  return @(Get-CimInstance Win32_Process |
    Where-Object { $_.Name -ieq "penny-node.exe" -or $_.Name -ieq "pennyos.exe" } |
    Select-Object ProcessId, Name, CommandLine)
}

function Stop-StartedProcesses {
  param(
    [object]$MainProcess,
    [array]$SidecarPids
  )
  if ($MainProcess -and -not $MainProcess.HasExited) {
    Stop-Process -Id $MainProcess.Id -Force -ErrorAction SilentlyContinue
  }
  foreach ($sidecarPid in $SidecarPids) {
    Stop-Process -Id $sidecarPid -Force -ErrorAction SilentlyContinue
  }
}

function Save-PrimaryScreenshot {
  param([string]$Path)
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
    return [ordered]@{ path = $Path; captured = $true; error = $null }
  } catch {
    return [ordered]@{ path = $Path; captured = $false; error = $_.Exception.Message }
  }
}

function Get-ShortcutInfo {
  param([string]$Path)
  if (-not (Test-Path $Path)) {
    return [ordered]@{ path = $Path; exists = $false; target = $null; arguments = $null; workingDirectory = $null }
  }
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($Path)
  return [ordered]@{
    path = $Path
    exists = $true
    target = $shortcut.TargetPath
    arguments = $shortcut.Arguments
    workingDirectory = $shortcut.WorkingDirectory
  }
}

function Get-SelectedFiles {
  param(
    [string]$Root,
    [string]$Pattern
  )
  if (-not (Test-Path $Root)) { return @() }
  return @(Get-ChildItem -LiteralPath $Root -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match $Pattern } |
    Select-Object -First 40 FullName, Length, LastWriteTime)
}

function Test-InstallDataClean {
  param([string]$Root)
  $dataDir = Join-Path $Root "penny-runtime\data"
  $files = @()
  if (Test-Path $dataDir) {
    $files = @(Get-ChildItem -LiteralPath $dataDir -File | Select-Object FullName, Length, LastWriteTime)
  }
  $bad = @($files | Where-Object { $_.FullName -notmatch "\.seed\.json$" })
  return [ordered]@{
    dataDir = $dataDir
    exists = (Test-Path $dataDir)
    files = $files
    forbiddenFiles = $bad
    clean = ($bad.Count -eq 0)
  }
}

function Get-NormalizedPathEntries {
  param([AllowEmptyString()][string]$Value)
  if (-not $Value) { return @() }
  return @($Value.Split(';') |
    ForEach-Object { $_.Trim().Trim('"').Replace('/', '\').TrimEnd('\').ToLowerInvariant() } |
    Where-Object { $_ })
}

function Test-PathSequenceEqual {
  param([array]$Left, [array]$Right)
  if ($Left.Count -ne $Right.Count) { return $false }
  for ($index = 0; $index -lt $Left.Count; $index += 1) {
    if ($Left[$index] -cne $Right[$index]) { return $false }
  }
  return $true
}

$repoRoot = Resolve-RepoRoot
if (-not $ProofDir) {
  $ProofDir = Join-Path $repoRoot "output\tauri-clean-windows-proof"
}
if (-not $Installer) {
  $repoInstaller = Join-Path $repoRoot "output\tauri-consumer-smoke\windows-bundles\PennyOS_0.1.4_x64-setup.exe"
  $sideBySideInstaller = if ($PSCommandPath) {
    Join-Path (Split-Path -Parent $PSCommandPath) "PennyOS_0.1.4_x64-setup.exe"
  } else {
    Join-Path (Get-Location).Path "PennyOS_0.1.4_x64-setup.exe"
  }
  if (Test-Path $repoInstaller) {
    $Installer = $repoInstaller
  } else {
    $Installer = $sideBySideInstaller
  }
}
if (-not $InstallDir) {
  $InstallDir = Join-Path $env:LOCALAPPDATA "Programs\PennyOSCleanProof"
}

New-Item -ItemType Directory -Force -Path $ProofDir | Out-Null
$ProofDir = (Resolve-Path $ProofDir).Path
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$proofPath = Join-Path $ProofDir "penny-tauri-clean-windows-proof-$stamp.json"
$serverLog = Join-Path $ProofDir "penny-tauri-clean-windows-proof-$stamp-server.log"
$screenshotPath = Join-Path $ProofDir "penny-tauri-clean-windows-proof-$stamp.png"

$installerPath = (Resolve-Path $Installer).Path
$normalPathDevTools = Get-DevToolPresence
$normalPowerShellCore = (Get-Command pwsh.exe -ErrorAction Stop).Source
$preExistingStatus = Test-PennyStatus -ProbePort $Port
$shortcutPath = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\PennyOS.lnk"
$userPathBefore = [Environment]::GetEnvironmentVariable('Path', 'User')
$pathMarkerKey = 'HKCU:\Software\PennyOS'
$pathMarkerBefore = $null
$pathMarkerExisted = $false
if (Test-Path $pathMarkerKey) {
  $markerProperties = Get-ItemProperty -LiteralPath $pathMarkerKey -ErrorAction SilentlyContinue
  if ($null -ne $markerProperties.AddToPath) {
    $pathMarkerExisted = $true
    $pathMarkerBefore = [int]$markerProperties.AddToPath
  }
}

$proof = [ordered]@{
  kind = "penny-tauri-clean-windows-proof"
  startedAt = (Get-Date).ToString("o")
  finishedAt = $null
  installer = $installerPath
  installDir = $InstallDir
  proof = $proofPath
  port = $Port
  timeoutSeconds = $TimeoutSeconds
  normalPath = $env:PATH
  normalPathDevTools = $normalPathDevTools
  requiredDevToolsAbsent = -not [bool]$AllowDevToolsOnPath
  preExistingStatusReady = $preExistingStatus.Ready
  install = $null
  pathRegistration = $null
  shortcut = $null
  launch = $null
  integrations = $null
  screenshot = $null
  installData = $null
  appData = $null
  uninstall = $null
  verdict = "not-run"
  error = $null
}

$mainProcess = $null
$startedSidecarPids = @()
$oldPath = $env:PATH
$oldForceSidecar = $env:PENNY_TAURI_FORCE_SIDECAR
$oldPort = $env:PENNY_TAURI_PORT
$oldTimeout = $env:PENNY_TAURI_READY_TIMEOUT_MS
$oldLog = $env:PENNY_TAURI_LOG
$oldSkipPrep = $env:PENNY_SKIP_LMSTUDIO_PREP
$retentionProofRoot = Join-Path $env:APPDATA "com.bitofshoe.pennyos\cli-harness-retention-proof-$stamp"
$outsideDirectory = Join-Path $env:TEMP "PennyOSCliPathProof-$stamp"

try {
  if ((Test-AnyValue $normalPathDevTools) -and -not $AllowDevToolsOnPath) {
    throw "Clean Windows proof requires node, npm, cargo, and rustc to be absent from the normal user PATH. Re-run with -AllowDevToolsOnPath only for developer-machine rehearsal."
  }
  if ($preExistingStatus.Ready -and -not $AllowExistingPenny) {
    throw "Penny is already ready on port $Port before this proof launched it. Stop the existing server or use a different -Port."
  }
  if ((Test-Path $shortcutPath) -and -not $AllowExistingPenny) {
    throw "A PennyOS Start Menu shortcut already exists. This proof will not overwrite it without -AllowExistingPenny."
  }

  if (Test-Path $InstallDir) {
    if (-not $AllowExistingPenny) {
      throw "The requested proof install directory already exists: $InstallDir"
    }
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
  }

  $installStarted = Get-Date
  $installProcess = Start-Process -FilePath $installerPath -ArgumentList @("/S", "/D=$InstallDir") -Wait -PassThru
  Start-Sleep -Seconds 2
  $proof.install = [ordered]@{
    startedAt = $installStarted.ToString("o")
    finishedAt = (Get-Date).ToString("o")
    exitCode = $installProcess.ExitCode
    installDirExists = (Test-Path $InstallDir)
    fileCount = if (Test-Path $InstallDir) { @(Get-ChildItem -LiteralPath $InstallDir -Recurse -File).Count } else { 0 }
    keyFiles = Get-SelectedFiles -Root $InstallDir -Pattern "pennyos\.exe$|penny\.exe$|penny-node\.exe$|penny-runtime\\server\.js$|penny-mcp-server\.bundle\.cjs$|uninstall\.exe$"
    mcp = $null
  }
  if ($installProcess.ExitCode -ne 0) { throw "Installer exited with code $($installProcess.ExitCode)." }
  $installedPenny = Join-Path $InstallDir "penny.exe"
  $installedMcpBundle = Join-Path $InstallDir "penny-runtime\scripts\penny-mcp-server.bundle.cjs"
  if (-not (Test-Path -LiteralPath $installedMcpBundle -PathType Leaf)) {
    throw "Installed MCP bundle was missing: $installedMcpBundle"
  }
  $mcpConfigLines = @(& $installedPenny mcp-config cursor read-only 2>&1)
  $mcpConfigExitCode = $LASTEXITCODE
  $mcpConfigText = [string]::Join([Environment]::NewLine, $mcpConfigLines)
  if ($mcpConfigExitCode -ne 0) { throw "Installed penny mcp-config exited with code $mcpConfigExitCode`: $mcpConfigText" }
  $mcpConfig = $mcpConfigText | ConvertFrom-Json
  $mcpDefinition = if ($mcpConfig.mcpServers) { $mcpConfig.mcpServers.pennyos } else { $mcpConfig }
  $configuredCommand = [IO.Path]::GetFullPath([string]$mcpDefinition.command)
  if ($configuredCommand -cne [IO.Path]::GetFullPath($installedPenny)) {
    throw "Installed MCP configuration did not point to the installed penny.exe."
  }
  if (@($mcpDefinition.args).Count -ne 2 -or $mcpDefinition.args[0] -cne 'mcp' -or $mcpDefinition.args[1] -cne 'read-only') {
    throw "Installed MCP configuration did not select the read-only native entrypoint."
  }
  $proof.install.mcp = [ordered]@{
    bundle = $installedMcpBundle
    bundleSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $installedMcpBundle).Hash.ToLowerInvariant()
    configExitCode = $mcpConfigExitCode
    configuredCommand = $configuredCommand
    configuredArgs = @($mcpDefinition.args)
    sourcePathExposed = ($mcpConfigText -match 'penny-mcp-server|\.js')
  }
  if ($proof.install.mcp.sourcePathExposed) { throw "Installed MCP configuration exposed an adapter source path." }

  $userPathAfterInstall = [Environment]::GetEnvironmentVariable('Path', 'User')
  $beforeEntries = @(Get-NormalizedPathEntries $userPathBefore)
  $afterEntries = @(Get-NormalizedPathEntries $userPathAfterInstall)
  $normalizedInstallEntries = @(Get-NormalizedPathEntries $InstallDir)
  $normalizedInstallDir = $normalizedInstallEntries[0]
  $afterWithoutPenny = @($afterEntries | Where-Object { $_ -cne $normalizedInstallDir })
  if ($afterEntries -notcontains $normalizedInstallDir) {
    throw "Installer did not register its exact directory in the current-user PATH."
  }
  if (-not (Test-PathSequenceEqual $beforeEntries $afterWithoutPenny)) {
    throw "Installer changed unrelated current-user PATH entries."
  }

  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $env:PATH = "$machinePath;$userPathAfterInstall"
  New-Item -ItemType Directory -Force -Path $outsideDirectory | Out-Null
  if (Test-Path (Join-Path $outsideDirectory 'penny.exe')) { throw "PATH proof directory was not empty." }
  $cmdOutput = @(& $env:ComSpec /d /s /c "cd /d `"$outsideDirectory`" && where penny && penny --version" 2>&1 | ForEach-Object { [string]$_ })
  $cmdExitCode = $LASTEXITCODE
  $powershellOutput = @(& powershell.exe -NoLogo -NoProfile -Command "Set-Location ([IO.Path]::GetTempPath()); `$command = Get-Command penny -ErrorAction Stop; & `$command.Source --version; Write-Output ('SOURCE=' + `$command.Source)" 2>&1 | ForEach-Object { [string]$_ })
  $powershellExitCode = $LASTEXITCODE
  $powerShellCoreOutput = @(& $normalPowerShellCore -NoLogo -NoProfile -Command "Set-Location ([IO.Path]::GetTempPath()); `$command = Get-Command penny -ErrorAction Stop; & `$command.Source --version; Write-Output ('SOURCE=' + `$command.Source)" 2>&1 | ForEach-Object { [string]$_ })
  $powerShellCoreExitCode = $LASTEXITCODE
  $proof.pathRegistration = [ordered]@{
    scope = 'current-user'
    before = $userPathBefore
    afterInstall = $userPathAfterInstall
    installDirRegistered = ($afterEntries -contains $normalizedInstallDir)
    unrelatedEntriesPreserved = (Test-PathSequenceEqual $beforeEntries $afterWithoutPenny)
    cmd = [ordered]@{ exitCode = $cmdExitCode; output = $cmdOutput; outsideRepo = $outsideDirectory }
    powershell = [ordered]@{ exitCode = $powershellExitCode; output = $powershellOutput; outsideRepo = $outsideDirectory }
    powerShellCore = [ordered]@{ executable = $normalPowerShellCore; exitCode = $powerShellCoreExitCode; output = $powerShellCoreOutput; outsideRepo = $outsideDirectory }
  }
  if ($cmdExitCode -ne 0 -or ($cmdOutput -join "`n") -notmatch 'penny 0\.1\.4') { throw "Fresh cmd prompt could not resolve and run penny from outside the repo." }
  if ($powershellExitCode -ne 0 -or ($powershellOutput -join "`n") -notmatch 'penny 0\.1\.4') { throw "Fresh PowerShell could not resolve and run penny from outside the repo." }
  if ($powerShellCoreExitCode -ne 0 -or ($powerShellCoreOutput -join "`n") -notmatch 'penny 0\.1\.4') { throw "Fresh PowerShell Core could not resolve and run penny from outside the repo." }

  $shortcutInfo = Get-ShortcutInfo -Path $shortcutPath
  $proof.shortcut = $shortcutInfo
  if (-not $shortcutInfo.exists) { throw "Start Menu shortcut was not created: $shortcutPath" }
  if (-not (Test-Path $shortcutInfo.target)) { throw "Shortcut target does not exist: $($shortcutInfo.target)" }

  $env:PATH = "C:\Windows\System32;C:\Windows;C:\Windows\System32\WindowsPowerShell\v1.0"
  $strippedPathDevTools = Get-DevToolPresence
  $env:PENNY_TAURI_FORCE_SIDECAR = "1"
  $env:PENNY_TAURI_PORT = [string]$Port
  $env:PENNY_TAURI_READY_TIMEOUT_MS = [string]($TimeoutSeconds * 1000)
  $env:PENNY_TAURI_LOG = $serverLog
  $env:PENNY_SKIP_LMSTUDIO_PREP = "1"
  $env:PENNY_DATA_DIR = Join-Path $ProofDir "isolated-data"
  $env:PENNY_CONFIG_DIR = Join-Path $ProofDir "isolated-config"
  $env:PENNY_RUNTIME_STATE_DIR = Join-Path $ProofDir "isolated-runtime"

  $launchStarted = Get-Date
  $mainProcess = Start-Process -FilePath $shortcutInfo.target -WorkingDirectory $shortcutInfo.workingDirectory -PassThru
  $ready = $false
  $statusCode = $null
  $statusBody = $null
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $probe = Test-PennyStatus -ProbePort $Port
    $statusCode = $probe.StatusCode
    $statusBody = $probe.Body
    if ($probe.Ready) {
      $ready = $true
      break
    }
    Start-Sleep -Milliseconds 500
  }

  $sidecars = @(Get-CimInstance Win32_Process |
    Where-Object { $_.Name -ieq "penny-node.exe" -and $_.CommandLine -match [regex]::Escape($InstallDir) } |
    Select-Object ProcessId, Name, CommandLine)
  $startedSidecarPids = @($sidecars | ForEach-Object { $_.ProcessId })
  $proof.launch = [ordered]@{
    startedAt = $launchStarted.ToString("o")
    finishedAt = (Get-Date).ToString("o")
    launchTarget = $shortcutInfo.target
    workingDirectory = $shortcutInfo.workingDirectory
    strippedPath = $env:PATH
    strippedPathDevTools = $strippedPathDevTools
    ready = $ready
    statusCode = $statusCode
    statusBodyPreview = if ($statusBody) { $statusBody.Substring(0, [Math]::Min(500, $statusBody.Length)) } else { $null }
    processId = $mainProcess.Id
    sidecarProcesses = $sidecars
    log = $serverLog
  }
  if (-not $ready) { throw "Installed PennyOS did not become ready on port $Port." }

  $integrationResponse = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/penny/integrations" -UseBasicParsing -TimeoutSec 15
  $integrationStatus = ([string]$integrationResponse.Content) | ConvertFrom-Json
  $adapterMap = [ordered]@{}
  foreach ($adapter in @($integrationStatus.adapters)) { $adapterMap[[string]$adapter.id] = [bool]$adapter.enabled }
  $proof.integrations = [ordered]@{
    statusCode = [int]$integrationResponse.StatusCode
    schema = [string]$integrationStatus.schema
    cliAvailable = [bool]$integrationStatus.cli.available
    cliVersion = [string]$integrationStatus.cli.version
    cliOnPath = [bool]$integrationStatus.cli.onPath
    pathScope = [string]$integrationStatus.cli.pathScope
    bind = [string]$integrationStatus.runtime.bind
    adapters = $adapterMap
    setupSecretsIncluded = [bool]$integrationStatus.setup.secretsIncluded
    retention = $integrationStatus.retention
    pathPlan = [ordered]@{
      action = [string]$integrationStatus.pathPlan.action
      operation = [string]$integrationStatus.pathPlan.diff.operation
      preservesUnrelatedEntries = [bool]$integrationStatus.pathPlan.diff.preservesUnrelatedEntries
      preservesMemoryAndAppData = [bool]$integrationStatus.pathPlan.diff.preservesMemoryAndAppData
      confirmationTokenRedacted = $true
    }
  }
  if ($proof.integrations.statusCode -ne 200 -or $proof.integrations.schema -ne 'penny.integrations.v1') { throw 'Installed integrations route returned an invalid response.' }
  if (-not $proof.integrations.cliAvailable -or $proof.integrations.cliVersion -ne '2.0.0' -or -not $proof.integrations.cliOnPath) { throw 'Installed Settings did not discover the bundled CLI and PATH registration.' }
  if (-not $proof.integrations.adapters['native-cli'] -or -not $proof.integrations.adapters['acp'] -or -not $proof.integrations.adapters['mcp']) { throw 'Installed Settings did not expose the expected adapter availability.' }
  if ($proof.integrations.setupSecretsIncluded -or -not $proof.integrations.pathPlan.confirmationTokenRedacted) { throw 'Installed integrations receipt exposed setup secrets.' }

  Start-Sleep -Seconds 2
  if (-not $NoScreenshot) {
    $proof.screenshot = Save-PrimaryScreenshot -Path $screenshotPath
  }

  $proof.installData = Test-InstallDataClean -Root $InstallDir
  $roamingRoot = Join-Path $env:APPDATA "com.bitofshoe.pennyos"
  $localRoot = Join-Path $env:LOCALAPPDATA "com.bitofshoe.pennyos"
  $proof.appData = [ordered]@{
    roamingRoot = $roamingRoot
    roamingExists = (Test-Path $roamingRoot)
    selectedRoamingFiles = Get-SelectedFiles -Root $roamingRoot -Pattern "penny-memory|penny-open-loop|penny-pending-workspace|\.env$|penny-local-preferences"
    localRoot = $localRoot
    localExists = (Test-Path $localRoot)
    selectedLocalFiles = Get-SelectedFiles -Root $localRoot -Pattern "EBWebView|penny|log"
  }
  if (-not $proof.installData.clean) {
    throw "Packaged install directory contains writable Penny state under penny-runtime\\data."
  }

  New-Item -ItemType Directory -Force -Path $retentionProofRoot | Out-Null
  Set-Content -LiteralPath (Join-Path $retentionProofRoot 'retained.txt') -Value 'PennyOS uninstall retention proof' -Encoding UTF8

  # Close only the desktop process. The shared runtime must remain available to
  # CLI clients until the uninstaller's exact-identity shutdown hook stops it.
  Stop-StartedProcesses -MainProcess $mainProcess -SidecarPids @()
  $mainProcess = $null
  Start-Sleep -Milliseconds 750
  $afterDesktopClose = Test-PennyStatus -ProbePort $Port
  $proof.sharedRuntimeAfterDesktopClose = [ordered]@{
    ready = $afterDesktopClose.Ready
    statusCode = $afterDesktopClose.StatusCode
    sidecarPids = $startedSidecarPids
  }
  if (-not $afterDesktopClose.Ready) {
    throw "Shared Penny runtime did not remain ready after the desktop process closed."
  }

  $uninstallPath = Join-Path $InstallDir "uninstall.exe"
  $uninstallStarted = Get-Date
  $uninstallExitCode = $null
  if (-not $KeepInstalled) {
    if (-not (Test-Path $uninstallPath)) { throw "Uninstaller was missing: $uninstallPath" }
    $uninstallProcess = Start-Process -FilePath $uninstallPath -ArgumentList @("/S") -Wait -PassThru
    $uninstallExitCode = $uninstallProcess.ExitCode
    Start-Sleep -Seconds 2
  }
  $remainingProcesses = @(Get-ProcessSnapshot)
  $proof.uninstall = [ordered]@{
    skipped = [bool]$KeepInstalled
    startedAt = $uninstallStarted.ToString("o")
    finishedAt = (Get-Date).ToString("o")
    uninstaller = $uninstallPath
    exitCode = $uninstallExitCode
    installDirExists = (Test-Path $InstallDir)
    mcpBundleRemoved = -not (Test-Path -LiteralPath $installedMcpBundle)
    shortcutExists = (Test-Path $shortcutPath)
    remainingProcesses = $remainingProcesses
  }
  if (-not $KeepInstalled) {
    if ($uninstallExitCode -ne 0) { throw "Uninstaller exited with code $uninstallExitCode." }
    if (Test-Path $InstallDir) { throw "Install directory still exists after uninstall: $InstallDir" }
    if (-not $proof.uninstall.mcpBundleRemoved) { throw "Uninstall left the Penny MCP bundle behind." }
    if (Test-Path $shortcutPath) { throw "Start Menu shortcut still exists after uninstall: $shortcutPath" }
    if ($remainingProcesses.Count -gt 0) { throw "Penny processes remained after uninstall." }
    $userPathAfterUninstall = [Environment]::GetEnvironmentVariable('Path', 'User')
    $afterUninstallEntries = @(Get-NormalizedPathEntries $userPathAfterUninstall)
    $proof.pathRegistration.afterUninstall = $userPathAfterUninstall
    $proof.pathRegistration.removedOnUninstall = ($afterUninstallEntries -notcontains $normalizedInstallDir)
    $proof.pathRegistration.unrelatedEntriesPreservedAfterUninstall = (Test-PathSequenceEqual $beforeEntries $afterUninstallEntries)
    if (-not $proof.pathRegistration.removedOnUninstall) { throw "Uninstall left the Penny install directory on current-user PATH." }
    if (-not $proof.pathRegistration.unrelatedEntriesPreservedAfterUninstall) { throw "Uninstall changed unrelated current-user PATH entries." }
    $proof.uninstall.dataRetainedByDefault = Test-Path (Join-Path $retentionProofRoot 'retained.txt')
    if (-not $proof.uninstall.dataRetainedByDefault) { throw "Silent/default uninstall removed app data without an explicit removal choice." }
    $startedSidecarPids = @()
  }

  $proof.verdict = "passed"
} catch {
  $proof.verdict = "failed"
  $proof.error = $_.Exception.Message
  Stop-StartedProcesses -MainProcess $mainProcess -SidecarPids $startedSidecarPids
  if (-not $KeepInstalled) {
    $cleanupUninstaller = Join-Path $InstallDir "uninstall.exe"
    if (Test-Path $cleanupUninstaller) {
      try {
        $cleanupProcess = Start-Process -FilePath $cleanupUninstaller -ArgumentList @("/S") -Wait -PassThru
        Start-Sleep -Seconds 2
        $proof.uninstall = [ordered]@{
          cleanupAfterFailure = $true
          uninstaller = $cleanupUninstaller
          exitCode = $cleanupProcess.ExitCode
          installDirExists = (Test-Path $InstallDir)
          shortcutExists = (Test-Path (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\PennyOS.lnk"))
          remainingProcesses = @(Get-ProcessSnapshot)
        }
      } catch {
        $proof.uninstall = [ordered]@{
          cleanupAfterFailure = $true
          uninstaller = $cleanupUninstaller
          error = $_.Exception.Message
          installDirExists = (Test-Path $InstallDir)
          remainingProcesses = @(Get-ProcessSnapshot)
        }
      }
    }
  }
  throw
} finally {
  $env:PATH = $oldPath
  $env:PENNY_TAURI_FORCE_SIDECAR = $oldForceSidecar
  $env:PENNY_TAURI_PORT = $oldPort
  $env:PENNY_TAURI_READY_TIMEOUT_MS = $oldTimeout
  $env:PENNY_TAURI_LOG = $oldLog
  $env:PENNY_SKIP_LMSTUDIO_PREP = $oldSkipPrep

  if ($pathMarkerExisted) {
    New-Item -Path $pathMarkerKey -Force | Out-Null
    New-ItemProperty -LiteralPath $pathMarkerKey -Name AddToPath -PropertyType DWord -Value $pathMarkerBefore -Force | Out-Null
  } elseif (Test-Path $pathMarkerKey) {
    Remove-ItemProperty -LiteralPath $pathMarkerKey -Name AddToPath -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $retentionProofRoot) {
    $resolvedRetentionRoot = (Resolve-Path -LiteralPath $retentionProofRoot).Path
    $expectedRetentionParent = Join-Path $env:APPDATA 'com.bitofshoe.pennyos'
    if ($resolvedRetentionRoot.StartsWith($expectedRetentionParent, [StringComparison]::OrdinalIgnoreCase)) {
      Remove-Item -LiteralPath $resolvedRetentionRoot -Recurse -Force
    }
  }
  if (Test-Path -LiteralPath $outsideDirectory) {
    $resolvedOutsideDirectory = (Resolve-Path -LiteralPath $outsideDirectory).Path
    $expectedOutsideParent = [IO.Path]::GetTempPath()
    if ($resolvedOutsideDirectory.StartsWith($expectedOutsideParent, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedOutsideDirectory) -like 'PennyOSCliPathProof-*') {
      Remove-Item -LiteralPath $resolvedOutsideDirectory -Recurse -Force
    }
  }

  $proof.finishedAt = (Get-Date).ToString("o")
  $proof | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $proofPath -Encoding UTF8
  $proof | ConvertTo-Json -Depth 8
}
