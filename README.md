# STLWarehouse Studio

**From downloaded model to finished print.**

[Windows x64 · Public release 0.3.0](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.3.0) · [Apple Silicon · 0.4.0 preview 1](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.4.0-macos.1) · [Build from source](#build-from-source) · [User guide](HELP.md) · [Windows test results](QUALIFICATION-0.3.0.md) · [AGPL-3.0](LICENSE)

STLWarehouse Studio is a free, open-source desktop application for people who print, customize, and share 3D models. Find a model in your collection, repair it, divide it into printable parts, and make matching product images without rebuilding the scene in another application. Open the finished parts in your slicer to set up the plate and generate printer instructions.

> **Version note.** This page describes **STLWarehouse Studio 0.3.0**, the current public Windows release. Earlier 0.1.x releases were published as STLWarehouse 3D Build & Render and predate the five-workspace interface described below.

[Get started](#get-started) · [Explore the tools](#five-workspaces-one-scene) · [Choose a file format](#which-file-should-i-save) · [Performance](#performance-on-a-million-triangle-model) · [Development](#how-the-desktop-app-works) · [Roadmap](#whats-next)

Read the [0.3.0 qualification results and open print checks](QUALIFICATION-0.3.0.md) before using Studio for production.

## One model, two kinds of finish

| Start with the mesh | Change what prints | Change how it looks on screen |
| --- | --- | --- |
| [![Faceted sample mesh in Build](docs/screenshots/hero-build.png)](docs/screenshots/hero-build.png) | [![Raised honeycomb pattern on the sample mesh](docs/screenshots/texture-displacement.png)](docs/screenshots/texture-displacement.png) | [![Gold material under studio lighting](docs/screenshots/render-studio.png)](docs/screenshots/render-studio.png) |
| **Build** lets you measure, repair, and reshape the part. | **Surface** adds relief that stays in the exported STL. | **Studio** changes the material and lighting while keeping the geometry intact. |

Open any screenshot for a full-size view. [Download the same sample STL](https://github.com/alexzogh/stlwarehouse_studio/raw/refs/heads/main/public/models/suzanne.stl) to try it yourself.

## What's new in 0.3.0

- **Check exports before saving.** Studio verifies STL and 3MF geometry, fixes a flattened Z axis in the STL writer and places numbered plates in slicer coordinates.
- **Keep your editing history.** Save local checkpoints, compare revisions, replace source models and reuse named face regions for diagnostics, paint and relief.
- **Prepare a print.** Pack parts across plates with contour and rotation options. Check hinge clearances, locate trapped cavities, generate fit coupons and inspect text G-code.
- **Search and render at scale.** Browse large model folders, save multi-view shot lists and resume batches with input and output checksums.
- **Upgrade on Windows.** The [Windows qualification run](https://github.com/alexzogh/stlwarehouse_studio/actions/runs/49153513265) tested an MSI upgrade from 0.1.1, project registration, MSI removal and NSIS installation and removal.

## Get started

**On Apple Silicon**, the [macOS preview](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.4.0-macos.1) targets macOS 14 or later. The app is ad hoc signed and has no Apple notarization. Gatekeeper may block it. Use copies of your projects and review the [Mac test results and open checks](docs/macos-qualification.md) before trying it.

**On Windows**, choose the [Windows download](https://github.com/alexzogh/stlwarehouse_studio/releases/latest) ending in `-setup.exe` for an interactive installation, `.msi` for Windows Installer, or `-portable.exe` to run without installing.

**To build from source**, follow the [source build instructions](#build-from-source). The Windows build requires the Microsoft Edge WebView2 Runtime and a WebGL 2-capable graphics driver. For Apple Silicon, see the [Mac build instructions](docs/macos-qualification.md#build-and-test-on-apple-silicon). Large meshes, high subdivision levels, and path tracing require more memory and GPU resources. Minimum hardware requirements have yet to be qualified.

### Try your first render

1. Drag the [sample STL](public/models/suzanne.stl) into the window. For an STL or OBJ modeled in inches, centimeters, or meters, select its source units **before opening it**. The default is millimeters.
2. Open **Studio**. Choose **PBR** in the material controls and try a metal or plastic preset.
3. Rotate the model, choose a lighting environment, and adjust the backdrop until the edges stand out.
4. Under **Export**, choose **Screenshot** and try **2×** for a sharper PNG. Save a **view preset** to reuse that camera, material, lighting, and background.

### Make an oversized print fit your bed

Suppose a statue is too tall for your printer and you want to keep it full size.

1. Save a **.swh** project. Select the statue and check the dimensions shown in millimeters.
2. In **Print → Printer and material**, set the build volume and clearance. Run **Print assistant → Prepare for printing** to review fit, edges, and overhangs.
3. In **Multi-axis segmentation**, choose **Compare plans**. Compare the balanced plan with the options for fewer pieces or less overhang. Choose dowels, magnets, or screws if the pieces need alignment hardware.
4. Choose **Split to fit · keep original**. Inspect the new parts using **Cross section** and check each part against the bed. Test the chosen clearances before printing the full assembly.
5. Hide any parts you want to exclude. Use **Slicer handoff** or **Export 3MF**, then confirm scale, plate placement, material assignments, and supports in the slicer.

For a single cut, use **Intelligent Cut → Fit to bed → Preview plan**. If the part already fits, try **Minimize supports** to compare the estimated support area before applying the cut.

### Turn a folder into a product catalog

Choose a saved view preset and open **Studio → Batch folder**. Pick a source folder and choose PNGs, 360° MP4s, or both. **New output folder** writes to a separate directory under `Studio renders/` inside the source folder. The active editing scene stays in place.

For the same folder, output choices, and preset, select **Retry failed models** or **Resume unfinished models**. The desktop app keeps the eight most recent batch records locally.

To share one design, open **Publish visible parts**, add assembly instructions and license terms, and choose **Create listing ZIP**. The archive includes the assembly 3MF, individual STL files, dimensions, listing photos, a numbered exploded view, and optional video.

## Five workspaces, one scene

| Workspace | What you can do |
| --- | --- |
| **Library** | Save scene snapshots with thumbnails, tags, and favorites. Search cards or index a model folder in place. Byte-identical files can be skipped. Geometry fingerprints help spot the same shape even when its position or triangle order changes. |
| **Build** | Combine, subtract, intersect, split, cut, extrude, or emboss meshes. Measure distances and inspect capped sections. Generate boxes, lids, caps, threads, lithophanes, terrain, and SVG reliefs. Make mirrored copies, arrays, and exploded assemblies. |
| **Surface** | Paint with crease-aware or smooth fills, mask faces by angle, and map colors to up to 16 filament slots. Apply one of 23 procedural patterns, an image, or text using planar, cylindrical, spherical, triplanar, or stamp projection. Preview displacement and control detail with subdivision and decimation. |
| **Print** | Save printer and material profiles, create a calibration cube, and compensate a copy. Inspect edges, overhangs, and wall thickness. Compare orientations and segmentation plans. Hollow solids, add drains, arrange parts, generate supports, and add a raft or brim. |
| **Studio** | Choose materials, environment lighting, and backdrops. Save cameras and render presets. Export supersampled PNGs, a path-traced isometric image, or an MP4 turntable. Render folders and package listings. |

### Edit without losing the original

- **Variants and recipes.** Add steps such as resize, smooth, weld, hollow, ridges, or crosshatch. Reorder or disable steps, then choose **Create variant · keep original**. Keep the hidden source so you can reopen the recipe with **Edit selected variant**. Save a recipe locally to reuse it on another model.
- **Repair and compare.** Use **Repair center** to weld nearby vertices, fill holes, or rebuild a mesh with voxels. Compare the new copy with the source. Surface comparison samples the active object's triangle centers against the reference. Swap the selection order to check the reverse direction.
- **Inspect the result.** Use wireframe, X-ray, overhang colors, or a moving cross section. Gray wall samples indicate that no opposing face was found. Fine defects can fall between samples. Check painted regions and UVs after operations that create new faces.
- **Undo and recover.** The history timeline retains up to 25 edits within a memory budget. Transform-only edits share geometry snapshots. Enable autosave for two recovery generations. Use **Save .swh** for a portable project you control.

Use **Ctrl+K** to find tools by name, **Ctrl+Z** and **Ctrl+Y** to undo and redo, or **F1** for [the full guide](HELP.md). Resize or collapse the tools panel to give the viewport more room.

### More projects to try

- **Give a handle some grip.** Wrap a honeycomb pattern around it with cylindrical projection. Adjust repeat and depth, preview the relief, then export the displaced STL.
- **Turn a photo into a lithophane.** In **Build → Edit → Lithophane**, choose a photo and set the plate thickness. Backlighting reveals the image through the thinner regions.
- **Make a box with a matching lid.** In **Build → Generators**, enter the dimensions, wall thickness, and lid clearance. Use the fits calculator to choose allowances.
- **Arrange several copies.** Ctrl-click parts to select them together. Use align, distribute, mirror, array, or snap to grid, then check the layout against your print bed.

## Which file should I save?

| Format | Open | Save | Best use |
| --- | :---: | :---: | --- |
| **SWH** | Yes | Yes | Resume editing with the scene hierarchy, transforms, geometry, paint, materials, visibility, camera, and recorded scale. Keep a backup before exchanging projects with older versions. |
| **3MF** | Yes | Yes | Send several parts, dimensions, and color information to a slicer. The desktop reader resolves component files packaged inside the archive. |
| **STL** | Binary or ASCII | Binary | Print a single part, including physical relief. Set source units on import. Studio's STL export carries geometry only. Save a project to keep paint. |
| **OBJ** | Yes | Yes | Exchange mesh geometry with other editors. |
| **GLB / glTF** | Both | GLB | Share a model or scene with materials. A self-contained GLB is easier to move between machines. |
| **PLY** | — | Binary | Export a selected mesh for other geometry tools. |
| **SVG** | Filled paths | — | Extrude artwork at a chosen physical size with **SVG relief**. |
| **PNG / MP4** | — | Both | Save a still image or rotating preview. Images can also serve as inputs to individual modeling tools. |
| **ZIP** | — | Listing | Package visible parts, instructions, metadata, and media for distribution. |

**Moving between slicers.** Studio supports handoff to OrcaSlicer, Bambu Studio, PrusaSlicer, and Cura in their default Windows locations. For a custom installation, export 3MF and open it manually. Keep your original slicer project. Vendor settings, support data, and material assignments may change during interchange. **Export palette 3MF** groups faces by nearest color. Keep the groups aligned and assign filaments in the slicer.

**Scale checks.** A painted, mirrored box with a translated build position passed five native round trips for each of six 3MF units — micron, millimeter, centimeter, inch, foot, and meter. Dimensions and center stayed within 0.0002 mm of the expected values on that fixture. This measures file conversion accuracy. Physical print tolerances depend on the printer and material.

## Performance on a million-triangle model

A release build processed an indexed sphere with **1,046,528 triangles** on one Windows workstation. The desktop timings include communication with WebView2 and polling for UI completion. The 3MF export also included a small reference box.

| Operation | Rust handler | Desktop elapsed time |
| --- | ---: | ---: |
| Mesh inspection | 124 ms | 381 ms |
| Orientation recommendation | 60 ms | 233 ms |
| 3MF export | 349 ms | 725 ms |

The project handler took **185 ms for the first save** and **52 ms after moving the sphere**. A bounded 128 MiB cache lets Studio reuse compressed geometry from the previous save. Every project file remains self-contained. These save times exclude scene collection and file dialogs.

See [the qualification report](QUALIFICATION.md) for memory measurements, comparison with JavaScript, slicer results, and test commands. The installers are Authenticode-signed with a local self-signed test certificate, so Windows may show a security prompt on first run. A Cura 5.2.1 session crashed during inspection and a repeat import succeeded. Physical print tests, minimum-spec hardware checks, and additional installer and slicer workflows remain open.

## How the desktop app works

| Layer | Responsibilities |
| --- | --- |
| [Editor](src/main.js) and [viewer](src/lib/viewer.js) | Tauri 2 hosts the Three.js editor in WebView2. JavaScript manages the scene, selection, tools, and GPU rendering. |
| [Native bridge](src/lib/engine.js) and [Rust engine](src-tauri/src/engine.rs) | Binary messages carry mesh buffers and transforms to background tasks. Rust handles ordinary binary STL, measurements, orientation scoring, and geometry export. |
| [Solid operations](src-tauri/src/solid.rs) | Manifold, meshoptimizer, and spatial queries handle Boolean operations, segmentation, repair, simplification, hollowing, supports, and surface measurements. |
| [3MF](src-tauri/src/three_mf.rs), [projects](src-tauri/src/archive.rs), and [storage](src-tauri/src/storage.rs) | Native code resolves assemblies, validates project records, compresses geometry, stages file replacements, and maintains recovery copies. |
| [Modifier jobs](src/lib/modifier-jobs.js) and [history](src/lib/scene.js) | Recipes combine native steps with browser workers for smoothing, textures, filled repair, and remeshing. Undo entries can share unchanged geometry. |
| [Batch history](src/lib/batch.js) and [video](src-tauri/src/video.rs) | Jobs track results by input and settings. WebGL renders frames, and Rust streams them to a local FFmpeg with libx264 when available. |

The browser preview uses JavaScript alternatives for many geometry operations. Use the desktop build for folder indexing, native file dialogs, cross-file 3MF assemblies, and installed slicer integration.

## Build from source

See the [Apple Silicon development build and qualification notes](docs/macos-qualification.md) for macOS source builds.

To build for Windows, install Git, Node.js 24 with npm, Rust with the MSVC toolchain, Visual Studio C++ Build Tools with the Windows SDK, CMake, and the WebView2 Runtime. A clean build needs network access for dependencies, including the pinned Manifold sources.

Run these commands in PowerShell from a directory where you want a new checkout. If you already have the repository checked out, start at `npm ci` in the root of the repository.

```powershell
git clone https://github.com/alexzogh/stlwarehouse_studio.git
Set-Location stlwarehouse_studio
npm ci
npm run tauri -- dev
```

Stop the development server with **Ctrl+C**. To build the Windows executable and both installers, run `npm run tauri -- build`. Find the executable under `src-tauri/target/release/` and the installers under `bundle/msi/` and `bundle/nsis/` inside that directory.

### Verify downloads and prepare signed builds

See [Windows release signing](SIGNING.md) to verify the portable EXE, setup EXE, and MSI against the [public test certificate](certificates/studio-test-2026.cer). Windows may still display a warning. Verification requires no change to your trusted roots.

Maintainers can run `npm run release:prepare` on the signing PC to test, sign, timestamp, and verify a release candidate. Standard contributor builds remain unsigned. [View the latest signature checks](https://github.com/alexzogh/stlwarehouse_studio/actions/workflows/verify-release.yml).

### Run the checks

```powershell
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run test:engine
npm run test:desktop
```

For the 14 browser suites, build the frontend with `npm run build`, then start `npm run preview -- --port 4174 --strictPort`. In another terminal at the repository root, run `node tools/run-browser-tests.mjs`. Keep the preview files unchanged during the run. See [reproduction instructions](QUALIFICATION.md#reproduce) for optional slicing, video, extended batch, and benchmark checks.

## Development build · 0.4.0

The current source includes work beyond the public downloads. See the [cross-platform checklist](docs/production.md) for test coverage and release limits.

- **Library → Large library browser** stores multiple folder snapshots on this device. Search offline, narrow by format or size, save searches and refresh a single folder. Forgetting a folder removes its index only.
- **Print → 3MF compatibility** can change a title, description or designer on a copy of the original package. This excludes scene edits. When exporting edited geometry, review the loss warning and choose whether to keep standard document fields.
- **Project checkpoints** can export a verified project or remove a checkpoint and reclaim unshared data.
- **Batch** records results in a local SQLite database. Use the same inputs and settings with Resume. The desktop RAM reserve can pause before the next model loads.

## What's next

The [roadmap](ROADMAP.md) lists 20 enhancements. The [implementation notes](IMPLEMENTATION.md) explain where to find them in 0.3.0 and which checks still need real slicer files or physical prints.

Try **Print → Plate layout** with a calibration cube. Set the bed shape and origin, check the margin, then pack the selection. The plate ZIP contains numbered 3MFs in slicer coordinates and an inventory. For a vendor 3MF, use **3MF compatibility → Save original 3MF without edits** to retain the source package. Standard export flattens components.

Before experimenting with edits, use **Project checkpoints** to save a local version. Keep a separate `.swh` file for backup or transfer. Checkpoints, fit measurements, quotes and batch history stay in this installation's local storage.

## License

Copyright © 2026 Alex Zoghlin. Licensed under the [GNU Affero General Public License v3.0](LICENSE).
