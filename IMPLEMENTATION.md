# Studio roadmap execution

Use the numbered [acceptance cases](ROADMAP.md) as the release gates. Keep the saved project readable by existing installations. Test on disposable fixtures and leave source files unchanged.

1. **Export integrity (1–5)**. Reopen generated files before handing bytes to the save dialog. Check a scaled box and a split shell. Add bed placement checks and explain vendor metadata loss. Locate bad faces and transfer surface data onto derived meshes.
2. **Revision control (6–10)**. Store named checkpoints locally, compare and restore after reload. Stage source updates before applying recipes. Exercise generator dimensions, assembly interference and named region invalidation on the same fixture.
3. **Print preparation (11–17)**. Connect measured fits to connectors, compare seams, inspect voids and preview contact areas. Pack material groups, verify exported inventory and compare read-only toolpath estimates with measured jobs.
4. **Catalog and production (18–20)**. Reconcile moved library files by digest. Resume interrupted batches only after checking sources and outputs. Exercise reusable shots on mixed model sizes.

Run targeted regression tests after each group, then build the web bundle and run native and browser qualification. Record untested hardware, slicer and interruption cases separately. No automatic release from this branch.

## Implementation and validation, December 2026

The table describes the development branch. The [acceptance cases](ROADMAP.md) remain the release criteria. A tool can be useful while some of its cases are still open.

| # | Where to try it | Behavior and limits |
| --- | --- | --- |
| 1 | STL and 3MF export | Rust opens the generated 3MF and compares units, build items, coordinates and oriented indices before handing bytes to file I/O. Binary STL uses ordered float32 triangles. Exact geometry checks cover dimensions and closed volume at file precision. STL carries no separate assembly tree. Browser 3MF reopens through the web reader. |
| 2 | Print → Plate layout | Choose the bed profile and origin, optionally enter a rectangular exclusion in slicer X Y width depth, and check contact and margins. Center and drop act on the whole selection. Footprints use bounding rectangles so irregular shapes can give conservative warnings. |
| 3 | Print → 3MF compatibility | Read mesh, color, component and vendor hints. Original bytes are available only for the open import. Copying the original preserves vendor files but omits edits. Standard scene export warns before flattening. Proprietary settings and filament assignments are not translated. Validate with painted vendor fixtures. |
| 4 | Face diagnostics and regions | Choose open, nonmanifold, degenerate or overhanging faces and use Locate issue. Repeat after repair to compare world-coordinate triangle sets. Moving the part can count as a change. Single meshes up to 300,000 triangles. |
| 5 | Transfer surface to active model | Select the source then Ctrl-select the edited target. Transfer UV and vertex paint by nearest triangle. Choose a color for new or uncertain faces. Inspect seams manually. The tool does not restore external texture files. |
| 6 | Project checkpoints | Save A and B, compare and restore. IndexedDB shares SHA-256 keyed blocks. A reload test covers restoration and saved regions. Keep portable project backups. Local storage has finite capacity and no checkpoint garbage collection. |
| 7 | Build → Linked source | Reselect a file, preview its hash and direct recipe dependents, then stage checked results before changing the scene. Old objects remain available. This is a manual refresh. Test multi-step regeneration on production models. |
| 8 | Build → Box dimensions | Change width on a generated box or lid. The pair keeps wall and clearance, rejects locked or scaled parts and supports undo. Existing projects without generator data need a newly generated pair. |
| 9 | Build → Assembly and interference | Select a reference then Ctrl-select the moving part. Align bounding planes or center axes. Specify a pivot and sweep angle. Overlap is sampled at intervals of at most 10 degrees. The red preview shows the worst sample. A collision between samples can be missed. |
| 10 | Face diagnostics and regions | Pick a seed and grow by angle or use 180 degrees for a connected shell. Name and save the region. Reuse for color, faceted relief, wall checks, seam protection and supports. Position or index changes invalidate the selection. |
| 11 | Print → Fit calibration and cavities | The five pin and socket pairs span 0.10–0.30 mm radial gaps. Names and left-to-right order identify sizes. Save the measured choice by printer, material, direction and joint, or recall it before segmentation. Measure on hardware before relying on the fit. |
| 12 | Print → Multi-axis segmentation | Protect a named region on a derived copy. Compare seam area, crossed faces, part count and overhang. Protected crossings reject a candidate. Face density approximates detail. Dowel planning reserves room for peg depth. Inspect actual connectors. |
| 13 | Check for trapped volume | Ray parity and six-neighbor flood fill estimate connected void volume on a 64-cell longest axis. Use reported low and high sites to guide edits, then rerun. Small drain paths need finer independent inspection. |
| 14 | Face diagnostics and regions | Include or exclude faces by clicking. Generate vertical pillars for the named region. Clear paths use centerline tests, with up to 200 pillars. Inspect the highlighted contacts and full shaft clearance in the slicer. |
| 15 | Print → Plate layout | Assign material, set copies and gap, then pack. Lock numbered plates and repack. Check the inventory in plates.zip. This bounded planner accepts up to 200 pieces and uses no rotation or contour nesting. Numbered packages use slicer Z up. |
| 16 | Print → Slice inspector and quote | Inspect linear text G-code up to 64 MB and scrub heights. Compare the selected part at its sliced position with extrusion lines. Pink samples flag possible omissions. Arcs, homing, firmware offsets and machine-specific macros require a slicer review. No printer commands are sent. |
| 17 | Estimate job | Uses reported TIME or feed-rate estimates, deposition length, support comments, waste and machine rate. Record actual costs to get an empirical range per printer. Retractions, acceleration and nonstandard comments can affect estimates. |
| 18 | Library | Index and watch the last selected directory at one-minute intervals while open. Renames within it can retain tags by digest. Inspect ZIP listings on demand. Fingerprints and surface area/volume flag possible matches for review. A manual rescan hashes files when timestamps have not changed. |
| 19 | Batch → Resume | Desktop jobs verify input and output SHA-256 before skipping completed items. The worker interruption test uses a disposable file-backed storage adapter. The limit applies to input file size, not peak CPU or GPU memory. Keep folder, actions and settings identical when resuming. |
| 20 | Batch → Product shot list | Name a template, set views and square size, then save with appearance and video settings. Images include 256 px thumbnails. Select video for turntables. The ten-model browser test checks count, naming and dimensions. Visually qualify framing, materials and video on the release GPU. |

## Repeating the checks

Run `npm test` and `npm run build`. Serve the build with `npm run preview -- --port 4174 --strictPort` and run `node tools/run-browser-tests.mjs` in another terminal. Set `TEST_BATCH=1` for the extended batch and shot-list case. Run `npm run test:desktop` for WebView2 and the native file digest. Use the Rust and engine checks in the [README](README.md) for native geometry.

The automated fixtures cover a rescaled or disconnected export, plate inventory and coordinates, checkpoint restoration, UV transfer, a 216 mm³ sealed cavity, a protected seam and forced queue worker termination. They do not certify vendor round trips, physical print quality, actual printer cost, sustained full-process memory use or signed installer upgrades.
