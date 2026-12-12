#requires -Version 7.4
[CmdletBinding()]
param([switch]$Qualify)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/../.."
. "$PSScriptRoot/Identity.ps1"
if (!$IsWindows -or !$env:LOCALAPPDATA) { throw 'Windows is required for local signing' }
if ($env:CI -or $env:GITHUB_ACTIONS) { throw 'Run signing on the local release PC, outside CI' }
if (git status --porcelain) { throw 'Commit changes before building a signed release' }
& "$PSScriptRoot/Check-Repository.ps1"
$revision = git rev-parse HEAD
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$' -or
    (Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version -ne $version -or
    (Get-Content package-lock.json -Raw | ConvertFrom-Json -AsHashtable).version -ne $version -or
    (Get-Content src-tauri/Cargo.toml -Raw) -notmatch ('(?m)^version = "' + [regex]::Escape($version) + '"\s*$')) {
    throw 'Check release versions in npm, Tauri and Cargo'
}

$public = Get-StudioIdentity
Test-StudioExpiration $public
$pin = $public.GetCertHashString('SHA256')
$thumb = $public.Thumbprint
$config = Join-Path $env:LOCALAPPDATA 'STLWarehouseStudio-Signing/local-signing.json'
$settings = (Get-Content -LiteralPath $config -Raw | ConvertFrom-Json).bundle.windows
if ($settings.certificateThumbprint -ne $thumb -or $settings.digestAlgorithm -ne 'sha256' -or
    $settings.tsp -ne $true -or $settings.timestampUrl -ne 'http://timestamp.digicert.com') {
    throw 'Local identity or timestamp settings differ from the signing policy'
}
$private = Get-Item -LiteralPath "Cert:\CurrentUser\My\$thumb"
if (!$private.HasPrivateKey -or $private.GetCertHashString('SHA256') -ne $pin) { throw 'Missing matching signing key' }
$kits = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$tool = Get-ChildItem "$kits/bin/*/x64/signtool.exe" -File |
    Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$tool) { throw 'Install the x64 Windows SDK signing tools' }

if ($Qualify) { & "$PSScriptRoot/Validate.ps1" }
# Compile in the normal Cargo cache. Bundle only a fresh copy in an isolated target.
$previousTarget = $env:CARGO_TARGET_DIR
try {
    $target = (Resolve-Path src-tauri).Path + '\target'
    $env:CARGO_TARGET_DIR = $target
    $tauri = (Resolve-Path node_modules/.bin/tauri.cmd).Path
    & $tauri build --no-bundle --no-sign
    if ((git status --porcelain) -or (git rev-parse HEAD) -ne $revision) { throw 'Source changed during build' }

    $name = "$version-$($revision.Substring(0,7))-$(Get-Date -Format yyyyMMdd-HHmmss)"
    $archive = Join-Path $target 'signed'
    $work = Join-Path $target "signing-work/$name"
    $release = New-Item -ItemType Directory -Path "$work/release"
    $stage = New-Item -ItemType Directory -Path "$work/staging"
    $app = 'stlwarehouse-build-render.exe'
    $prefix = "STLWarehouse.Studio_$($version)_x64"
    $portable = "$stage/$prefix-portable.exe"
    Copy-Item -LiteralPath "$target/release/$app" -Destination $portable
    Copy-Item -LiteralPath "$target/release/$app" -Destination "$release/$app"
    & $tool.FullName sign /sha1 $thumb /fd SHA256 /tr $settings.timestampUrl /td SHA256 $portable

    # Pass only the validated signing fields, never arbitrary local build hooks.
    $override = "$work/signing.json"
    @{bundle=@{windows=@{certificateThumbprint=$thumb;digestAlgorithm='sha256'
        timestampUrl=$settings.timestampUrl;tsp=$true}}} | ConvertTo-Json -Depth 4 |
        Set-Content -LiteralPath $override -Encoding utf8NoBOM
    $env:CARGO_TARGET_DIR = $work
    & $tauri bundle --config $override
    Copy-Item -LiteralPath "$release/bundle/msi/STLWarehouse Studio_$($version)_x64_en-US.msi" -Destination "$stage/$($prefix)_en-US.msi"
    Copy-Item -LiteralPath "$release/bundle/nsis/STLWarehouse Studio_$($version)_x64-setup.exe" -Destination "$stage/$prefix-setup.exe"
    Get-ChildItem -LiteralPath $stage.FullName -File | Sort-Object Name | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName).Hash)  $($_.Name)"
    } | Set-Content -LiteralPath "$stage/SHA256SUMS" -Encoding ascii

    & "$PSScriptRoot/Verify.ps1" -Directory $stage.FullName -Version $version -RequireManifest
    @{version=$version;revision=$revision;certificateSha256=$pin;trust='self-signed'
      qualifiedLocally=[bool]$Qualify;builtUtc=[DateTime]::UtcNow.ToString('o')} |
      ConvertTo-Json | Set-Content -LiteralPath "$stage/build.json" -Encoding utf8NoBOM
    $null = New-Item -ItemType Directory -Path $archive -Force
    [IO.Directory]::Move($stage.FullName, "$archive/$name")
    $name | Set-Content -LiteralPath "$archive/latest.txt" -Encoding ascii
    Write-Host "Verified self-signed artifacts in $archive/$name"
} finally {
    $env:CARGO_TARGET_DIR = $previousTarget
}
