#requires -Version 7.4
function Get-StudioIdentity {
    param([string]$Fingerprint)
    $dir = Join-Path $PSScriptRoot '../../certificates'
    $registry = Get-Content "$dir/signing-identities.json" -Raw | ConvertFrom-Json
    $matchesFound = @($registry.identities | Where-Object {
        if ($Fingerprint) { $_.sha256 -eq $Fingerprint -and $_.status -in 'active','retired' }
        else { $_.status -eq 'active' }
    })
    if ($matchesFound.Count -ne 1) { throw 'Expected one matching signing identity. Check certificates/signing-identities.json.' }
    $record = $matchesFound[0]
    if ($record.file -notmatch '^[a-z0-9_-]+\.cer$') { throw 'Invalid public certificate filename' }
    $path = Join-Path $dir $record.file
    $bytes = [IO.File]::ReadAllBytes($path)
    $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes)
    if ($cert.HasPrivateKey -or $cert.RawData.Length -ne $bytes.Length -or
        $cert.GetCertHashString('SHA256') -ne $record.sha256 -or $cert.Thumbprint -ne $record.thumbprint -or
        $cert.NotAfter.ToUniversalTime() -ne ([datetimeoffset]$record.expiresUtc).UtcDateTime -or
        '1.3.6.1.5.5.7.3.3' -notin $cert.Extensions['2.5.29.37'].EnhancedKeyUsages.Value) {
        throw 'Check public certificate bytes, usage, expiration and identity registry'
    }
    return $cert
}

function Test-StudioExpiration {
    param($Certificate, [datetime]$Now = (Get-Date))
    $days = [Math]::Ceiling(($Certificate.NotAfter - $Now).TotalDays)
    if ($Now -lt $Certificate.NotBefore -or $Now -ge $Certificate.NotAfter) { throw 'Signing certificate outside validity period' }
    $message = "Studio signing certificate expires in $days days on $($Certificate.NotAfter.ToString('yyyy-MM-dd'))"
    if ($days -le 30) { Write-Warning "URGENT - $message. Rotate now." }
    elseif ($days -le 90) { Write-Warning "$message. Prepare replacement." }
    elseif ($days -le 180) { Write-Warning "$message. Plan renewal." }
    else { Write-Host $message }
}
