#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Set-Location "$PSScriptRoot/../.."
$tracked = git -c core.quotePath=false ls-files
if ($LASTEXITCODE) { throw 'Cannot inspect Git index' }
if ($tracked -match '(\.(pfx|p12|pvk|key|pem)$|(^|/)(local-signing\.json|tauri\.signing\.local\.json|\.env\.signing.*)$|^certificates/private/)') {
    throw 'Remove private signing files or local configuration from the Git index'
}
# Return filenames only. Never print potential key material to CI logs.
$keys = git grep --cached -l -E -e '[-]{5}BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY[-]{5}' --
if ($LASTEXITCODE -ne 1 -or $keys) { throw 'Git index private-key check failed' }
# git grep reports no matches with exit 1. Do not leak that expected status to Actions.
$global:LASTEXITCODE = 0
. "$PSScriptRoot/Identity.ps1"
$null = Get-StudioIdentity
Write-Host 'Signing file checks passed'
