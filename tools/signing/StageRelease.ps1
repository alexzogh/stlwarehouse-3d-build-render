#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Windows, [Parameter(Mandatory)][string]$Mac)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$Windows = (Resolve-Path -LiteralPath $Windows).Path
$Mac = (Resolve-Path -LiteralPath $Mac).Path
Set-Location "$PSScriptRoot/../.."
node tools/version.mjs
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$revision = git rev-parse HEAD
$winBuild = Get-Content -LiteralPath "$Windows/build.json" -Raw | ConvertFrom-Json
$macBuild = Get-Content -LiteralPath "$Mac/build.json" -Raw | ConvertFrom-Json
foreach ($record in @($winBuild, $macBuild)) {
    if ($record.version -cne $version -or $record.revision -cne $revision) {
        throw 'Both builds must match this version and Git revision'
    }
}
if ($winBuild.qualifiedLocally -isnot [bool] -or !$winBuild.qualifiedLocally -or
    $macBuild.notarized -isnot [bool] -or !$macBuild.notarized) {
    throw 'Expected Windows qualification and a Mac notarization receipt'
}
if (git status --porcelain) { throw 'Use the clean checkout that produced both builds' }
& "$PSScriptRoot/Verify.ps1" -Directory $Windows -Version $version -RequireManifest
$prefix = "STLWarehouse.Studio_$version"
$dmg = "$($prefix)_arm64.dmg"
$hash = (Get-FileHash -LiteralPath "$Mac/$dmg" -Algorithm SHA256).Hash
if ((Get-Content -LiteralPath "$Mac/SHA256SUMS" -Raw).Trim() -ne "$hash  $dmg") {
    throw 'Mac disk image checksum mismatch'
}
$stage = New-Item -ItemType Directory -Path "src-tauri/target/combined-$version-$(New-Guid)"
$names = @("$($prefix)_x64-portable.exe", "$($prefix)_x64-setup.exe", "$($prefix)_x64_en-US.msi")
foreach ($name in $names) { Copy-Item -LiteralPath "$Windows/$name" -Destination $stage.FullName }
Copy-Item -LiteralPath "$Mac/$dmg" -Destination $stage.FullName
$lines = foreach ($name in ($names + $dmg)) {
    "$((Get-FileHash -LiteralPath (Join-Path $stage.FullName $name)).Hash.ToLowerInvariant())  $name"
}
if ($lines[-1] -ne "$hash  $dmg") { throw 'Mac disk image changed during staging' }
$lines | Set-Content -LiteralPath (Join-Path $stage.FullName 'SHA256SUMS') -Encoding ascii
& "$PSScriptRoot/Verify.ps1" -Directory $stage.FullName -Version $version -RequireManifest
Write-Host "Combined files staged in $stage. Mac signature verification runs on macOS."
