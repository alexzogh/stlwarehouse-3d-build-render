#requires -Version 7.4
[CmdletBinding()]
param(
    [string]$Directory,
    [string]$Version = (Get-Content "$PSScriptRoot/../../package.json" -Raw | ConvertFrom-Json).version,
    [switch]$RequireManifest,
    [switch]$AllowRetired
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Identity.ps1"
if (-not ('StudioAuthenticode' -as [type])) { Add-Type -Path "$PSScriptRoot/Authenticode.cs" }

function Test-StudioArtifact($File) {
    $cms = [Security.Cryptography.Pkcs.SignedCms]::new()
    $cms.Decode([StudioAuthenticode]::Read($File.FullName))
    if ($cms.ContentInfo.ContentType.Value -ne '1.3.6.1.4.1.311.2.1.4' -or $cms.SignerInfos.Count -ne 1) {
        throw "Expected one Authenticode signer on $File"
    }
    $signer = $cms.SignerInfos[0]
    $fingerprint = $signer.Certificate.GetCertHashString('SHA256')
    $expected = if ($AllowRetired) { Get-StudioIdentity $fingerprint } else { Get-StudioIdentity }
    if ($expected.GetCertHashString('SHA256') -ne $fingerprint) { throw "Unexpected signer on $File" }
    if ($signer.DigestAlgorithm.Value -ne '2.16.840.1.101.3.4.2.1') { throw 'Expected SHA-256' }
    # Verify the pinned signer and recompute the actual file digest via the Windows SIP.
    # A self-signed certificate is deliberately absent from Windows trusted roots.
    $cms.CheckSignature($true)
    [StudioAuthenticode]::VerifyFile($File.FullName, $cms.ContentInfo.Content)

    $timestamps = @($signer.UnsignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.3.3.1' })
    if ($timestamps.Count -ne 1 -or $timestamps[0].Values.Count -ne 1) { throw "Missing or ambiguous timestamp on $File" }
    $raw = $timestamps[0].Values[0].RawData
    $token = $tsa = $null
    $read = 0
    if (![Security.Cryptography.Pkcs.Rfc3161TimestampToken]::TryDecode([ReadOnlyMemory[byte]]::new($raw), [ref]$token, [ref]$read) -or
        $read -ne $raw.Length -or !$token.VerifySignatureForSignerInfo($signer, [ref]$tsa, $null)) {
        throw "Invalid timestamp on $File"
    }
    $when = $token.TokenInfo.Timestamp.LocalDateTime
    if ($when -lt $expected.NotBefore -or $when -gt $expected.NotAfter) { throw 'Signer invalid at timestamp' }
    $chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
    try {
        $chain.ChainPolicy.ExtraStore.AddRange($token.AsSignedCms().Certificates)
        $chain.ChainPolicy.VerificationTime = $when
        $null = $chain.ChainPolicy.ApplicationPolicy.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.8'))
        if (!$chain.Build($tsa)) { throw "Timestamp authority validation failed: $($chain.ChainStatus.Status)" }
    } finally { $chain.Dispose() }
    Write-Host "Verified $($File.Name) | $fingerprint | $($when.ToUniversalTime().ToString('u'))"
    return $fingerprint
}

if (!$Directory) {
    $signed = Join-Path $PSScriptRoot '../../src-tauri/target/signed'
    $Directory = Join-Path $signed (Get-Content -LiteralPath "$signed/latest.txt" -First 1)
    $RequireManifest = $true
}
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric release version' }
$prefix = "STLWarehouse.Studio_$($Version)_x64"
$names = @("$prefix-portable.exe", "$prefix-setup.exe", "$($prefix)_en-US.msi")
$actual = @(Get-ChildItem -LiteralPath $Directory -File -Force | Where-Object Extension -in '.exe','.msi')
if (Compare-Object $names @($actual.Name)) { throw "Missing or extra release files. Expected $names" }
$manifest = Join-Path $Directory SHA256SUMS
$check = $RequireManifest -or (Test-Path -LiteralPath $manifest)
if ($check) { $lines = @(Get-Content -LiteralPath $manifest) }
$pin = $null
foreach ($name in $names) {
    $file = Get-Item -LiteralPath (Join-Path $Directory $name)
    if ($check -and "$((Get-FileHash -LiteralPath $file.FullName).Hash)  $name" -notin $lines) {
        throw "Checksum mismatch for $name"
    }
    $current = Test-StudioArtifact $file
    if ($pin -and $pin -ne $current) { throw 'Mixed signing identities in release' }
    $pin = $current
}
