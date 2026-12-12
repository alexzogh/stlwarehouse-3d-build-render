# STLWarehouse Studio 0.2.0 Windows candidate

Qualification on Windows x64, December 11, 2026. The branch is
`feature/stlwarehouse-studio`. The installers are unsigned local builds.
This document records engineering checks and remaining release work.

## Physical dimensions and geometry

- Opened a 100 × 40 × 30 STL with a previous scene scale of 10, exported via
  the 3MF button, checked the saved vertex coordinates and reopened it. The
  new document used one millimeter per unit and both files measured 100 × 40 × 30 mm.
- The initial PrusaSlicer check exposed 12 disconnected triangles and 36
  open edges despite correct dimensions. Both writers now reuse corner
  indices within each mesh and preserve per-face paint. The native mirrored
  test box loaded as one manifold part with a volume of 120,000 mm³. A
  temporary default PrusaSlicer profile produced 100 layers ending at
  Z 30.05 mm. This rounded layer height is distinct from the geometric size.
  No G-code was sent to a printer.
- Verified nested inch-based component and build transforms, a 37-unit
  child offset, vertex colors, legacy project scale and scaled STL export.
  Cross-file 3MF components remain unsupported. A solid test box cannot
  establish compatibility for every slicer-specific project or material system.

## Native implementation

The desktop shell sends typed arrays, transforms and a short descriptor to
Rust. CPU work runs on blocking workers. Rust reads ordinary binary STL,
computes normals, packs and expands project archives, extracts 3MF parts,
writes 3MF and STL, analyzes mesh connectivity and physical properties, and
clusters and scores face directions for orientation planning. Triangle areas
use transformed coordinates even with unequal scale factors. The web path
retains JavaScript implementations. ASCII and Magics color STL use STLLoader.

Three.js owns the interactive scene. JavaScript still handles XML parsing,
project graph construction, final orientation ranking, CSG, modifiers,
rendering and UI. Binary transport still copies buffers and large 3MF XML
documents can require substantial memory. File output uses a staged write
beside the destination. The failure and concurrency tests include 100
competing writes and two recovery generations.

## Reproduce

Use Windows with Node 24, npm, the Rust MSVC toolchain, WebView2 and Tauri
build prerequisites. Run from the repository root in PowerShell.

```powershell
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
$env:BENCH = "1"
$env:TEST_SLICE = "1"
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
after building. In another shell set `TEST_TRACE` and `TEST_VIDEO` to
`1`, then run `node studio-browser-test.mjs`. Set `CHROME_PATH` if the
standard Chrome and Edge locations are unavailable. File dialogs, recovery
and batch I/O in this browser suite use a simulated desktop bridge. Keep
the preview files stable during a run.

## Measurements

One local run with an indexed sphere of 1,046,528 triangles. The JavaScript
times cover synchronous Node computation. The Rust harness includes packet
packing, process startup, file I/O and output readback. Rust ZIP compression
uses level 2 and the browser writer uses level 6. These timings characterize
the implementations as shipped, including that difference.

| Operation | JavaScript | Rust computation | Rust harness |
| --- | ---: | ---: | ---: |
| Printability inspection | 1,484 ms | 88 ms | 112 ms |
| 3MF export | 2,263 ms | 285 ms | 384 ms |
| Orientation face statistics | — | 55 ms | 85 ms |

The separate release-mode WebView2 run measured 376 ms from clicking
Inspect to a ready report, 233 ms to an orientation suggestion, and 713 ms
to a completed 3MF save. The export included the sphere and the reopened
12-triangle box. These measurements include the IPC round trip and up to
50 ms of polling delay. The Rust command handlers took 133, 61 and 355 ms
respectively. The test host printed a WebView2 window-class warning
(1412) at shutdown after completing the checks and exited successfully.

The local run passed 13 Node suites, five Rust tests including installed
slicer lookup, the Studio browser test with MP4 and traced PNG, and 12
additional browser suites. The recovery test injected a corrupt latest
snapshot and verified the previous project's child offset. The engine
tests also reject truncated buffers, invalid archives, non-finite STL
coordinates and negative export scale. npm audit reported zero findings.
Vite warned about the roughly 1.5 MB main JavaScript chunk.

## Release gates

- Exercise installation, upgrade from the previous product, file associations,
  uninstall, cancellation and access-denied paths on clean machines. Sign
  production artifacts and verify signatures before distribution.
- Validate direct launch and round trips in all four slicer GUIs using
  representative painted, nested, multi-part and large customer models.
  Only PrusaSlicer parsing and slicing and all four executable paths have
  been verified here.
- Profile peak memory and interactive latency on minimum-spec hardware.
  Run extended batch, recovery after forced termination and undo stress
  scenarios. Verify GPU-specific rendering and physical print tolerances.
- The Windows workflow covers unit, engine, WebView2 and packaging checks
  on pull requests to main or manual dispatch. Local execution is separate
  from hosted CI.
