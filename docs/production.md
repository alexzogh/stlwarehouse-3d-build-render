# Studio development and release checklist

See the [0.5.0 candidate guide](studio-0.5.md) for new workflows, validation commands and remaining limits. The following checklist records the 0.4 baseline.

Use the same commit on both machines. Run `npm ci` and `npm test`. The version check compares npm, the package lock, Tauri and both Cargo manifests. Use `npm run version:set -- 0.4.0` to update them together. This command does not tag or publish.

## What changes on this branch

| Area | Current behavior | Still to qualify or implement |
| --- | --- | --- |
| Project exchange | The platform workflow builds a synthetic project on each native engine. The opposite operating system opens and resaves it with the shared JS reader and writer. It checks Unicode, a reflection, placement, physical scale and vertex paint. | Open the resulting projects interactively on both desktops, including external references. |
| 3MF | Standard export lists up to ten sources and counts any others. A single source can pass through Title, Designer, Description, Copyright and LicenseTerms on request. The bounded XML scan can miss fields in large or nonstandard documents. | Standard geometry export still flattens components and omits proprietary paint, mappings and settings. Check edited models in the original slicer. |
| Source copy | On desktop, select a freshly imported 3MF and use **Save source copy with field change** to replace one title, description or designer. Use a new name. The Rust writer edits the conventional 3D/3dmodel.model header and copies other ZIP entries. Headers over 1 MiB, model XML over 256 MiB and recognized signed packages are unsupported. | This action uses the imported package, excluding scene edits. Reopen the new file to make another change. Use **Save original 3MF without edits** for a byte-identical copy. |
| Recovery | Native saves stage on the destination volume. Autosave rotation checks the previous ZIP and project manifest. Checkpoint export verifies stored hashes. Removing a checkpoint frees blocks with no other references in the same transaction. | Keep independent backups. Checkpoints are local, and the archive check does not validate every project relationship. Test recovery after storage loss. |
| Batch | Desktop jobs record each completion in queue-v1.sqlite, retaining eight jobs. Existing local history remains readable. Resume verifies input and output hashes. The native interruption test exits between one committed and one uncommitted result. | Resume needs the original folder, actions and settings. The RAM reserve checks free system memory plus input size before loading. Decoding, GPU allocations and video can still exceed available memory. Test sustained mixed jobs and forced desktop shutdown. |
| Catalog | library-v1.sqlite holds local recursive folder snapshots and sizes. A staging table keeps interrupted scans from replacing the snapshot. Read errors leave possibly stale paths intact. Refresh after changes. File contents and thumbnail cards are separate. | Test disconnected physical drives, NAS, overlapping roots and large real collections. Background filesystem events, root mapping between systems, thumbnail migration and archive indexing remain open. |

## Reproduction

- `npm run test:desktop` uses a disposable profile and model directory. `npm run test:engine` builds the release driver for geometry and archive checks.
- `node tools/vendor-corpus.mjs <folder>` checks original bytes, source annotation, supporting files and reconstructed mesh positions. Keep private fixtures and reports out of Git. `--debug` uses the debug example. Inputs above 128 MiB are skipped.
- `npm run bench:catalog` generates one million synthetic records in a temporary directory, times the SQLite metadata load and two page requests, then removes the fixture. It excludes filesystem discovery, rendering and UI latency.
- Run `npm run build`, serve with `npm run preview -- --port 4174 --strictPort` and run `node tools/run-browser-tests.mjs` with TEST_BATCH, TEST_VIDEO and TEST_TRACE set to 1.
- Windows CI exercises MSI upgrade and NSIS installation on a disposable host. Keep installer removal tests off working machines. See [Mac qualification](macos-qualification.md) for physical hardware checks.

## Paired releases

1. Use clean checkouts at the same reviewed revision. Check both qualification jobs and both project transfers. Complete the remaining installation, sign-off and physical checks before labeling a release stable.
2. Use `npm run release:prepare` on the Windows signing PC. Preserve the signed directory with its build.json and SHA256SUMS.
3. On the Mac use `tools/signing/MacRelease.sh` with the Developer ID and Keychain settings in the Mac guide. Keep the resulting signed DMG, build.json and SHA256SUMS together. Transfer the folder through a trusted channel.
4. On Windows run `./tools/signing/StageRelease.ps1 -Windows <signed-folder> -Mac <mac-folder>`. The script compares source revisions, checksums, the Windows signature and local receipts. Receipts are local records, not cryptographic proof of Apple notarization. Check the Mac signature and Gatekeeper on macOS. Staging creates a new directory and does not publish.
5. For a paired stable tag, include the three Windows artifacts, the ARM64 DMG and the combined SHA256SUMS. Release verification checks the published DMG on macOS and verifies the Windows artifacts independently.

The macOS preview and the stable Windows downloads remain separate until a paired release is qualified.
