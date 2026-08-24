param(
  [string]$CertificateThumbprint = $env:PENNY_WINDOWS_CERT_THUMBPRINT,
  [string]$TimestampUrl = $env:PENNY_WINDOWS_TIMESTAMP_URL,
  [switch]$Execute,
  [string]$Out = ""
)

$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Security -ErrorAction Stop
$repoRoot = (Resolve-Path (Join-Path (Split-Path -Parent $PSCommandPath) '..')).Path
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $Out) { $Out = Join-Path $repoRoot 'output\phase10-signing-readiness.json' }
$outFull = [IO.Path]::GetFullPath($Out)
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outFull) | Out-Null

function Get-SignTool {
  $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $kitRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
  $candidate = Get-ChildItem -LiteralPath $kitRoot -Recurse -File -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1
  if (-not $candidate) { throw 'Windows SDK x64 signtool.exe was not found.' }
  return $candidate.FullName
}

function Get-CodeSigningCertificate([string]$Thumbprint) {
  $normalized = ($Thumbprint -replace '[^A-Fa-f0-9]', '').ToUpperInvariant()
  if (-not $normalized) { return $null }
  foreach ($store in @('Cert:\CurrentUser\My', 'Cert:\LocalMachine\My')) {
    $certificate = Get-ChildItem -Path $store -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $normalized } | Select-Object -First 1
    if ($certificate) {
      $codeSigning = @($certificate.EnhancedKeyUsageList | Where-Object { $_.ObjectId.Value -eq '1.3.6.1.5.5.7.3.3' }).Count -gt 0
      return [ordered]@{
        object = $certificate
        store = $store
        thumbprint = $normalized
        subject = [string]$certificate.Subject
        hasPrivateKey = [bool]$certificate.HasPrivateKey
        codeSigningEku = $codeSigning
        timeValid = $certificate.NotBefore -le (Get-Date) -and $certificate.NotAfter -gt (Get-Date)
      }
    }
  }
  return $null
}

function Invoke-Checked([string]$FilePath, [string[]]$Arguments) {
  $process = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $repoRoot -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Command exited with code $($process.ExitCode): $FilePath $($Arguments -join ' ')" }
}

