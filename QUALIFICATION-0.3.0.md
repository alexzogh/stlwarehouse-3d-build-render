# STLWarehouse Studio 0.3.0 | Windows release

December 13, 2026 · [Application revision e28f276](https://github.com/alexzogh/stlwarehouse_studio/commit/e28f276a76ed23285c01d7c20e18bf2f77e76692) · [Hosted Windows qualification](https://github.com/alexzogh/stlwarehouse_studio/actions/runs/49153513265)

[Download the Windows release](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.3.0). Physical fit, measured job cost and long-duration field performance are open. No project data, source models, signing secrets or local job records are included in the repository.

## Automated qualification

All 15 local unit suites, 14 browser suites and nine Rust tests passed, including the installed slicer check. Clippy passed with warnings treated as errors. On a disposable GitHub-hosted Windows machine, the build passed a legacy 0.1.1 MSI upgrade, project association check, MSI removal, NSIS installation and NSIS removal. This exercised the runner's own build of the application revision. The separately signed local binaries were verified without installing them over the workstation's application.

## Export integrity

- Fixed the JavaScript binary STL writer's missing identity transform on the Z axis. PrusaSlicer and OrcaSlicer imported the generated 20 × 30 × 40 mm box and exported 3MFs that reopened at the same dimensions.
- Checked 67 packages through the release engine. They include those two generated boxes, 40 Bambu Studio projects, two Snapmaker Orca projects, six Cura files, six additional PrusaSlicer files and eleven other cases. All retained the number of imported mesh instances and ordered float32 triangle positions on geometry re-export.
- A 29-file private regression set includes three with proprietary paint and additional color examples. The Save original 3MF without edits action preserved each package byte for byte. This only verifies an original copy. Edited standard exports still flatten components and can lose vendor settings or paint. Recheck assignments in the target slicer.
- Native round trips passed five times per supported length unit. The release WebView2 test recovered the original 100 × 40 × 30 mm dimensions.

## Scale and performance

| Workload | Observed on this Windows workstation |
| --- | --- |
| Release WebView2, million-triangle scene | 365 ms inspection, 275 ms orientation, 985 ms verified 3MF export. A separate run sampled up to 1,279 MiB of private memory across the test processes and 578 MiB of dedicated GPU usage. |
| Browser, 2,208,960 triangles | 1,596 ms to save a checkpoint, 478 ms to restore and 1,479 ms to locate open edges. Both test spheres reported zero open faces. |
| Browser stress | Repeated the large mesh checks and rendered 60 generated 262,144-triangle models to 240 outputs. Sampled private memory reached 1,539 MiB across browser processes and dedicated GPU usage reached 502 MiB. File I/O was simulated. |
| Library | A read-only network inventory reached 220,180 real model records in 188.5 s with four read errors. The optimized Rust index loaded those metadata records in 101 ms and completed three searches in 16 ms. This does not include thumbnail generation or full geometry reads. |
| Rendering | Visually reviewed plaster, clay and gold at 512 × 512, 768 × 432 and 432 × 768 on an RTX 5090. All nine views retained at least 81 pixels of background margin in the tested scene. |

Memory samples can miss transient peaks. The maximum region size is an input guard, not a performance guarantee. Keep an external project backup. These measurements do not cover minimum-spec machines.

## Print checks and estimates

Replaced duplicate ring seam endpoints after an independent slicer found open edges. PrusaSlicer reported all 25 objects in the four test plates as manifold. It also sliced each plate offline. The plates exercise pin/socket clearance, segmentation, an open drain path and generated supports. No print job was sent to a device.

Across these four dry runs, Studio filament lengths agreed with slicer summaries to within 0.1 mm. Studio feed-only durations averaged 9.6% below PrusaSlicer estimates. Neither set represents actual machine time. Keep this comparison separate from cost records.

For physical acceptance, independently slice the four models with the intended machine profile. Record the first acceptable fit, check assembled dimensions, confirm both drainage paths and inspect supports and removal marks. Capture actual time, grams and cost under a consistent accounting convention. Use Check quote accuracy for each printer once measured jobs exist. No measured cost sample was available for this qualification.

## Reproduce

Run `npm test` and the browser checks described in [IMPLEMENTATION.md](IMPLEMENTATION.md). With a production preview on port 4174, run `node tools/performance.mjs` for the GPU framing grid and mesh stress checks. The default output directory is `.qualification-local`. Create it first. Use a GPU-enabled Windows session with Chrome or Edge.

Build the native test driver with `npm run test:engine`. Use `node tools/vendor-corpus.mjs <folder>` on local inputs of up to 128 MiB each. Set `PRUSA_CONSOLE` to a PrusaSlicer console executable and run `node tools/qualification-kit.mjs` for the four 3MFs, independent manifold checks and blank measurement template. The local library benchmark uses `STUDIO_LIBRARY_FIXTURE` with newline-delimited JSON rows of path, byte count and modification time and requires over 200,000 STL records.

For releases, use `npm run release:prepare` and the [pinned certificate verification process](SIGNING.md). The portable EXE and both installers passed local signature, timestamp and checksum verification. Windows reported an untrusted root, as expected for the local self-signed identity. No roots were installed.
