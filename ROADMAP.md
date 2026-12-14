# STLWarehouse Studio | Next 20 improvements

Feature review of the Windows 0.2.1 candidate, December 2026. These are recommendations for future releases. The numbering gives the suggested implementation order within each group.

See the [0.3 implementation record](IMPLEMENTATION.md) and [0.4 cross-platform checklist](docs/production.md) before picking up a task. The original acceptance cases below remain the targets.

## Where the product stands

A user can find a local mesh, repair it, create a printable variant, cut it to fit, assign colors, render it and publish the result. The biggest uncertainty is what survives each transition. A model can keep its dimensions yet land on the edge of a plate. A valid assembly can lose vendor settings. A successful Boolean can replace painted triangles. The first milestone should make those changes visible before the user commits to them.

## First milestone | Trust the exported file

| Rank | Enhancement | Test of completion |
| --- | --- | --- |
| 1 | Reopen and verify exports | Inspect the staged STL or 3MF before replacement. Compare physical dimensions, part count, volume for closed solids and connectivity against the selected scene. Flag a 10x scale change and a disconnected box. Keep the prior file intact on failure. |
| 2 | Slicer-aware plate preview | Show bed origin, excluded regions, contact and margins for the selected profile. Offer center and drop as reversible actions. Preserve assembly spacing and report an out-of-bounds corner on a round bed. |
| 3 | 3MF compatibility report | List imported geometry, component instances, colors, paint, filament mapping and unsupported vendor data. Preserve compatible metadata on unchanged objects and flag losses before export. Test one painted file per supported slicer. |
| 4 | Locate print issues in 3D | Make each diagnostic select and frame affected faces. After a repair, rerun the check and show resolved, remaining and new findings. |
| 5 | Protect surface work during edits | Transfer UVs and face colors by correspondence after a cut or simplification. Highlight ambiguous areas and new surfaces, let the user choose their material and verify undo restores the original. |

Start with a versioned test corpus and a shared Rust comparison report for the first three items. Use the same report in the editor, unattended batch runs and release tests.

## Second milestone | Make revisions predictable

| Rank | Enhancement | Test of completion |
| --- | --- | --- |
| 6 | Named project checkpoints | Save milestone versions with shared geometry storage. Compare dimensions, transforms, materials and recipes across two versions, then restore either after reopening. |
| 7 | Linked sources and variant updates | Detect a replaced source by content hash. Preview dependent variants and regenerate selected ones. Preserve the last valid result if a step fails. |
| 8 | Editable dimensions and constraints | Bind a dimension to two faces or a generator parameter. Change a box width while keeping its wall and lid clearance fixed. Identify conflicting constraints. |
| 9 | Assembly mates and interference checks | Align parts by plane, axis or hole. Report overlap volume and show collisions while a hinged assembly moves through a specified range. |
| 10 | Repeatable region selections | Save named selections by connected shell, seam or curvature. Reuse one for paint, texture and thickness checks. Mark it stale if topology changes invalidate it. |

Use stable object and feature identifiers for checkpoints, references and selections. Retain a migration test for existing standalone projects.

## Third milestone | Reduce failed prints

| Rank | Enhancement | Test of completion |
| --- | --- | --- |
| 11 | Joint calibration coupons | Generate a labeled set of pin, socket and magnet clearances. Save the chosen fit by material, printer and orientation and apply it to new segmentation plans. |
| 12 | Detail-aware seam planning | Score cuts by visible detail, joint area, hardware clearance and part fit. Show the tradeoffs between three plans and honor painted keep-out regions. |
| 13 | Sealed cavity analysis | Label connected voids in a hollow model, estimate trapped volume and suggest drain and vent sites. Verify that each cavity has a path out after cutting. |
| 14 | Paintable support controls | Add required and forbidden support areas and preview contact scars. Verify the generated supports reach the plate and respect excluded faces. |
| 15 | Multi-plate planning | Distribute a quantity of parts across plates with material and clearance constraints. Lock placements, repack the rest and export numbered plates with an inventory check. |
| 16 | Read-only slice inspection | Import a slicer's toolpath, scrub layers and flag missing thin features or travel outside the bed. Keep preview independent of printer control. |
| 17 | Calibrated job quotes | Combine sliced time, material, supports, waste and machine rates. Compare estimates with actual jobs and show an uncertainty range for each printer. |

Use the existing printer and material profile as a starting point. Ship joint and cavity checks with measured physical examples before describing defaults as reliable fits.

## Fourth milestone | Scale a catalog

| Rank | Enhancement | Test of completion |
| --- | --- | --- |
| 18 | Incremental library monitoring | Watch chosen folders, detect moves, inspect archives on demand and group near matches across rotation or remeshing. Preserve tags after moves and require review before merging records. |
| 19 | Restartable production queue | Persist jobs, input hashes, settings and output checksums. Force a shutdown halfway through a run, then resume only unfinished or changed work within a memory budget. |
| 20 | Reusable product shot lists | Save camera framing, lighting, background, output sizes and naming as a template. Apply it to ten differently sized models and produce matched views, thumbnails and a turntable for each without clipping. |

For release planning, measure export mismatches, successful revision restores, first-fit test prints and completed batch outputs. Keep measurements local unless the user explicitly chooses to share them.
