# STLWarehouse Studio 0.2.1 | Windows qualification

December 12, 2026. Windows x64 qualification, performed on [application revision 4437eeb](https://github.com/alexzogh/stlwarehouse_studio/commit/4437eebb178387441a5f660f1a0fdda1d803429f). The 0.2.1 release is published on `main` as [v0.2.1](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.2.1). The installers are Authenticode-signed with a local self-signed test certificate.

## Native processing coverage

The desktop uses typed buffers and a short descriptor over Tauri IPC. CPU work runs on blocking workers. Rust calls native Manifold and meshoptimizer libraries for solid and simplification operations. Browser builds keep their own implementations.

| Priority | Desktop processing | Remaining boundary |
| --- | --- | --- |
| P0 | Union, difference and intersection, multi-axis cuts, pins, screw and magnet seats | Closed solids only. Manual specialty tools still have their own paths. |
| P0 | Welding, duplicate and degenerate cleanup, simplification and cache optimization | Browser workers still handle hole filling and voxel rebuild. Paint and UV seams need review after topology changes. |
| P0 | 3MF XML, archive-local component resolution, nested transforms, units, reflected winding and color groups | XML events are streamed from decompressed data. Expanded parts still require memory. Arbitrary slicer-specific metadata has no round-trip guarantee. |
| P0 | Project graph checks, binary geometry validation, metadata serialization and reusable compressed entries | The live Three.js graph and initial buffer collection remain in JavaScript. Each save still transfers the buffers and writes a complete standalone project. |
| P1 | Dense distance-based hollowing, small-solid erosion, drains and placement checks | Results depend on sampling and solid quality. Check the cross section and print a test piece. |
| P1 | Wall thickness and surface comparison using a spatial index | One sample per triangle center. Comparison is directional. Open meshes give unreliable volume estimates. |
| P1 | Overhang sampling, support pillars and midpoint subdivision | Pillars need visual inspection. Subdivision creates fresh surfaces. |
| P1 | Weld and shell jobs within mixed modifier recipes | The editor sequences the jobs. Resize, smoothing, texture steps, filled repair and remeshing still run in a worker. Cancelling can discard a pending native result while its calculation finishes. |
| P2 | Library file hashing and geometry fingerprints | Fingerprints handle translation, face order and winding. Rotation or changed triangulation can prevent a match. Cards and thumbnails remain local to the browser profile. |
| P2 | Streaming video to an installed FFmpeg via standard input | WebGL renders each frame. A local executable with libx264 is optional. The browser encoder is the fallback when FFmpeg is absent. No native FFmpeg executable is bundled. |

Other native paths include ordinary binary STL reading, STL and 3MF export, project extraction, mesh inspection, orientation scoring, ZIP creation and staged file writes. ASCII and Magics color STL use STLLoader. The editor, GPU viewport, final orientation ranking and interaction state stay in JavaScript. This is a hybrid engine.

## Dimensions and slicers

The browser test opened a 100 x 40 x 30 mm STL after a scene scale of 10, saved 3MF and reopened it at the same size. Both writers share corners within each mesh. Tests cover transformed inch assemblies, paint, scaled STL, a 37-unit child offset, legacy scale and cyclic component rejection. The Windows test independently uses the desktop export button and native parser.

| Application | Observed result with the test box |
| --- | --- |
| PrusaSlicer | GUI displayed 100.00 x 40.00 x 30.00 mm. CLI reported one manifold part, 12 faces and 120,000 cubic millimeters. A temporary default profile generated 100 layers ending at Z 30.05 mm. Layer height rounding did not alter the mesh. |
| OrcaSlicer | Opened in the GUI. The desktop parser read a CLI re-export with component files at 100 x 40 x 30 mm. |
| Bambu Studio | GUI imported the part with a geometry and color compatibility notice. Native reimport of the CLI re-export measured approximately 99.999996 x 40 x 30 mm. |
| Cura 5.2.1 | The first GUI session crashed in python310.dll during inspection. Cause unresolved. The repeat import displayed 100.0 x 40.0 x 30.0 mm. Check placement because the fixture touched the bed edge. CuraEngine separately sliced an STL with explicit defaults. |

The four installed executables were located. GUI imports used a generated fixture. Direct launch through each Studio button, material mapping across slicer projects and a physical print remain unverified. No job was sent to a printer.

## Reliability and performance

- Local unit checks passed all 13 Node suites and six Rust tests including installed slicer discovery. Clippy passed with warnings promoted to errors across all targets. The npm audit returned zero findings for this lockfile.
- The WebView2 test used the built assets, real native handlers, temporary dialog paths and an isolated profile. It exercised 3MF, project restore, binary batch writes, video, repair, subdivision, simplification, Boolean union, drained hollowing and undo. A 50% resize, weld, hollow and 150% resize produced the expected 75 mm width. Closing the host window on its event loop eliminated the previous shutdown error 1412.
- The Studio browser test covered 800 x 600 workspaces, traced PNG, video, cancelled save, library duplicates and a corrupt latest recovery file. An extended run with 32 inputs, one simulated failure, retry and resume preserved the original scene and selection. Twelve additional browser suites passed. These browser tests simulate desktop file I/O.
- In Chromium on both RTX 5090 Direct3D 11 and SwiftShader, 100 moves on a 261,120-triangle sphere retained 25 undo entries sharing one geometry snapshot. All 25 undos and redos restored the expected positions. Total process memory includes other allocations.
- Storage tests included 100 competing writes. A separate local harness terminated a child during a staged write ten times. Both previous generations survived. An exclusive lock rejected a save and a later checkpoint succeeded. An interrupted process can leave temporary files.
- Vite split Three.js, renderer and geometry code with the standard warning threshold. The largest chunk measured 478.65 kB and the app entry measured 396.58 kB in Vite preview builds and 397.82 kB in the Tauri build. This checks chunk size only. The editor still needs multiple chunks at startup.

### One release measurement on this workstation

The model was an indexed sphere with 1,046,528 triangles. The WebView2 export also included the original box. WebView2 wall time includes messages, UI work and polling at 50 ms intervals. A separate instrumented CLI run measured peak working set per native process on the sphere alone. The memory column excludes the editor, WebView, GPU allocations and caller-side copies.

| Operation | Rust handler in WebView2 | WebView2 elapsed | Separate CLI peak working set |
| --- | ---: | ---: | ---: |
| Inspection | 124 ms | 381 ms | 105.7 MiB |
| Orientation | 60 ms | 233 ms | 86.6 MiB |
| 3MF export | 349 ms | 725 ms | 90.6 MiB |
| 3MF reimport | — | — | 257.7 MiB |

In the separate release engine benchmark, Node inspection took 1,553 ms and the native CLI took 148 ms including packet preparation, disk and process startup. The same comparison for 3MF writing was 2,244 ms and 392 ms. The JavaScript ZIP writer uses compression level 6 and Rust uses level 2, which affects the timing and size.

The release project handler took 185 ms for the first save, 52 ms after moving the sphere and 45 ms to unpack. The input packet was 29.4 MB and the project file was 10.68 MB. The reopened project restored the edited position. The 128 MiB cache retains eligible compressed entries from the last save. These are individual observations on synthetic data. They exclude front-end project collection and file dialogs.

The native solid regression suite used a painted, reflected box with a two-unit translation in micron, millimeter, centimeter, inch, foot and meter source documents. Each passed five native save and reopen cycles within 0.0002 mm of the expected dimensions and center. The input XML was generated from exact physical dimensions to avoid rounding the coordinates before unit conversion.

## Windows installers

The [Windows qualification workflow](https://github.com/alexzogh/stlwarehouse_studio/actions/runs/48939419064) passed on a disposable Windows runner at revision 4437eeb. It verifies the published 0.1.1 MSI against its SHA-256 digest, installs it, upgrades to 0.2.1, checks for one product and the .swh registration, uninstalls the MSI, installs NSIS and removes it. The MSI retains the published upgrade identifier. The local-only 0.2.0 MSI used a different identifier. If installed, it may remain alongside 0.2.1. Registry checks do not prove that double-clicking a project opens it successfully.

The local MSI and NSIS files are independent builds. Their SHA-256 manifest is in the local release bundle directory. Rebuilds and signing can change these digests. The 0.2.1 installers are published as [v0.2.1](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.2.1) release assets.

## Remaining release gates

1. Exercise interactive setup cancellation, non-admin or denied installation, launching associated projects and the upgrade path from an older NSIS installation on clean Windows clients.
2. Reproduce or isolate the Cura crash. Validate the direct handoff buttons with several painted, nested and large customer assets. Confirm bed placement and map materials in each target slicer.
3. Validate joint clearances, wall thickness and drainage with physical test prints. Run minimum-spec hardware tests for total memory, responsiveness, prolonged rendering and full application recovery after interruption.

Code signing is complete: the executable and both installers are Authenticode-signed and timestamped with a local self-signed test certificate, and the signatures verify. See [signing and release verification](SIGNING.md). Even publicly trusted signatures can trigger SmartScreen warnings on new builds. The [CHANGELOG](CHANGELOG.md) documents 0.1.0 through 0.2.1.

See [the next 20 improvements](ROADMAP.md) for proposed product work.

## Reproduce

Use Windows with Node 24, npm, the Rust MSVC toolchain, WebView2 and Tauri
build prerequisites. Install Git and CMake for the Manifold dependency. A fresh native build needs network access to fetch pinned sources. Run from the repository root in PowerShell.

```powershell
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets --features custom-protocol -- -D warnings
$env:BENCH = "1"
$env:TEST_SLICE = "1"
$env:TEST_SDF = "1"
npm run test:engine
npm run test:desktop
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol --example webview-check
node tools/desktop-test.mjs --release
npm run tauri -- build
```

The engine test uses the default PrusaSlicer location or `PRUSA_CLI` and
skips external checks when unavailable. The separate installed-slicer test
requires PrusaSlicer, OrcaSlicer, Bambu Studio and Cura. Include it with
`cargo test --locked --manifest-path src-tauri/Cargo.toml -- --include-ignored`.
The desktop example embeds the built frontend and executes the real engine
and file handlers inside WebView2. It substitutes temporary paths for the
interactive file dialogs and uses an isolated WebView2 profile.

For the browser test, run `npm run preview -- --port 4174 --strictPort`
after building. In another shell set `TEST_TRACE`, `TEST_VIDEO` and `TEST_BATCH` to
`1`, then run `node tools/studio-browser-test.mjs`. Set `CHROME_PATH` if the
standard Chrome and Edge locations are unavailable. File dialogs, recovery
and batch I/O in this browser suite use a simulated desktop bridge. Keep
the preview files stable during a run.
