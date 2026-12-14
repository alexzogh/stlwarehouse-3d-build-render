# Changelog

All notable changes to STLWarehouse Studio are documented in this file. Dates are the release tag dates. The project follows semantic versioning and is licensed under the [GNU Affero General Public License v3.0](LICENSE).

## 0.4.0 · unreleased

- Store multiple catalog snapshots on disk. Add offline path search, file size and format filters, and saved searches.
- Persist each desktop batch result and check available system RAM between models.
- Protect the previous recovery copy if the current autosave is damaged. Export individual checkpoints or delete them with shared-block cleanup.
- Edit a document field on a source 3MF copy. Review standard export losses across imported packages and optionally keep supported document fields.
- Exchange generated projects between Apple Silicon and Windows in CI. Check versions across manifests and prepare paired packages locally.

## 0.4.0-macos.1 · Apple Silicon preview

Added native ARM64 support, Finder opening, slicer and video integration and macOS qualification. The [preview](https://github.com/alexzogh/stlwarehouse_studio/releases/tag/v0.4.0-macos.1) is ad hoc signed.

## 0.3.0

Added verified export, plate planning, project checkpoints, surface and print tools, a paged catalog, batch resume and product shot lists. See the [Windows qualification record](QUALIFICATION-0.3.0.md).

## 0.2.1 — 2026-12-12

Renamed from *STLWarehouse 3D Build & Render* to **STLWarehouse Studio** and re-architected from a three-section build/render tool into a print-preparation pipeline organized around five workspaces: Library, Build, Surface, Print, and Studio.

### Added

- **Native Rust geometry engine.** Solid operations, segmentation, repair, simplification, wall sampling, and surface comparison run in Rust (Manifold, meshoptimizer, parry3d). A binary-message bridge carries mesh buffers and transforms to background tasks.
- **Native 3MF reader and writer.** The reader resolves nested components across files in one archive and applies units, translations, and mirrored transforms. The writer exports millimeters and shares triangle corners so a closed solid reaches the slicer as one part.
- **Resumable batch rendering.** Batches run in a separate scene, track completed models, detect duplicates by file content and geometry, and support retry and resume.
- **Turntable streaming.** Studio streams frames to an installed FFmpeg encoder (libx264); the bundled WebAssembly encoder remains the fallback when no native executable is found.
- **Path-traced isometric renders** and product-shot tooling.
- **Listing ZIP publishing.** Packages the assembly 3MF, individual STLs, dimensions, listing photos, a numbered exploded view, and optional video.
- **Slicer handoff** to OrcaSlicer, Bambu Studio, PrusaSlicer, and Cura in their default Windows locations.

### Changed

- The interface is reorganized into the five workspaces with a welcome screen, an indexed visual library, and a command palette.
- Project saves reuse unchanged compressed geometry through a bounded 128 MiB cache, so incremental saves are much faster. Every project file stays self-contained.

### Notes

- `.swh` remains the portable project format. Keep a backup before exchanging projects with older versions.
- Windows binaries are Authenticode-signed with a local self-signed test certificate, so Windows may show a security prompt on first run.

## 0.1.1 — 2026-12-11

### Added

- **Paint hover preview.** With Paint mode on, a cursor ring and a translucent highlight of the target face show exactly where paint will land before you click. The ring scales with the brush radius for brush and eraser.

### Fixed

- **Cleaner displacement.** Embossed and engraved patterns weld the triangle soup and tessellate below the line width before displacing, so raised and recessed detail renders as a clean bump mesh instead of torn scars. The relief still lives in the exported STL.
- **Cleaner lithophanes.** Photo plates weld the surface before displacing and sample at a higher plate resolution, so backlit images come out smooth rather than faceted.

### Changed

- Batch folder render is promoted to a headline feature: give every model in a folder the same material and lighting treatment as supersampled PNGs and/or 360° turntable MP4s.

## 0.1.0 — 2026-12-11

First public release of **STLWarehouse 3D Build & Render**, a Tauri 2 desktop app for working with 3D-printable models. Three workspaces share one model and one real-time viewport: **Build**, **Render**, and **Texture**.

- **Build:** multi-object scene with a primitive gallery, transform gizmo, snap-to-grid, measure, and cross section; Boolean join/subtract/intersect and plane split; 8 cut types with dowel, magnet, and screw connectors; extrude, 3D text, emboss/deboss, and lithophane; smoothing, auto-repair, mesh optimization, voxel remesh, heightmap terrain, hollow/shell with drain holes, inflate/deflate, and densify; generators for storage boxes with matching lids, caps, and ISO metric threads; print preparation with nesting, supports, bed presets, printability report, auto-orient, and raft/brim; mirror, array, align, and exploded view.
- **Render:** material modes with grouped PBR presets, HDR environments, tone mapping, ambient occlusion, and soft ground shadows; X-ray, wireframe, and overhang views; camera presets, fit-to-scene, orthographic toggle, and bookmarks; export to 3MF, STL, OBJ, PLY, GLB, PNG, and 360° turntable MP4; batch folder processing.
- **Texture:** 23 procedural displacement patterns plus image and text inputs; planar, triplanar, cylindrical, and spherical projections; up to 4 stacked displacement layers with subdivision and decimation; intelligent region paint driven by geometric segmentation.
- **General:** 25-step undo/redo with a clickable history timeline; `.swh` project files with autosave and restore; command palette, right-click context menu, multi-select, and per-feature help; reads STL (binary and ASCII), OBJ, GLB, glTF, and 3MF.