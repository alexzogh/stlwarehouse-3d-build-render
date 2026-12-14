# STLWarehouse Studio 0.5.0 candidate

This branch includes the 0.4 work. Public downloads remain separate. Keep originals until you verify exports on the destination computer.

## 3MF and linked models

1. Open an original 3MF. Under **3MF compatibility**, compare the source and scene by mesh order, triangle count, bounding dimensions and color attributes. Rotated bounds can be conservative. Renaming or reordering parts can change the correspondence.
2. **Save resized vendor 3MF** uses the original package. Enter a percentage such as 125 for a 25% increase. Leave vertex scaling checked for readers that ignore instance scale. This changes vertex coordinates and placement translations in model XML, including component hierarchies. Uncheck it to change only build transforms. Both modes scale around the package origin. Studio reopens the result and checks transformed coordinates, part identities and imported colors.
3. Inspect plate placement, material assignments and paint in the original slicer. Re-slice before printing. Sidecars, thumbnails and any precomputed toolpath remain unchanged and may be stale. For arbitrary topology changes use standard export and reassign vendor-specific data. Saving the original or a source resize excludes scene edits.
4. In **Modifiers and recipes**, add a lock for X, Y or Z to set that world dimension in millimeters around the current bounds center. Place locks last if later operations would change the dimension. **Chain from selected result** makes another child. **Edit selected variant** reloads the recipe against its parent. Save as SWH to retain links.
5. Select the source and preview a replacement in **Linked source**. Select complete paths of descendants. Studio stages parent-first before changing the scene. Undo restores the prior scene. The graph supports branching and a single parent per recipe. It does not solve arbitrary CAD constraints or multi-input dependencies.
6. Weld, repair, shell and remesh steps project available paint and mapped UVs onto nearby, similarly oriented surfaces. Review magenta areas. A 0.25 mm tolerance can produce ambiguous matches at seams or on thin shells. This operates on mesh attributes, independently of proprietary slicer paint.

## Library

- Add a folder under **Large library browser**. Watch one selected folder per session using native recursive events. Studio checks for changes every five seconds and refreshes the snapshot when dirty. Network shares may omit events. Refresh manually after a disconnect. A failed root walk retains its last snapshot.
- Use **Index ZIPs and build previews on page** for up to 60 results. It caches 128-pixel Rust previews for binary STL and 3MF up to 100 MB and two million triangles. Compare similar shapes across indexed folders by surface area, volume and surface moment. Similarity is a candidate list. Open meshes, altered tessellation and quantization can cause misses or false matches.
- Click a ZIP to index and search member names, then add a selected model to the scene in memory. The filter shows up to 100 matches. Limits are 512 MiB per archive, 10,000 entries and 100 MiB per model. No nested archive traversal.
- **Back up scenes, cards and searches** saves an uncompressed ZIP with up to 256 MiB of records, previews and embedded projects. Keep external files separately. Restore adds new cards with fresh IDs. The SQLite folder index and caches are rebuilt on each computer.
- Select the old location or unlinked backup cards and reconnect to a local folder. Studio checks size and SHA-256 and skips ambiguous copies. Folder refresh can automatically reconnect a uniquely matching renamed file in the same folder. Choose each containing folder separately when moving a tree.

## Batch and estimates

- RAM reserve checks available system memory. The GPU limit estimates geometry buffers, material textures and target size. Zero disables a limit. Estimates exclude some driver resources, shared allocations and other applications. Resume a paused job with matching inputs and settings.
- For independent workers use the same input names, preset, camera, scale and worker count. Assign distinct one-based worker numbers. File names determine the worker. Each job writes to its own output directory. There is no network scheduler, lease service or automatic result collection.
- Inspect a text toolpath to use reported normal, total or Cura print time. Feed rate is the fallback. Record actual cost and optional elapsed minutes. Subsequent quotes use the median observed time ratio for that printer and time source. Physical calibration requires representative finished jobs.

## Reproducing checks

Run `npm ci`, `npm test` and `npm run test:desktop`. The desktop suite uses isolated data and an example-only abrupt exit after the third image. The second process verifies output hashes and that the first completed thumbnail was retained. Use `npm run release:prepare` on the configured Windows signing machine.

On a logged-in M4 with the [Mac prerequisites](macos-qualification.md), run `bash tools/qualify-mac.sh`. Optional environment variables `STUDIO_NAS_FIXTURE` and `STUDIO_VENDOR_CORPUS` select a small read-only folder and a vendor corpus. Add `--sign` only for release signing with the Developer ID Application identity and Keychain notary profile configured. This submits the DMG to Apple, staples the ticket and checks Gatekeeper. Keep credentials and machine logs local.

For native GPU feasibility install `wgpu==0.33.0` and NumPy in a separate Python environment. Run `python tools/gpu-probe.py sample.stl` with a binary STL. It measures twenty 1024-square offscreen draws including readback after warmup and checks stable output. This isolated raster test does not implement a production materials, lighting or path-tracing backend.
