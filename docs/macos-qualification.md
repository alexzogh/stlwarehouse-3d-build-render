# STLWarehouse Studio on macOS

For the current branch, use the [0.5.0 M4 checks](studio-0.5.md#reproducing-checks). The following notes describe the historical 0.4 baseline. Development started from [`5bdcc22`](https://github.com/alexzogh/stlwarehouse_studio/commit/5bdcc22459ac27e3bc7433c97e3ee6f365f44550), after the public [Windows v0.3.0 release](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.3.0). The [Apple Silicon preview](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.4.0-macos.1) uses a Tauri version override for the Mac build. Shared package manifests remain at 0.3.0 until cross-platform integration. File formats and the Windows bundle configuration remain shared.

## Build and test on Apple Silicon

Use Xcode or its command-line tools, Node.js 24, the arm64 Rust toolchain with Clippy, Git, and CMake. Run from the repository root. Tauri, Manifold and meshoptimizer resolve through the checked-in lockfiles. The Manifold build fetches its pinned upstream source on a fresh checkout. Install an FFmpeg build with `libx264` for the physical Mac desktop test.

```sh
rustup target add aarch64-apple-darwin
rustup component add clippy
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --features custom-protocol
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets --features custom-protocol -- -D warnings -A clippy::chunks_exact_to_as_chunks -A clippy::unnecessary_sort_by
npm run test:engine
npm run test:desktop
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --ci -- --locked
```

Clippy suppresses two Rust 1.100 style lints in the existing shared engine and model sorting code. All other warnings are errors.

The last step produces a development `.app` and `.dmg` under `src-tauri/target/release/bundle`. The macOS build targets Apple Silicon and declares macOS 14 as the deployment floor. Hardware qualification on the floor OS is open. The [hosted qualification workflow](../.github/workflows/qualify-macos.yml) exercises the native code and packages on macOS 15 arm64. The desktop test additionally needs a logged-in Mac session with working WKWebView WebGL2.

To reproduce the ad hoc signed preview from the tagged source after installing dependencies, run the following command. The preview has no Developer ID signature or Apple notarization. Gatekeeper may block downloaded copies.

```sh
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --ci --config '{"version":"0.4.0-macos.1"}' -- --locked
```

Use the same desktop example to exercise the bundled video fallback on a machine without FFmpeg in the standard installation locations:

```sh
studio_node="$(command -v node)"
STUDIO_TEST_VIDEO_FALLBACK=1 PATH=/usr/bin:/bin:/usr/sbin:/sbin "$studio_node" tools/desktop-test.mjs
```

Use `CHROME_PATH` if the browser qualification should use a specific Chromium executable. Start `npm run preview -- --port 4174 --strictPort` and, in a second shell, run `TEST_BATCH=1 TEST_TRACE=1 TEST_VIDEO=1 node tools/run-browser-tests.mjs`. The browser suites use simulated native file I/O. The desktop fixture uses real Rust IPC, temporary files and folder indexing, plus an isolated WKWebView profile. It substitutes predictable paths for dialog selections.

## Verified on the M4

- Native Rust tests exercised Manifold Boolean and split operations, meshoptimizer simplification and atomic writes. The engine reopened a colored and reflected 3MF five times in each of six units, with millimeter dimensions checked on every reopen. Component transforms and external package paths also passed.
- The Chromium suite passed all 14 cases with the extended render, video and batch options. The extended batch used 32 inputs, a simulated read failure and a retry/resume sequence. It verified output count, selection isolation, and 20 saved shots plus 20 thumbnails.
- The native WKWebView runs reported Apple GPU. It reopened a 100 × 40 × 30 mm scene, restored an incremental project transform, verified a stored batch output digest and ran the native encoder. It used a disposable three-model folder with real disk writes for batch screenshots, thumbnails and checksum-based resume. Twelve transforms of a 1,046,528-triangle mesh reused one stored geometry snapshot through undo and redo.
- The desktop suite produced H.264 turntables at 1920 × 1080 with both the native and bundled encoders. The bundled test hid native FFmpeg through a system-only PATH.
- The three storage tests also passed with their temporary files on a separately mounted, writable APFS disk image. Physical external media and NAS remain open.
- In the bundled app, Finder opened a 20 × 30 × 40 mm project on cold launch. With the app open, cancelling the replacement kept that scene. Accepting the next Finder request loaded the expected 70 × 30 × 40 mm project. Command+O and Command+S opened native panels. Command+Z and Command+Shift+Z undid and redid a disposable editor change. The archived app also launched and rendered the project in native fullscreen on the MacBook Pro display.

## Compatibility assessment

| Area | macOS behavior |
| --- | --- |
| Native geometry | Shared Rust engine and pinned C++ dependencies compile for arm64. The Mac uses libc++ through the existing Manifold build. |
| Rendering and video | WKWebView hosts the existing Three.js renderer. FFmpeg lookup checks the executable directory, the Homebrew and MacPorts prefixes, `/usr/local/bin` and absolute PATH entries. Studio checks that the encoder can start and uses its bundled WASM encoder when startup fails or FFmpeg is absent. The production native encoder uses `libx264`. |
| Slicers | Studio first checks conventional bundles in the system and user Applications folders for OrcaSlicer, Bambu Studio, PrusaSlicer and Cura. LaunchServices locates other installations by bundle identifier and delivers the generated 3MF. Studio reports failed handoffs. LaunchServices accepted the test package in OrcaSlicer, Bambu Studio and PrusaSlicer. PrusaSlicer 2.9.8 independently reported a manifold 20 × 30 × 40 mm model. Cura end-to-end testing is open because its disk image asks for license acceptance. Vendor paint and material mapping remain open. |
| Documents and file I/O | Finder associates `.swh` with Studio. Finder deliveries queue until the editor is ready. Opening over a populated scene asks for confirmation. File menu uses Command+O and Command+S. Tauri supplies native file dialogs and the fullscreen menu action. |
| Persistent data | Existing atomic saves stage on the destination volume. Studio retains its portable project format and recovery generations. External SSD, SMB/NAS permissions and disconnect recovery require dedicated fixtures. |
| Desktop usability | Physical trackpad gestures, Retina behavior across displays, sustained memory pressure and crash reporting require further qualification. |
| Distribution | Local ad hoc signing supports development. Developer ID signing, notarization and clean-machine Gatekeeper acceptance are release gates. |

### Hardware and measurements

December 13, 2026. MacBook Pro Mac16,1, Apple M4 with 10 CPU cores and 10 GPU cores, 24 GB unified memory, 129 GiB available on the internal volume at inventory. macOS 27.0.1 (26A434), Xcode 27.2 (27B52), Rust 1.100.1, Node 24.24.0, CMake 4.5.1 and FFmpeg 6.0 (ffmpeg-static b6.1.1 asset). Figures are individual runs on this host.

| Workload | Result |
| --- | --- |
| Release engine, 1,046,528 triangles | Binary STL import 23 ms, mesh analysis 116 ms, verified 3MF export 673 ms, 3MF import 356 ms. Per-operation engine process peak RSS was 124, 106, 242 and 213 MiB, respectively. The timings are inside the native engine. |
| Release engine, Boolean, segmentation and simplification | Union of two overlapping spheres with 32,256 total triangles took 51 ms and 24 MiB peak RSS. Segmentation of a 16,128-triangle sphere took 34 ms and 15 MiB. Simplifying 65,024 triangles to 50% took 17 ms and 16 MiB. |
| Synthetic library index | 220,180 supplied path records loaded in 41 ms. Three searches took 1.8 ms. This measures metadata ingestion and search, separate from directory scanning and thumbnail rendering. |
| Release WKWebView, 1,046,528 triangles | 169 ms elapsed for inspection, 60 ms for orientation and 688 ms for verified 3MF export. Two-sample, 1200 × 1200 path trace took 544 ms. The first optimized run recorded 592 MiB peak RSS for the timed process. WebKit's separate GPU and content services require separate sampling. |
| Chromium rendering | Apple M4 through ANGLE Metal. Nine renders across three materials and 512 × 512, 768 × 432 and 432 × 768. Minimum observed foreground margin was 81 px. |
| Chromium 2,208,960-triangle edit | Checkpoint 1,657 ms, restore 533 ms, diagnostic 1,569 ms. Chromium reported up to 658 MiB JS heap during these measurements. |
| WKWebView 1920 × 1080 turntable | Four rendered and encoded frames took 684 ms via native FFmpeg and 1,141 ms via the bundled encoder in separate debug runs. |
| Synthetic H.264 encoding, 120 frames at 1920 × 1080 | VideoToolbox 1.04 s and 83 MiB peak RSS. libx264 1.07 s and 564 MiB peak RSS. These are FFmpeg-only runs with different rate-control settings. Encoding quality and end-to-end application speed remain open. |

### P2 evaluation

| Candidate | Integration path and evaluation gate |
| --- | --- |
| Rust and wgpu on Metal | A standalone viewport prototype could share the geometry buffers. Compare color, selection, overlays, camera, GPU memory and export parity before changing the production renderer. [wgpu](https://wgpu.rs/) |
| Apple Silicon geometry optimizations | Profile native calls on reproducible mesh sizes before specializing buffer layout or SIMD. Compare watertightness, precision and dimensions against the existing cross-platform results. |
| Quick Look preview and Finder thumbnail | A signed app extension could extract the bounded project preview. Model formats without embedded previews need independent latency and memory limits. [Quick Look Thumbnailing](https://developer.apple.com/documentation/quicklookthumbnailing) |
| Spotlight | Evaluate indexing explicit project metadata with Core Spotlight. User-selected library roots, indexing cost and removal must be accounted for. [Core Spotlight](https://developer.apple.com/documentation/corespotlight) |
| USDZ | Prototype from Studio's existing scene and export path. Qualification needs checks for physical units, transforms, material appearance and Quick Look placement. |
| Shortcuts | Evaluate a native App Intents target that dispatches a small set of actions to the same document and export paths. [App Intents](https://developer.apple.com/documentation/appintents) |
| Cross-platform paths | Evaluate explicit mappings for library roots with stable relative paths. Test case-sensitive volumes, Unicode, unavailable network shares and referenced-source recovery. |
| Intel universal bundle | Tauri can combine both Rust targets. Qualification requires building both C++ dependency slices and running the complete acceptance workflow on Intel hardware. [Tauri macOS build targets](https://v2.tauri.app/distribute/app-store/) |

## Sign for distribution

Use a reviewed checkout and a Developer ID Application identity installed in the release user's Keychain. Store notarization credentials under a local `notarytool` Keychain profile. Run `tools/signing/MacRelease.sh` with `APPLE_SIGNING_IDENTITY` and `STUDIO_NOTARY_PROFILE` set to the identity and profile names. The script builds and signs the app, signs the disk image, submits it for notarization, staples the accepted ticket and checks Gatekeeper. Review the SHA-256 and test the packaged app on a clean Mac before publishing through the shared release process. [Apple notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)
