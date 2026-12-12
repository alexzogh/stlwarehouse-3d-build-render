# Windows release signing

The project uses a self-signed Authenticode certificate for Windows builds. The public certificate lets you check whether the project key signed a file. Windows can still show an unknown publisher or SmartScreen warning. **Do not add the certificate to Trusted Roots or Trusted Publishers just to verify a download.** No signing command or verification job changes Windows trust.

## Verify a download

On Windows x64 with PowerShell 7.4 or newer, use a trusted checkout of the project and put the portable EXE, setup EXE, and MSI from one [release](https://github.com/alexzogh/stlwarehouse_studio/releases) in a separate folder. Include `SHA256SUMS` if provided. The verifier reads these files without launching them or installing anything. Allow network access for timestamp authority chain checks.

```powershell
pwsh -NoProfile -File tools/signing/Verify.ps1 -Directory "D:\Downloads\Studio" -Version 0.2.1
```

For newer packages add `-RequireManifest`. For historical releases signed with a retired key, add `-AllowRetired`. A revoked or unlisted key always fails. Verify the public certificate SHA-256 fingerprint through an independent trusted channel when possible. An attacker with control of this repository could replace both the verifier and its expected identity.

- [Public DER certificate](certificates/studio-test-2026.cer) for STLWarehouse Studio Local Test Signing, valid until December 12, 2028.
- SHA-256 fingerprint `E6BC8C2455E73E6780E1AE66C615CBF07270AD3F714024F88D77090D25B8754F`.
- [Identity registry](certificates/signing-identities.json) with the certificate pin, expiration, and Windows store thumbprint.

The verifier checks the embedded CMS signature, recomputes each PE or MSI digest with Windows' Subject Interface Package, checks the signer's SHA-256 fingerprint, and verifies the RFC 3161 timestamp against the signature, signing certificate dates, and timestamp authority chain. File checksums help detect transfer errors. They do not establish who published a build. The verifier covers the three distribution files. It cannot attest that an installer reproduces a particular source revision.

## Prepare a release on the signing PC

Keep the non-exportable private key in the release user's Personal certificate store (`Cert:\CurrentUser\My`). Sign only reviewed commits on a trusted Windows workstation. Build scripts and dependencies run with that user's access. Never run an unreviewed branch, workflow, or pull request on the signing machine.

1. Install the [build prerequisites](README.md#build-from-source), PowerShell 7.4+, and the Windows SDK x64 SignTool. Run `npm ci` from a clean, reviewed checkout.
2. Keep the local configuration at `%LOCALAPPDATA%\STLWarehouseStudio-Signing\local-signing.json`. For a new workstation, copy the [template](src-tauri/tauri.signing.example.json) there and replace its placeholder with the signing certificate's Windows thumbprint. The public certificate alone cannot sign files or recover a lost key.
3. Use the release commands below. The signing PC needs network access to DigiCert for timestamp requests. The script never uploads releases, tags commits, or sends private key material to GitHub.

| Command | Purpose |
| --- | --- |
| `npm run build:dev` | Start the Tauri development app. |
| `npm run build:release` | Create unsigned Windows packages for local or contributor testing. |
| `npm run release:validate` | Run Node tests, frontend build, Rust tests, strict Clippy, release engine and WebView2 tests. |
| `npm run build:signed` | Compile, sign, package, and verify a clean local revision without the full test pass. |
| **`npm run release:prepare`** | Run the validation suite followed by the signed build. Use this for release candidates. |
| `npm run verify:signatures` | Recheck the last successful signed output against the active identity and checksums. |

The release script checks tracked files, the working tree, versions, expiration, and the local identity. Tauri signs the application during installer packaging. SignTool signs the separate portable copy. A failed check stops preparation. Successful output goes into `src-tauri/target/signed/<version>-<commit>-<time>/`. The `latest.txt` pointer changes only after verification. Scratch files stay in `src-tauri/target/signing-work/`. Keep the verified archive outside the build tree before cleaning Cargo outputs.

## Publish and check

Review the local `build.json` revision and qualification flag. Test on a clean Windows machine, review the [release gates](QUALIFICATION.md), and attach the three verified files and `SHA256SUMS` to a draft for the matching version. Run the verifier on the staged downloads before publishing. The 0.2.1 release predates this manifest.

[Verify Windows signing](.github/workflows/verify-release.yml) uses a read-only hosted runner with the verifier from main. It checks published assets after publication, on relevant pushes to main, and by manual tag dispatch. This is a detection step after publication. It does not block GitHub's Publish button or sign anything on GitHub. The normal Windows qualification workflow remains unsigned.

## Rotation and recovery

Local signing and monthly CI check the expiration date. Warnings start at 180 days, escalate at 90 and 30 days, and signing stops at expiry. Review the Actions job summary and annotations. To rotate the key:

1. Create a new code-signing-only certificate on the trusted signing PC with a non-exportable private key. Use [Microsoft's certificate guidance](https://learn.microsoft.com/en-us/powershell/module/pki/new-selfsignedcertificate) for self-signed testing.
2. Export only the public DER certificate with [Export-Certificate](https://learn.microsoft.com/en-us/powershell/module/pki/export-certificate). Compare its SHA-256 file hash with the certificate fingerprint. Never commit a PFX, private key, signing credentials, or the local settings file.
3. Add its filename, SHA-256, thumbprint, and UTC expiry to the registry. Keep exactly one active entry. Mark the previous one retired for normal rotation or revoked for suspected compromise. A compromised key also requires a public advisory identifying affected builds.
4. Update the local thumbprint, documentation, and independently published fingerprint. Review the pin change separately, prepare a new candidate, and verify the new files and any retained historical releases.
