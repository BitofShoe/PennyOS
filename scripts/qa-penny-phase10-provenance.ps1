param(
  [string]$Out = ""
)

$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Security -ErrorAction Stop
$repoRoot = (Resolve-Path (Join-Path (Split-Path -Parent $PSCommandPath) '..')).Path
if (-not $Out) { $Out = Join-Path $repoRoot 'output\phase10-provenance-receipt.json' }
$outFull = [IO.Path]::GetFullPath($Out)
$outParent = Split-Path -Parent $outFull
New-Item -ItemType Directory -Force -Path $outParent | Out-Null

function Get-Relative([string]$Path) {
  $full = [IO.Path]::GetFullPath($Path)
  $prefix = $repoRoot.TrimEnd('\') + '\'
  if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Receipt path escaped the repository: $full" }
  return $full.Substring($prefix.Length).Replace('\', '/')
}

function Get-Artifact([string]$RelativePath) {
  $full = Join-Path $repoRoot $RelativePath
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
    return [ordered]@{ path = $RelativePath.Replace('\', '/'); exists = $false }
  }
  $item = Get-Item -LiteralPath $full
  $signature = Get-AuthenticodeSignature -LiteralPath $full
  return [ordered]@{
    path = $RelativePath.Replace('\', '/')
    exists = $true
    bytes = [long]$item.Length
    sha256 = (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant()
    signature = [ordered]@{
      status = [string]$signature.Status
      valid = $signature.Status -eq [System.Management.Automation.SignatureStatus]::Valid
      signer = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Subject } else { $null }
      thumbprint = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Thumbprint } else { $null }
    }
  }
}

function Get-LatestProof([string]$RelativeDirectory, [string]$Filter) {
  $directory = Join-Path $repoRoot $RelativeDirectory
  $file = Get-ChildItem -LiteralPath $directory -File -Filter $Filter -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $file) { return [ordered]@{ found = $false; path = "$($RelativeDirectory.Replace('\', '/'))/$Filter"; verdict = 'missing' } }
  $parsed = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
  return [ordered]@{
    found = $true
    path = Get-Relative $file.FullName
    verdict = [string]$parsed.verdict
    finishedAt = [string]$parsed.finishedAt
    modelLifecycleCommandsIssued = if ($null -ne $parsed.modelLifecycleCommandsIssued) { [int]$parsed.modelLifecycleCommandsIssued } else { 0 }
  }
}

function Get-CodeSigningCertificates {
  $found = @()
  foreach ($store in @('Cert:\CurrentUser\My', 'Cert:\LocalMachine\My')) {
    try {
      foreach ($certificate in @(Get-ChildItem -Path $store -ErrorAction Stop)) {
        $codeSigning = @($certificate.EnhancedKeyUsageList | Where-Object { $_.ObjectId.Value -eq '1.3.6.1.5.5.7.3.3' }).Count -gt 0
        if ($certificate.HasPrivateKey -and $certificate.NotAfter -gt (Get-Date) -and $codeSigning) {
          $found += [ordered]@{ store = $store; subject = [string]$certificate.Subject; thumbprint = [string]$certificate.Thumbprint; notAfter = $certificate.NotAfter.ToString('o') }
        }
      }
    } catch {}
  }
  return @($found)
}

$artifacts = @(
  Get-Artifact 'src-tauri\target\release\bundle\nsis\PennyOS_0.1.4_x64-setup.exe'
  Get-Artifact 'src-tauri\target\release\bundle\msi\PennyOS_0.1.4_x64_en-US.msi'
  Get-Artifact 'src-tauri\target\release\pennyos.exe'
  Get-Artifact 'src-tauri\binaries\penny-x86_64-pc-windows-msvc.exe'
  Get-Artifact 'src-tauri\binaries\penny-node-x86_64-pc-windows-msvc.exe'
  Get-Artifact 'docs\penny-sbom.cdx.json'
  Get-Artifact 'docs\penny-third-party-license-review.json'
)
$sbom = Get-Content -LiteralPath (Join-Path $repoRoot 'docs\penny-sbom.cdx.json') -Raw | ConvertFrom-Json
$licenses = Get-Content -LiteralPath (Join-Path $repoRoot 'docs\penny-third-party-license-review.json') -Raw | ConvertFrom-Json
$os = Get-CimInstance Win32_OperatingSystem
$windowsPowerShell = (& powershell.exe -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion.ToString()' | Select-Object -Last 1).Trim()
$powerShellCore = (& pwsh.exe -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion.ToString()' | Select-Object -Last 1).Trim()
$terminal = Get-AppxPackage Microsoft.WindowsTerminal -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1
$certificates = @(Get-CodeSigningCertificates)
$proofs = [ordered]@{
  cleanInstall = Get-LatestProof 'output\phase10-clean-windows-proof' 'penny-tauri-clean-windows-proof-*.json'
  installedIntegrations = Get-LatestProof 'output\phase10-integrations-installed-proof' 'penny-tauri-clean-windows-proof-*.json'
  upgrade = Get-LatestProof 'output\phase10-upgrade-proof' 'penny-cli-upgrade-proof-*.json'
  repairRollback = Get-LatestProof 'output\phase10-repair-rollback-proof' 'penny-install-repair-rollback-proof-*.json'
  performance = Get-LatestProof 'output' 'phase10-performance-receipt.json'
  lifecycle = Get-LatestProof 'output' 'phase10-lifecycle-receipt.json'
}
$machineProofsPass = $proofs.cleanInstall.verdict -eq 'passed' `
  -and $proofs.installedIntegrations.verdict -eq 'passed' `
  -and $proofs.upgrade.verdict -eq 'pass' `
  -and $proofs.repairRollback.verdict -eq 'pass' `
  -and $proofs.performance.verdict -eq 'pass' `
  -and $proofs.lifecycle.verdict -like 'pass*'
$allArtifactsExist = @($artifacts | Where-Object { -not $_.exists }).Count -eq 0
$allSigned = @($artifacts | Where-Object { $_.path -match '\.(exe|msi)$' -and -not $_.signature.valid }).Count -eq 0
$licenseInventoryPass = [int]$licenses.componentCount -gt 0 -and [int]$licenses.unknownLicenseCount -eq 0 -and [int]$sbom.components.Count -eq [int]$licenses.componentCount
$gitCommit = (& git -C $repoRoot rev-parse HEAD).Trim()
$gitStatus = @(& git -C $repoRoot status --porcelain)

$receipt = [ordered]@{
  schema = 'penny.phase10-provenance.v1'
  generatedAt = (Get-Date).ToString('o')
  source = [ordered]@{ commit = $gitCommit; worktreeClean = $gitStatus.Count -eq 0; dirtyEntryCount = $gitStatus.Count }
  platform = [ordered]@{
    caption = [string]$os.Caption
    version = [string]$os.Version
    build = [string]$os.BuildNumber
    architecture = [string]$os.OSArchitecture
    windowsPowerShell = $windowsPowerShell
    powerShellCore = $powerShellCore
    cmd = ((& cmd.exe /d /c ver) -join ' ').Trim()
    windowsTerminal = if ($terminal) { [string]$terminal.Version } else { $null }
    contract = 'docs/penny-supported-platforms.md'
  }
  artifacts = $artifacts
  dependencyInventory = [ordered]@{
    sbomFormat = [string]$sbom.bomFormat
    sbomSpecVersion = [string]$sbom.specVersion
    components = [int]$sbom.components.Count
    licenseReviewComponents = [int]$licenses.componentCount
    unknownLicenses = [int]$licenses.unknownLicenseCount
    pass = $licenseInventoryPass
  }
  signing = [ordered]@{
    allReleaseExecutablesValid = $allSigned
    usableCodeSigningCertificateFound = $certificates.Count -gt 0
    usableCertificates = $certificates
    status = if ($allSigned) { 'passed' } elseif ($certificates.Count -gt 0) { 'pending-signing-operation' } else { 'blocked-no-code-signing-certificate' }
  }
  proofs = $proofs
  machineEvidence = [ordered]@{ artifactsExist = $allArtifactsExist; proofsPass = $machineProofsPass; dependencyInventoryPass = $licenseInventoryPass }
  externalGates = @(
    'Authenticode-sign installer, MSI, desktop binary, and native CLI with a trusted code-signing certificate.'
    'Repeat clean install/upgrade/uninstall as a non-builder user or clean Windows 11 VM with no developer toolchain.'
    'Capture actual Windows Terminal 60/80/120-column screens and complete human normal-font recognition/accessibility review.'
    'Observe actual OS sleep/resume, logoff, and firewall-prompt behavior; current receipts use labeled safe substitutions.'
  )
  modelLifecycleCommandsIssued = 0
  verdict = if ($allArtifactsExist -and $machineProofsPass -and $licenseInventoryPass -and $allSigned) { 'pass' } elseif ($allArtifactsExist -and $machineProofsPass -and $licenseInventoryPass) { 'machine-evidence-pass-signing-and-external-gates-pending' } else { 'failed' }
}

[IO.File]::WriteAllText($outFull, (($receipt | ConvertTo-Json -Depth 14) + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
$receipt | ConvertTo-Json -Depth 14
if ($receipt.verdict -eq 'failed') { exit 1 }
