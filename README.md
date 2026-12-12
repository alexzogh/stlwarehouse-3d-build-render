# STLWarehouse 3d build and render

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078d6.svg)](https://github.com/alexzogh/stlwarehouse-3d-build-render/releases/latest)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-4f8dff.svg)](https://github.com/alexzogh/stlwarehouse-3d-build-render/releases/latest)
[![Built with Tauri 2](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB.svg)](https://tauri.app)

A Tauri 2 desktop application for working with 3D-printable models: **Build**
(multi-object modeling tools), **Render** (materials, HDR lighting and export
studio) and **Texture** (heightmap displacement + intelligent paint) — three
workspaces sharing one model and one real-time viewport.

- **Read:** STL (binary + ASCII), OBJ, GLB, glTF, 3MF.
- **Write:** binary STL, OBJ, PLY, GLB, 3MF, PNG screenshots, MP4 turntable
  video, and `.swh` project files.
- **Platform:** Windows (Tauri 2 + WebView2). All 3D is three.js/WebGL in the
  webview; the Rust side handles file I/O, native dialogs, batch processing
  and autosave.
- **Undo/redo:** every geometry change is one undoable step — 25-step snapshot
  history plus a clickable history timeline.

Copyright (c) 2026 Alex Zoghlin. Licensed under the **GNU Affero General
Public License v3.0** — see [LICENSE](LICENSE).

## Screenshots

| Build | Render | Texture |
| ----- | ------ | ------- |
| ![Build workspace](docs/screenshots/hero-build.png) | ![Render studio](docs/screenshots/render-studio.png) | ![Texture displacement](docs/screenshots/texture-displacement.png) |

## Build — modeling tools

The Build sidebar is grouped into four sub-tabs: **Shape**, **Edit**,
**Generators** and **Print Prep**.

### Shape

- **Objects:** multi-object scene with a scene tree (search + reorder),
  per-object color swatch that overrides the material, hide/show eye, lock
  (blocks viewport picking), clone, delete and rename.
- **Add shape:** ten parametric primitives — cube, sphere, cylinder, cone,
  torus, capsule, icosphere, torus knot, plane, helix tube — with a
  tessellation-quality slider.
- **Transform:** move/rotate/scale gizmo plus numeric fields and reset;
  snap-to-grid with a configurable step.
- **Measure:** two-point distance and three-point angle measurements with
  labels floating on the model.
- **Cross section:** axis-aligned clipping plane to inspect interiors
  (walls, cavities, infill) without touching geometry.
- **Recent files:** recently opened models, kept across sessions.
- **Project:** save/open `.swh` project files (geometry, transforms,
  per-object colors, visibility, locks) and 2-minute autosave with automatic
  restore on next startup.

### Edit

- **Boolean:** Join / Subtract / Intersect between objects (world-space-baked
  CSG, so groups and multi-mesh models work).
- **Split:** horizontal / frontal / side plane cut; keep both parts, upper or
  lower.
- **Cut toolbox:** eight cut types — **planar** (axis, tilt, offset), **grid**
  (2–12 parallel slabs, optional stagger), **radial** (pie sectors),
  **regional** (box region extraction), **conic**, **wormhole** (through-hole),
  **flexi** (wavy living-hinge surface) and **puzzle** (jigsaw interlock).
  Every cut is a real CSG operation, so pieces are watertight solids.
- **Cut connectors:** alignment hardware across a planar cut — **dowel pins**
  (chamfered peg + clearance socket), **magnet sinks** (paired recesses) and
  **frame screws** (clearance channel + pilot hole). Size, clearance, chamfer
  and count are percentages of the model diagonal, so they scale with any
  model; connector points are sampled inside the cut cross-section and spread
  apart automatically.
- **Recommended cut:** searches candidate planes (axes + dominant overhang
  directions) and picks the one that minimizes the total support area of the
  two printed pieces, each free to flip to its best orientation; reports the
  support-area reduction before cutting.
- **Extrude:** click a face to extrude it as a prism solid; or load an image
  and build a watertight relief solid ("extrude from image").
- **Text:** add 3D text objects; emboss/deboss text onto a selected mesh via
  heightmap projection with configurable depth and direction.
- **Repair broken meshes:** imported STLs are often broken — unwelded duplicate
  vertices, degenerate triangles, boundary holes and non-manifold edges.
  **Repair** welds vertices and removes degenerate / unused geometry;
  **Auto-repair** also fills boundary holes and reports what it fixed;
  **Voxel remesh** rebuilds messy scans and self-intersecting meshes as
  watertight solids. The mesh **inspector** reports triangle / vertex counts
  and boundary / non-manifold edges so you can see what's wrong. Most broken
  meshes are fixed in one click.
- **Modify:** Taubin smoothing; **Simplify / Optimize** (meshoptimizer WASM
  kernel: error-bounded QEM decimation, vertex compaction, GPU vertex-cache
  reordering); **Heightmap terrain** (seeded procedural terrain: fBm, ridged,
  terraced, waves, craters, dunes — as watertight solids).
- **Lithophane:** turn a photo into a backlit plate (luminance → thickness,
  mm-accurate width, min/max thickness, X/Y curvature, border frame, invert,
  keychain hole, sampling resolution). Or project the image as relief onto
  the **selected model's surface** — planar (front/top/side), cylindrical or
  spherical projection, relief depth as % of model size, with pre-subdivision
  so detail lands on vertices. **Interactive placement:** drag/resize a
  rectangle gizmo on the model with live surface deformation preview; apply
  or cancel as one undoable step.
- **Inflate / Deflate:** uniform surface offset (signed % of model size) for
  clearance fits, press fits, shrouds and grips.
- **Densify:** midpoint subdivision to raise triangle density (opposite of
  simplify), with a vertex cap for safety.
- **Mirror** (in place or as a copy, across any axis-aligned plane, winding
  and normals fixed), **Array** (linear / radial / stacked copy patterns),
  **Align & distribute** (bounding-box alignment, even distribution, center
  on origin), **Capped section** (real CSG plane cut with a capped opening),
  **Exploded view** (non-destructive live spread + reassemble).

### Generators

- **Parametric box:** printable open-top storage box with optional matching
  lip lid — width/depth/height, wall thickness, lid clearance.
- **Parametric cap:** cylindrical cap (diameter, height, wall and top
  thickness) — knob, foot or protective cap.
- **Threads:** real ISO 60° metric coarse threads **M3–M24** built as helical
  sweeps (not cosmetic): bolt (external) and nut (internal tube with tight /
  normal / loose fit class), generated at true millimetre size from the scene
  scale, with an ISO fit-info table (major / pitch / minor dimensions and
  resulting clearances).

### Print Prep

- **Intelligent cut:** automated cut planning with two strategies —
  - **Minimize supports:** finds the cut plane that minimizes the total
    support area of the two printed pieces, then cuts with optional
    connectors. For tall models that would otherwise need heavy support.
  - **Fit to bed:** plans parallel cut planes so every piece fits the
    printer's build volume (width × depth × height); the worst-overflow axis
    is chosen automatically (or manually), the model is sliced into equal
    slabs and connectors are placed at every interface, with an overflow
    warning if another axis still doesn't fit.
  - Preview plan shows the planned cuts and a fit report without changing
    anything; Apply cut is undoable. The **Intelligent cut…** button on the
    Cut panel jumps straight here. Uses the same connector options as the Cut
    panel.
- **Hollow / shell:** shells the solid to a uniform wall thickness (% of
  model size) and optionally pierces drain/vent holes through the bottom wall
  so resin drains instead of trapping suction.
- **Nest / Layout:** auto-arranges every part in the scene on a print plate —
  shelf packing with part spacing, border margin, optional 90° rotation,
  auto-fit plate sizing, and "next layout" to cycle arrangements. Never
  overlaps; reports overflow parts.
- **Supports:** tapered support pillars under steep overhangs (configurable
  angle, spacing, size) added as a **separate object** so the model itself is
  untouched.
- **Print bed:** real-world printer bed presets (Ender 3, Prusa MK4, Bambu
  X1C, Voron 2.4, Prusa XL, or custom) drawn under the scene via the scene
  scale (mm per unit), with plate-coverage utilization and **Drop selected to
  bed** (seats the object flat and reports fit + margins). The bed is a visual
  aid only: never selected, clipped, exported or saved.
- **Printability:** analyses the selected object or the whole scene — bed
  fit, overhang / support load, mesh health (manifold / boundary /
  non-manifold edges), stability (center of mass vs footprint), plus rough
  mass, filament length and print-time estimates. Renders as a Markdown
  report that can be exported.
- **Auto-orient:** scores candidate orientations (clustered face normals) by
  overhang area, bed contact and height, then rotates the object onto the
  best one, showing the candidate table.
- **Raft & brim:** real adhesion geometry sized in millimetres — a raft slab
  under the footprint or a thin brim ring around it, as separate objects.
- **Fits calculator:** practical FDM pin/hole fits — recommended hole and pin
  diameters and resulting clearance for sliding, close, press and snap joints
  at a nominal diameter.
- **Batch ops:** run an operation on **every object** in one undoable step,
  with progress overlay, cancel and a per-object triangle report: drop all to
  bed, reset all transforms, simplify all, or optimize all.

## Render — studio

- **Material modes:** `Original` (authored colors/textures), `PBR`, `Parts`,
  `Wireframe`, `Blueprint`; 25 grouped PBR presets (plastics, paints, metals,
  woods, filaments, stones) plus a custom color/roughness/metalness preset.
- **Lighting:** 11 bundled HDR environment presets or a custom environment
  image; env-map intensity and orientation; AgX / Neutral / ACES / Reinhard /
  Linear tone mapping with exposure; GTAO ambient occlusion; soft ground
  shadows.
- **Background:** flat color, radial gradient, or image (cover / contain /
  stretch).
- **Display toggles:** **X-ray** (translucent interiors), **wireframe
  overlay** (non-pickable triangle-layout twin), **overhang heatmap** (faces
  colored green/yellow/red by overhang severity, fully reversible).
- **Camera:** front / back / left / right / top / bottom / iso presets, fit
  to scene, orthographic toggle, and named camera **bookmarks** (save /
  restore / delete).
- **Export:** **3MF** (whole scene, true millimetre units, per-object colors
  as display materials), **Selected → STL** (binary), **OBJ**, **PLY**,
  **GLB** (with materials), supersampled **PNG** screenshots (1x/2x/4x), and
  **360° turntable MP4** (duration/fps/resolution configurable) via bundled
  ffmpeg-core WASM.
- **View presets:** save / load / delete the full render configuration
  (material, lighting, background, camera) as JSON.
- **Batch folder render:** point it at a folder of models and render the whole
  set in one run — a supersampled **PNG** and/or a **360° turntable MP4** for
  every model, with live progress and cancel. Outputs land next to the
  sources, so a full catalog of product shots or turntables takes a few clicks.

## Texture — displacement + paint

- **Displacement pipeline:** 23 built-in procedural patterns (waves, bricks,
  honeycomb, voronoi, wood grain, marble, circuit, …), custom images, or
  text. Projections: planar XY/XZ/YZ, triplanar blend, cylindrical,
  spherical, top-down stamp — with scale (repeat) and U/V offset. Up to 4
  stacked displacement layers with amplitude and symmetric (±half) mode,
  displaced along vertex normals. Midpoint subdivision targets a maximum edge
  length so fine detail resolves on geometry; optional QEM decimation
  reduces the result afterwards. Preview is undoable; export writes binary
  STL.
- **Intelligent paint:** paint regions of the model by clicking — no
  unwrapping or face selection needed. Turn on **Paint mode**, pick a color,
  and click:
  - **Smart fill (autopaint)** grows a crease-bounded patch, bridges coplanar
    faces across thin seams, and snaps to the whole part when the patch
    already covers most of it.
  - **Smooth fill** is the baseline crease-bounded flood fill (normal
    similarity).
  - **Fill part** fills the entire connected component under the cursor.
  - **Brush / Eraser** paint (or reset) a circular region around the click.

  Colors are stored per face as vertex colors, so they survive STL/OBJ export
  and render through a dedicated vertex-colors material. Every click is one
  undoable step; **Clear paint** removes all paint from the selected object
  and restores its normal material.

## Productivity

- **Multi-select:** Ctrl+click objects in the viewport or the Objects list;
  most tools then act on the whole selection in one undoable step.
- **Context menu:** right-click an object for duplicate, mirror X/Y/Z, drop
  to bed, hide/show, lock/unlock, delete.
- **Command palette:** Ctrl+K — type to find and run any view, shape, edit,
  print-prep, display or export action.
- **History timeline:** lists every undoable step; click a row to rewind the
  scene to the state right after that step.
- **Keyboard shortcuts:** `Ctrl+Z` undo, `Ctrl+Y` / `Ctrl+Shift+Z` redo,
  `Del` delete, `Ctrl+K` palette, `Ctrl+click` multi-select, right-click
  context menu, `F1` help.

## UI

The interface follows a minimal Swiss / dark pro-tool design system
(documented in `design-system/stlwarehouse/MASTER.md`): top command bar with
segmented section tabs, collapsible sidebar panels, semantic CSS tokens
(dark neutral chrome, blueprint-blue accent, amber reserved for 3D
selection), monospace numeric fields, custom range/switch/select controls,
and full accessibility (visible focus rings, `aria-live` status lines,
`prefers-reduced-motion` support).

**Help system:** the `?` button at the top right opens a master help modal
rendered from `HELP.md` (the single source of truth). Every feature and
parameter also has a small `?` dot that shows a one-line explanation on hover
or click (`src/lib/help.js`). `F1` toggles the modal.

## Architecture

```
stlwarehouse-3d-build-render/
├── index.html                  # top command bar + three-section sidebar UI
├── HELP.md                     # master help content (rendered by the help modal)
├── design-system/stlwarehouse/ # design tokens & component specs
├── src/
│   ├── main.js                 # UI wiring for Build/Render/Texture sections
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
    ├── tauri.conf.json         # product: STLWarehouse 3d build and render
    ├── icons/                  # app icons for all bundle targets
    └── src/                    # CLI args, presets, batch file I/O, dialogs,
                                # project I/O, autosave
```

### Rust ↔ JS boundary

- Model files transfer Rust → frontend as **base64** (`read_model_file`).
- Single outputs (screenshots, STL export) use the native save dialog
  (`save_output_file`).
- Batch outputs write straight to the batch folder (`save_batch_output`).
- `.swh` projects are ZIP containers: `project.json` + `geo/<n>.bin`
  geometry blobs.

## Development

```bash
npm install
npm run tauri dev      # hot-reload dev loop (vite on :1420)
```

## Build

```bash
npm run tauri build    # release exe + NSIS/MSI installers
```

Outputs land in `src-tauri/target/release/` and
`src-tauri/target/release/bundle/`.

## Tests

The project has two test layers:

- **Unit tests** — pure geometry/logic tests that run in Node without a
  browser (12 files: mesh kernel, CSG, cut types, connectors, lithophane,
  hollow, inflate, nesting, supports, parametric packs, project format,
  printability, intelligent cut + paint).
- **Browser tests** — headless-Chrome (Puppeteer) tests against the built
  frontend (12 files: smoke test, sidebar features, the full feature set,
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

## License

GNU Affero General Public License v3.0 — see [LICENSE](LICENSE).

In practical terms:

- You are free to use, study, modify and redistribute this software.
- Any modified version you distribute — **or make available to users over a
  network** — must be licensed under the same AGPL-3.0 terms, including
  complete corresponding source code. Improvements flow back to the
  community, not into a proprietary fork.
- Commercial use is permitted, but **not** as part of a closed-source or
  proprietary product: incorporating this code (or a modified version of it)
  into a commercial application requires releasing that application's source
  under AGPL-3.0.