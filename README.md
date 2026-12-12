# STLWarehouse Studio

**From downloaded model to finished print.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078d6.svg)](https://github.com/alexzogh/stlwarehouse-3d-build-render/releases/latest)
[![Release v0.1.1](https://img.shields.io/badge/release-v0.1.1-4f8dff.svg)](https://github.com/alexzogh/stlwarehouse-3d-build-render/releases/latest)
[![Built with Tauri 2](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB.svg)](tauri.app)

**Split a model that’s too big for your printer, add texture you can feel, or turn a folder of STLs into matching product images and 360° videos.**

STLWarehouse is a free, open-source Windows app for people who print, customize, and share 3D models. Open a model once and switch between **Library**, **Build**, **Surface**, **Print**, and **Studio** as you work. When you’re ready, export the parts to your slicer or save a preview to share.

**[Download for Windows x64](https://github.com/alexzogh/stlwarehouse-3d-build-render/releases/latest)** · [Try a sample STL](https://github.com/alexzogh/stlwarehouse-3d-build-render/raw/refs/heads/main/public/models/suzanne.stl) · [User guide](HELP.md)

Choose the file ending in `-setup.exe` to install the app, or `-portable.exe` to run it without installing. An MSI installer is also available.

## One model, two kinds of finish

| Start with the mesh | Change what prints | Change how it looks on screen |
| --- | --- | --- |
| ![Plain faceted model in Build](docs/screenshots/hero-build.png) | ![Raised honeycomb pattern on the model in Surface](docs/screenshots/texture-displacement.png) | ![Gold metallic finish under studio lighting in Studio](docs/screenshots/render-studio.png) |
| **Build** lets you measure, repair, and reshape the part. | **Surface** can raise a honeycomb pattern on the surface. The relief stays in the exported STL. | **Studio** lets you try a metal finish and adjust the lighting without changing the shape. |

## Try your first render

1. Drag a model into the window. If you don’t have one handy, download the sample STL above.
2. Open **Studio**. Choose **PBR** in the material controls and try a metal or plastic preset.
3. Rotate the model, pick a lighting environment, and adjust the background until the edges stand out.
4. Under **Export**, choose **Screenshot** to save a PNG. Try **2×** for a sharper image.

Like the result? Save a **view preset** to reuse the camera, material, lighting, and background. Open **Batch folder** to give every model in a folder the same treatment. Choose PNGs, rotating MP4s, or both. The files appear alongside the originals.

## Make an oversized print fit your bed

Say you’ve downloaded a statue that’s taller than your printer. You want to keep it full size and line up the pieces after printing.

1. Select the statue and open **Print → Intelligent Cut**.
2. Choose **Fit to bed** and enter your printer’s build width, depth, and height.
3. Pick **dowel pins** for alignment or **magnet sinks** for pieces you want to take apart.
4. Click **Preview plan**. Check the fit report before cutting. If a piece still exceeds another dimension, plan another cut along that axis.
5. Choose **Apply cut**, then use **Studio → Export 3MF** to bring the parts into your slicer. Check placement and supports there before printing.

If the model already fits but needs too much support, try **Minimize supports** instead. Preview the estimated reduction in support area before you commit.

## Studio workflows

- **Library** stores local scene snapshots and previews. The desktop app can index a model folder without moving the originals.
- **Build** offers reusable modifier recipes. Create a variant, compare it with the hidden source and reopen the recipe from the variant.
- **Print** checks a model against a printer profile, shows wall samples and compares cut plans. The estimates use geometry and the selected settings. Verify the finished layout in your slicer.
- **Studio** exports a listing ZIP with printable files, views, dimensions, numbered assembly art and your own license. Path tracing is available for a separate isometric PNG.

New scenes use millimeters. Set STL / OBJ units before opening an inch or meter model. Older projects retain their recorded scale. The new project format stores nested transforms, paint, materials and camera settings. Keep a copy of your original project when exchanging files with older versions.

## More projects to try

- **Give a handle some grip.** In **Surface**, wrap a pattern around the handle with cylindrical projection. Adjust the repeat and depth, then export the textured STL.
- **Turn a photo into a lithophane.** In **Build → Edit → Lithophane**, choose a photo and set the plate thickness. Thinner areas let more light through, revealing the image when you backlight the print.
- **Make a box with a matching lid.** In **Build → Generators**, enter the dimensions, wall thickness, and lid clearance. Generate both pieces together.
- **Investigate a troublesome STL.** Check for open edges with the mesh inspector, run **Auto-repair**, then inspect the result again before slicing.

## Which file should I save?

| What you want to do | Format |
| --- | --- |
| Come back and edit the scene later | `.swh` project |
| Send several parts to a slicer together | 3MF with dimensions in millimeters and per-object display colors |
| Print one part or keep a raised surface pattern | Binary STL |
| Share a 3D model with materials | GLB |
| Publish a still image or a rotating preview | PNG or MP4 |

You can open STL (binary or ASCII), OBJ, GLB, glTF, and 3MF models. OBJ and PLY exports are also available.

Press **Ctrl+K** to find a tool by name, **Ctrl+Z** to undo an edit, or **F1** to open the [user guide](HELP.md). For a quick explanation of a setting, hover over its **?** icon.

## For developers

<details>
<summary>Architecture, local setup, builds, and tests</summary>

The Windows app uses Tauri 2 and WebView2. Three.js renders the scene with WebGL. Rust handles native dialogs, file access, batch output, and autosave.

### Architecture

```
stlwarehouse-3d-build-render/
├── index.html                  # top command bar + three-section sidebar UI
├── HELP.md                     # master help content (rendered by the help modal)
├── design-system/stlwarehouse/ # design tokens & component specs
├── src/
│   ├── main.js                 # UI wiring for shared workspace controls
│   ├── style.css
│   └── lib/
│       ├── viewer.js           # three.js scene, multi-object root, picking, BVH
│       ├── scene.js            # SceneManager + snapshot undo/redo history
│       ├── materials.js        # material modes + gradient shader + presets
│       ├── lighting.js         # HDR env maps + light presets
│       ├── background.js       # background shell options
│       ├── export.js           # PNG export + 360 turntable render
│       ├── batch.js            # batch loop over a folder of models
│       ├── progress.js         # batch progress overlay + cancellation
│       ├── project.js          # .swh project save/open + autosave
│       ├── threemf.js          # 3MF (ZIP+XML) parser
│       ├── threemf-export.js   # 3MF writer
│       ├── ffmpeg.js           # ffmpeg-core (WASM) loader
│       ├── help.js             # help modal + per-feature help dots
│       ├── hover-preview.js    # paint hover cursor (face + brush preview)
│       ├── tauri.js            # invoke() wrappers + base64 helpers
│       ├── build/              # Build-section tools
│       │   ├── primitives.js   # parametric shape gallery
│       │   ├── boolean.js, boolean-bake.js, csg-*.js   # CSG (worker-accelerated)
│       │   ├── split.js        # plane split via half-space brush
│       │   ├── cutters.js      # 8 cut types (planar → puzzle) as CSG
│       │   ├── connectors.js   # dowel / magnet / screw cut hardware
│       │   ├── recommended-cut.js, overhang.js, auto-orient.js
│       │   ├── intelligent-cut.js  # min-support + bed-fit cut planning
│       │   ├── extrude.js, text.js, emboss.js
│       │   ├── lithophane.js, litho-placement.js
│       │   ├── meshops.js, meshkernel.js, repair-pipeline.js
│       │   ├── voxel-remesh.js, heightmap.js   # remesh + terrain
│       │   ├── hollow.js, inflate.js, densify.js, supports.js
│       │   ├── nesting.js, printbed.js, printability.js
│       │   ├── parametric-box.js, threads.js, fits.js, raft.js
│       │   ├── align.js, array.js, mirror.js, explode.js, section-cap.js
│       │   ├── measure.js, modify.js, exporters.js
│       │   ├── overhang-overlay.js, paint.js
│       │   └── csg-worker.js   # off-main-thread CSG worker
│       └── texture/            # Texture-section pipeline
│           ├── patterns.js     # 23 procedural heightmap patterns
│           ├── heightmap.js    # heightmap representation + sampling
│           ├── mapping.js      # projection modes
│           ├── displacement.js # multi-layer normal displacement
│           ├── subdivision.js  # midpoint subdivision
│           ├── decimation.js   # QEM edge-collapse decimator
│           └── exporter.js     # binary STL writer
├── public/
│   ├── img/environments/       # HDR environment presets
│   ├── ffmpeg/                 # bundled ffmpeg-core WASM
│   ├── models/                 # sample models (used by the test suite)
│   └── icon.png
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json         # product: STLWarehouse Studio
    ├── icons/                  # app icons for all bundle targets
    └── src/                    # CLI args, presets, batch file I/O, dialogs,
                                # project I/O, autosave
```

#### Rust ↔ JS boundary

- Desktop model imports use binary IPC (`read_model_bytes`).
- Single outputs (screenshots, STL export) use the native save dialog
  (`save_output_file`).
- Batch outputs use a per-run subfolder under `Studio renders` (`save_batch_output`).
- `.swh` projects are ZIP containers: `project.json` + `geo/<n>.bin`
  geometry blobs.

### Development

```bash
npm install
npm run tauri dev      # hot-reload dev loop (vite on :1420)
```

### Build

```bash
npm run tauri build    # release exe + NSIS/MSI installers
```

Outputs land in `src-tauri/target/release/` and
`src-tauri/target/release/bundle/`.

### Tests

The project has two test layers:

- **Unit tests** — pure geometry/logic tests that run in Node without a
  browser (13 files: mesh kernel, CSG, cut types, connectors, lithophane,
  hollow, inflate, nesting, supports, parametric packs, project format,
  printability, intelligent cut + paint).
- **Browser tests** — headless-Chrome (Puppeteer) tests against the built
  frontend (13 files: smoke test, sidebar features, the full feature set,
  cut/densify/hollow/inflate/nesting/parametric-box/supports, speed, and the
  intelligent cut + paint suite).

```bash
npm run build
npx vite preview --port 4174 --strictPort   # keep this running
node tools/run-unit-tests.mjs               # unit suite
node tools/run-browser-tests.mjs            # browser suite (sequential)
```

Browser tests launch headless Chrome with SwiftShader software rendering.
Tauri `invoke` calls fail outside the desktop app and are ignored — the app
boots and renders regardless.

</details>

## License

Copyright © 2026 Alex Zoghlin. Licensed under the [GNU Affero General Public License v3.0](LICENSE).