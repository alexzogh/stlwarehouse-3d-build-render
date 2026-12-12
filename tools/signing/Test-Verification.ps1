#requires -Version 7.4
param([Parameter(Mandatory)][string]$Directory, [string]$Version = '0.2.1', [switch]$AllowRetired)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Identity.ps1"
$cert = Get-StudioIdentity
function Assert-Rejected([string]$Scenario, [scriptblock]$Action, [string]$Reason) {
    try { & $Action }
    catch {
        if ($_.Exception.Message -notmatch $Reason) { throw }
        Write-Host "Rejected $Scenario"
        return
    }
    throw "Unexpectedly accepted $Scenario"
}
Assert-Rejected 'expired certificate' { Test-StudioExpiration $cert $cert.NotAfter } 'outside validity'
Assert-Rejected 'unknown signer' { Get-StudioIdentity ('0' * 64) } 'matching signing identity'
& "$PSScriptRoot/Verify.ps1" -Directory $Directory -Version $Version -AllowRetired:$AllowRetired
$test = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "studio-check-$(New-Guid)")
try {
    $verify = { & "$PSScriptRoot/Verify.ps1" -Directory $test.FullName -Version $Version -AllowRetired:$AllowRetired }
    Copy-Item -Path "$Directory/*.exe" -Destination $test.FullName
    Assert-Rejected 'missing MSI' $verify 'Missing or extra'
    Copy-Item -Path "$Directory/*.msi" -Destination $test.FullName
    $sums = Join-Path $test.FullName SHA256SUMS
    Set-Content -LiteralPath $sums -Value 'bad manifest'
    Assert-Rejected 'bad checksums' $verify 'Checksum mismatch'
    Remove-Item -LiteralPath $sums
    # Change an authenticated byte in a disposable PE copy, leaving its CMS intact.
    $stream = [IO.File]::Open((Get-Item "$test/*-portable.exe").FullName, 'Open', 'ReadWrite')
    try {
        $stream.Position = 16384
        $byte = $stream.ReadByte()
        $stream.Position = 16384
        $stream.WriteByte($byte -bxor 1)
    } finally { $stream.Dispose() }
    Assert-Rejected 'modified executable' $verify 'VerifyFile'
} finally {
    if ($test.Name -match '^studio-check-[a-f0-9-]{36}$' -and
        $test.Parent.FullName -eq (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')) {
        Remove-Item -LiteralPath $test.FullName -Recurse -Force
    }
}