function Get-SignatureReceipt([string]$Path) {
  $signature = Get-AuthenticodeSignature -LiteralPath $Path
  return [ordered]@{
    path = $Path.Substring(($repoRoot.TrimEnd('\') + '\').Length).Replace('\', '/')
    sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    status = [string]$signature.Status
    signer = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Subject } else { $null }
    thumbprint = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Thumbprint } else { $null }
  }
}

$signTool = Get-SignTool
$certificate = Get-CodeSigningCertificate $CertificateThumbprint
$timestampValid = $false
if ($TimestampUrl) {
  try { $timestampValid = ([Uri]$TimestampUrl).Scheme -in @('http', 'https') } catch { $timestampValid = $false }
}
$receipt = [ordered]@{
  schema = 'penny.windows-signing.v1'
  generatedAt = (Get-Date).ToString('o')
  mode = if ($Execute) { 'execute' } else { 'readiness' }
  signTool = $signTool
  certificate = if ($certificate) { [ordered]@{ store = $certificate.store; thumbprint = $certificate.thumbprint; subject = $certificate.subject; hasPrivateKey = $certificate.hasPrivateKey; codeSigningEku = $certificate.codeSigningEku; timeValid = $certificate.timeValid } } else { $null }
  timestampUrlConfigured = $timestampValid
  plannedOrder = @('stage sidecars', 'sign packaged native CLI', 'Tauri build with certificateThumbprint/digestAlgorithm/timestampUrl', 'verify desktop, sidecar, NSIS, and MSI signatures', 'rerun installed lifecycle against signed hashes')
  artifacts = @()
  modelLifecycleCommandsIssued = 0
  verdict = 'not-run'
  error = $null
}

try {
  if (-not $Execute) {
    $receipt.verdict = if (-not $certificate) { 'blocked-no-code-signing-certificate' } elseif (-not $certificate.hasPrivateKey -or -not $certificate.codeSigningEku -or -not $certificate.timeValid) { 'blocked-certificate-not-usable' } elseif (-not $timestampValid) { 'blocked-no-timestamp-url' } else { 'ready-to-sign' }
  } else {
    if (-not $certificate) { throw 'The requested code-signing certificate was not found in CurrentUser or LocalMachine personal stores.' }
    if (-not $certificate.hasPrivateKey -or -not $certificate.codeSigningEku -or -not $certificate.timeValid) { throw 'The requested certificate is not a currently valid code-signing certificate with a private key.' }
    if (-not $timestampValid) { throw 'A valid HTTP(S) timestamp URL is required.' }
    if (@(& git -C $repoRoot status --porcelain).Count -ne 0) { throw 'Signing requires a clean source worktree.' }

    Invoke-Checked (Get-Command node.exe -ErrorAction Stop).Source @('scripts/penny-tauri-build-sidecar.js')
    Invoke-Checked (Get-Command node.exe -ErrorAction Stop).Source @('scripts/penny-cli-build.js')
    $cli = Join-Path $repoRoot 'src-tauri\binaries\penny-x86_64-pc-windows-msvc.exe'
    $signArguments = @('sign', '/fd', 'SHA256', '/sha1', $certificate.thumbprint, '/tr', $TimestampUrl, '/td', 'SHA256', '/v', $cli)
    if ($certificate.store -eq 'Cert:\LocalMachine\My') { $signArguments = @('sign', '/sm', '/fd', 'SHA256', '/sha1', $certificate.thumbprint, '/tr', $TimestampUrl, '/td', 'SHA256', '/v', $cli) }
    Invoke-Checked $signTool $signArguments

    $configRoot = Join-Path $repoRoot "output\windows-signing-$stamp"
    New-Item -ItemType Directory -Force -Path $configRoot | Out-Null
    $signConfig = Join-Path $configRoot 'tauri.windows-signing.json'
    $config = [ordered]@{ bundle = [ordered]@{ windows = [ordered]@{ certificateThumbprint = $certificate.thumbprint; digestAlgorithm = 'sha256'; timestampUrl = $TimestampUrl } } }
    [IO.File]::WriteAllText($signConfig, (($config | ConvertTo-Json -Depth 6) + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
    Invoke-Checked (Get-Command node.exe -ErrorAction Stop).Source @('scripts/penny-tauri-cli.js', 'build', '--config', $signConfig)

    $targets = @(
      $cli,
      (Join-Path $repoRoot 'src-tauri\binaries\penny-node-x86_64-pc-windows-msvc.exe'),
      (Join-Path $repoRoot 'src-tauri\target\release\pennyos.exe'),
      (Join-Path $repoRoot 'src-tauri\target\release\bundle\nsis\PennyOS_0.1.4_x64-setup.exe'),
      (Join-Path $repoRoot 'src-tauri\target\release\bundle\msi\PennyOS_0.1.4_x64_en-US.msi')
    )
    foreach ($target in $targets) {
      if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Signed build artifact is missing: $target" }
      Invoke-Checked $signTool @('verify', '/pa', '/all', '/v', $target)
      $artifact = Get-SignatureReceipt $target
      if ($artifact.status -ne 'Valid') { throw "Authenticode validation failed for $($artifact.path): $($artifact.status)" }
      $receipt.artifacts += $artifact
    }
    $receipt.verdict = 'pass'
  }
} catch {
  $receipt.error = $_.Exception.Message
  $receipt.verdict = 'failed'
  throw
} finally {
  [IO.File]::WriteAllText($outFull, (($receipt | ConvertTo-Json -Depth 10) + [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
  $receipt | ConvertTo-Json -Depth 10
}
