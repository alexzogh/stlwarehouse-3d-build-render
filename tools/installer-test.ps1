# Destructive installation checks belong exclusively on the disposable Windows runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Use a disposable GitHub-hosted Windows runner for setup and removal tests.'
}
function Invoke-StudioSetup([string]$File, [string]$Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode -notin @(0,3010)) { throw "$File returned $($process.ExitCode)" }
}
function Get-StudioInstall {
    foreach ($root in @('HKLM:\Software','HKLM:\Software\WOW6432Node','HKCU:\Software')) {
        $key = "$root\Microsoft\Windows\CurrentVersion\Uninstall"
        # A new runner has no per-user uninstall branch until the first install.
        if (Test-Path -LiteralPath $key) {
            Get-ChildItem -LiteralPath $key | Where-Object { $_.GetValue('DisplayName') -like 'STLWarehouse*' } |
                ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath }
        }
    }
}
function Assert-StudioVersion([string]$Version) {
    $found = @(Get-StudioInstall)
    $found | Format-Table DisplayName,DisplayVersion
    if ($found.Count -ne 1 -or $found[0].DisplayVersion -ne $Version) {throw "Expected one installation at $Version"}
}
$previous = Join-Path $env:RUNNER_TEMP 'legacy.msi'
gh release download v0.1.1 -p '*.msi' -O $previous
if ($LASTEXITCODE -ne 0 -or (Get-FileHash $previous).Hash -ne '32DF9780B14EB61446C2593D3875A91D5DF7109665276275AB610C7BAA694525') {
    throw 'Legacy release checksum mismatch'
}
$msi = (Get-Item 'src-tauri/target/release/bundle/msi/*.msi').FullName
$nsis = (Get-Item 'src-tauri/target/release/bundle/nsis/*-setup.exe').FullName
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if (Get-StudioInstall) { throw 'Runner has an existing Studio installation' }
Invoke-StudioSetup msiexec.exe ('/i "{0}" /qn /norestart' -f $previous)
Assert-StudioVersion '0.1.1'
Invoke-StudioSetup msiexec.exe ('/i "{0}" /qn /norestart' -f $msi)
Assert-StudioVersion $version
if (!(Test-Path 'Registry::HKEY_CLASSES_ROOT\.swh')) {throw 'Missing project association'}
Invoke-StudioSetup msiexec.exe ('/x "{0}" /qn /norestart' -f $msi)
if (Get-StudioInstall) {throw 'MSI remained installed'}
Invoke-StudioSetup $nsis '/S'
Assert-StudioVersion $version
$remove = (Get-StudioInstall).UninstallString.Trim('"')
if (!(Test-Path -LiteralPath $remove -PathType Leaf)) {throw 'Missing NSIS uninstall program'}
Invoke-StudioSetup $remove '/S'
Start-Sleep -Seconds 5
if (Get-StudioInstall) {throw 'NSIS remained installed'}
