# STLWarehouse Studio — Help

**From downloaded model to finished print.**

Use **Library** to keep local snapshots, **Build** for geometry, **Surface** for paint and textures, **Print** for preparation and **Studio** for images and publishing. Each workspace shares the same scene.

## Getting started

- Load a model with the folder icons in the top bar, or drag & drop a file
  onto the viewport. Supported: `.stl`, `.obj`, `.glb`, `.gltf`, `.3mf`.
- The **Build** sidebar is grouped into four sub-tabs — **Shape** (objects,
  primitives, transform, measure, cross section, recent files, project),
  **Edit** (boolean, split, cut, modify, text, extrude, lithophane, inflate,
  densify), **Generators** (parametric box/cap, threads) and **Print Prep**
  (hollow, nesting, supports, print bed, printability, batch ops).
- Click an object in the viewport or in the **Objects** list to select it.
  The selected object (amber highlight) is the target of every tool.
- Use the gizmo or the numeric fields to position it, then combine, split,
  extrude, emboss or repair it.
- Switch to **Studio** to style, light and export, or **Surface** to push a
  heightmap into the mesh.
- Undo and redo scene edits with `Ctrl+Z` / `Ctrl+Y` (25 steps).

## Studio workflows — 20 features

1. **Modifiers**. Add steps and create a variant. Select the variant and choose Edit selected variant to change its steps. Keep the hidden original for recalculation.
2. **Prepare for printing**. Select a model and run Print assistant. Read the bed fit, overhang and edge report before choosing an action.
3. **Library**. Save a scene with tags. On Windows, Index a model folder catalogs files in place and skips byte-identical duplicates. Search or favorite a card to find it later. Local storage belongs to this device. Use a project file for a portable copy.
4. **Multi-axis segmentation**. Compare balanced, fewest-part and least-overhang plans. Choose a cut order and hardware. The tool splits oversized axes in sequence. Check each resulting part for fit.
5. **Photography**. Choose a lighting and backdrop preset. Use the existing screenshot and turntable controls for the current view.
6. **Thickness**. Sample inward from face centers. Gray means no hit. Inspect thin regions manually, especially around open edges.
7. **Hardware**. Pick pins, magnets or screws in Multi-axis segmentation. Check the clearances with a test print.
8. **Surface mask**. Set the angle from the positive Y axis to paint upward-facing triangles on a new copy.
9. **Filament slots**. Enter up to 16 hex colors separated by spaces. Export palette 3MF groups faces by nearest color. Keep the groups aligned and assign filaments in the slicer. The groups can be open surfaces.
10. **Repair center**. Weld nearby vertices, fill holes with Balanced or use Rebuild for voxel reconstruction. Each creates a copy.
11. **SVG relief**. Select a vector file containing filled paths and enter the extrusion size in millimeters.
12. **Texture layers**. Add Ridges or Crosshatch to a modifier recipe. Dense geometry gives finer detail.
13. **Recipes**. Save a step list locally and load it on a second model. Saving again replaces the local preset.
14. **Assembly**. Include your assembly notes in Publish. The archive contains an exploded image and numbered part list.
15. **Printer and material**. Store build volume, clearance, angle, wall threshold, nozzle, layer height, density and cost with Save profile. Print a calibration cube and enter its measured side to compensate a selected copy.
16. **Path tracing**. Set a sample count and export an isometric PNG. It uses a dedicated lighting rig. More samples reduce noise.
17. **Drainage**. Create a drained shell and check the holes using Cross section. Check for sealed cavities before printing.
18. **Comparison**. Ctrl-select two objects. Compare measures the active surface against the other mesh at triangle centers in their current positions.
19. **Slicer handoff**. Choose a slicer installed in the default Windows location. For other installations, export 3MF and open it manually.
20. **Publishing**. Show the parts to include, enter your license and instructions and create the ZIP. It contains printable files, metadata, listing photos and optional video.

## Windows processing and file compatibility

- Open multi-file 3MF assemblies in the desktop app. Studio reads component files packaged inside the archive. Keep the original slicer project for printer-specific settings, supports and material assignments. After export, confirm the dimensions, bed position and filament assignments in the slicer.
- Use closed, outward-facing solids for Boolean, segmentation and shell tools. Repair open edges before retrying a failed operation. Keep a project copy before changing topology. Newly generated faces can lose paint and UV coordinates.
- Wall and comparison views sample triangle centers. Comparison measures from the active part to the reference. Swap selections to check the other direction. Narrow defects between samples can be missed.
- Save a project for a portable copy. A second save can reuse compressed geometry in memory. Every saved project still contains its own data. Recovery keeps the two most recent completed autosaves.
- Video export can stream frames to a local FFmpeg installation with the libx264 encoder. Studio checks its own directory, Program Files/ffmpeg/bin and the local WinGet links directory. If it finds no executable, it uses the bundled WebAssembly encoder.

## Build

### Objects
- Multi-object scene with clone, delete and rename. The object list (scene
  tree) shows every top-level object; clicking a row selects it.
- Each row has per-object controls: a **color swatch** that overrides the
  material for that object (undoable), an **eye** to hide/show it, and a
  **lock** that blocks viewport picking so the object cannot be grabbed by
  accident (locked objects stay selectable from the list).

### Add shape
- Ten parametric primitives: cube, sphere, cylinder, cone, torus, capsule,
  icosphere, torus knot, plane and helix tube.
- The **Quality** slider sets the tessellation (segments) of the new shape —
  higher is smoother but heavier.

### Transform
- Move / rotate / scale gizmo (three.js TransformControls) or type exact
  values in the numeric fields and press **Apply numbers**.
- **Reset** returns the object to identity transform.

### Boolean
- Combines the selected object with a second object via `three-bvh-csg`:
  **Join** (union), **Subtract** (cut), **Intersect** (keep overlap).
- Objects are baked to world space first, so groups and multi-mesh models
  work. Keep at least two objects in the scene.

### Split
- Cuts the selected mesh with a horizontal (XZ), frontal (XY) or side (YZ)
  plane. The offset slides the plane across the model's bounds; **Keep**
  chooses both parts, upper or lower.

### Cut
- The advanced cut toolbox — eight cut types on the selected object:
  - **Planar** — one plane with axis, tilt angle and offset (same as Split,
    but the base for connectors and the recommended cut).
  - **Grid** — the model is sliced into 2–12 parallel slabs; *stagger*
    offsets alternate slices so edges interlock.
  - **Radial** — pie sectors around the chosen axis (2–12 sectors).
  - **Regional** — extracts a box region (size + offset) as one piece and
    keeps the remainder as the other.
  - **Conic** — splits the model with a cone volume.
  - **Wormhole** — drills a cylindrical hole through the model.
  - **Flexi** — a wavy (sinusoidal) cut surface: amplitude and wave count
    are configurable. Great for flexible hinges.
  - **Puzzle** — a jigsaw-style interlocking profile with tabs and waists.
- **Connectors** add alignment hardware across a planar cut:
  - **Dowel pins** — a chamfered peg printed on one piece and a matching
    socket (with clearance) on the other.
  - **Magnet sinks** — paired recesses sized for round magnets.
  - **Frame screws** — a clearance channel in one piece and a self-tapping
    pilot hole in the other.
  - Size, clearance, chamfer and count are all relative to the model, so
    they scale with any model size. Connector points are sampled inside the
    cut cross-section and spread apart automatically.
- **Recommended cut** searches candidate planes (the three axes plus the
  model's dominant overhang directions) and picks the plane that minimizes
  the total *support area* of the two printed pieces — each piece may be
  flipped to its best orientation. The result is a "roof-like" cut that
  needs little or no support material instead of printing the model as one
  piece. The status line reports the support-area reduction in percent.

### Intelligent Cut
- Automated cut planning (Print Prep tab). Two strategies:
  - **Minimize supports** — searches for the cut plane that minimizes the total
    support area of the two printed pieces (the same analysis as Recommended
    cut), then cuts with optional connectors. Ideal for tall models that would
    otherwise need a lot of support material.
  - **Fit to bed** — plans parallel cut planes so every piece fits the printer's
    build volume (width × depth × height). The worst-overflow axis is chosen
    automatically (or pick one manually), the model is sliced into equal slabs,
    and connectors are placed at every interface. If the model still overflows
    another axis after the cut, a warning is shown.
- Uses the same connector options as the Cut panel (dowel pins, magnet sinks,
  frame screws; size / clearance / chamfer / count are % of the model).
- **Preview plan** shows the planned cut(s) and a fit report without changing
  anything; **Apply cut** performs it (undoable). The **Intelligent cut…**
  button on the Cut panel jumps straight here.

### Lithophane
- Turns a photo into a backlit plate: pixel brightness maps to plate
  thickness (dark = thick = opaque, bright = thin = translucent), so the
  image appears when a light shines through from behind.
- Parameters: plate **width** in mm (height follows the aspect ratio),
  **min/max thickness**, **curvature** X/Y (gentle cylindrical bend),
  **border** frame width, **invert**, **keychain hole** and sampling
  **resolution**.
- Print in white filament at 0.1–0.2 mm layers for the best light diffusion.
- **On a model surface:** instead of a standalone plate, the same image can
  be projected as relief onto the **selected model's surface** — dark pixels
  raise the surface (same convention as the plate). Choose a **projection**
  (front / top / side planar, or cylindrical / spherical for curved objects)
  and a **relief depth** as % of the model size, then **Apply to selected
  model**. The mesh is subdivided first so fine detail lands on vertices;
  the result is undoable.
- **Place it by hand:** click **Place on model…** to put a rectangle gizmo on
  the selected model. **Drag the rectangle** to move it over the area you
  want, and **drag the four corner handles** to resize it. The model's surface
  deforms live as a preview of the relief inside that region. The relief depth
  slider and **Invert image** keep updating the preview while you position it.
  **Apply placement** commits it as one undoable step; **Cancel** restores the
  model. Interactive placement uses the Front / Top / Side projections (a flat
  rectangle has no cylindrical/spherical form — use "Apply to selected model"
  for those).

### Extrude
- Enable **Click a face to extrude** and click a face in the viewport to
  pull it out as a prism solid by the given distance.
- **Extrude from image** loads an image as a heightmap and **Build relief
  solid** creates a watertight solid whose height follows the image.

### Text
- **Add 3D text** creates a text object from the field.
- **Emboss / deboss text** projects the text onto the selected mesh as a
  heightmap: emboss raises it, deboss engraves it. Depth and direction
  (top / front / side) are configurable.

### Measure
- **Distance** mode: click two points for the straight-line distance.
  **Angle** mode: click three points for the angle at the middle point.
  Labels float on the model; **Clear marks** removes them.

### Modify
- **Smooth** runs Taubin smoothing (volume-preserving) for the given
  iterations.
- **Repair** welds duplicate vertices and removes degenerate triangles and
  unused vertices — fixes most non-manifold meshes.
- **Inspect** reports triangle/vertex counts and boundary / non-manifold
  edges.
- **Simplify / Optimize** (meshoptimizer WASM kernel): quadric edge-collapse
  decimation to a triangle-budget percentage, plus vertex compaction and
  GPU vertex-cache reordering. Far faster and higher quality than the
  Texture-section decimator on large scans. Simplification is error-bounded:
  if the mesh is already at its quality floor, nothing changes (that is the
  simplifier protecting the shape, not a failure).

### Hollow
- Shells the selected solid to a uniform **wall thickness** (as % of the
  model's size, so it scales with any model): the surface is offset inward
  and the inner cavity is subtracted, leaving a hollow shell. Saves material
  and print time.
- **Drain holes** pierce the bottom wall so liquid resin drains out instead
  of curing as a trapped suction cup — essential for resin prints. Hole
  count and radius are configurable; holes are placed on the bottom wall
  automatically and spread apart.
- The result replaces the selected object and is **undoable**.
- Notes: tight inner corners with a radius smaller than the wall thickness
  shell approximately (lower the thickness if the result looks wrong); very
  dense meshes are slow — decimate first.

### Nest / Layout
- Auto-arranges **every part** in the scene on a print plate so they sit flat,
  side by side, ready to slice — like a slicer's auto-arrange, but as a normal
  undoable scene edit.
- Each part's footprint is projected onto the plate, parts are packed with a
  **part spacing** gap between neighbours and a **border margin** around the
  plate edge, then dropped onto the bed so their lowest point rests on the
  plate surface.
- **Auto-fit plate** sizes the plate to snugly fit all parts (with a little
  margin) so you never have to guess a bed size; turn it off to set the plate
  **width** and **depth** by hand.
- **Allow 90° rotation** lets the packer turn a part a quarter-turn when that
  makes it fit better; turn it off to keep every part's original facing.
- **Next layout** re-packs the same parts in a different order — click
  repeatedly to cycle through arrangements until one suits your printer.
- Notes: packing is a simple, robust shelf algorithm — it never overlaps parts
  and always produces a valid layout, at the cost of some unused plate area
  versus a perfect nesting. Parts that can't fit are reported as overflow.

### Supports
- Adds **tapered support pillars** under the selected model's steep overhangs,
  so the slicer has material to print into beneath downward-facing ceilings.
- **Support angle**: overhangs *steeper* than this angle get a pillar. Lower =
  more supports (even gentle overhangs); higher = fewer (only near-horizontal
  ceilings). Matches the slicer convention (0° = vertical wall, 90° = flat
  ceiling); 45° is a good default.
- **Pillar spacing** and **Pillar size** (both % of model size) control how many
  pillars there are and how thick each one is — denser/bigger holds heavier
  overhangs but uses more material and is harder to remove.
- Pillars are de-duplicated on a grid so they spread evenly, and very short ones
  (overhangs near the bed) are skipped.
- The result is a **separate "Supports" object** — the model itself is not
  modified, so you can inspect, move, or delete the supports independently.
  **Undoable**.
- Notes: pillars drop straight down from each overhang, so where model material
  sits directly beneath an overhang a pillar may intersect it (rare for genuine
  cantilevers, which have air below). Very dense meshes are slow — decimate
  first.

### Inflate / Deflate
- **Grows or shrinks** the selected model's surface by a uniform offset — the
  classic way to add a **clearance fit** (inflate a peg so it fits a hole), a
  **press fit** (deflate), or pad a **shroud / grip**.
- **Amount** (% of model size): **positive inflates**, **negative deflates**.
  ~2% is a typical clearance offset. The offset scales with the part, so it
  behaves the same on small and large models.
- The result **replaces the model** (same name, still selected) in one
  **undoable** step.
- Notes: the offset moves each vertex along its surface normal. Smooth and
  organic shapes inflate exactly; **sharp corners under-inflate** (a cube's
  faces end up only ~58% of the requested offset out, because corner normals are
  diagonal) and concave regions tighter than the offset self-intersect — keep
  the amount small relative to the part's features. The mesh must have outward
  normals; UVs are not preserved.

### Densify
- **Raises the mesh's triangle density** by subdivision — the opposite of
  Simplify/decimate. Useful before export, or to give displacement/emboss
  detail more vertices to land on.
- **Subdivision levels**: each level splits every triangle into **4** (1 → 4 →
  16 → 64× triangles). Level 1 is a good starting point; higher levels grow the
  mesh fast, so use them only on small models.
- The result **replaces the model** (same name, still selected) in one
  **undoable** step.
- Notes: midpoint subdivision slightly smooths sharp features (it doesn't
  preserve creases) and UVs are not preserved. A vertex cap stops the subdivision
  early on already-dense meshes rather than exhausting memory — the status line
  reports the actual triangle count.

### Parametric box
- **Builds a printable open-top storage box** (and an optional matching lid)
  from scratch — no imported model needed. The box is a solid block with a
  cavity subtracted, leaving uniform side walls and a floor, open at the top.
- **Width / Depth / Height**: the box's outer dimensions in scene units.
- **Wall thickness**: the side-wall and floor thickness. Must be smaller than
  half the smallest footprint side and smaller than the height.
- **Lid clearance**: the total fit gap between the lid's raised lip and the box
  opening. Increase for a loose slip-fit lid, set 0 for a tight press fit.
- **Include matching lid**: also builds a flat plate with a raised rectangular
  lip that drops into the box opening. The lid is placed beside the box so both
  are printable together.
- Everything is added as separate objects in one **undoable** step; the box sits
  on the bed (base at y = 0) at the origin.
- Notes: v1 has sharp corners (no fillet) and the lip is a simple friction fit —
  tune the clearance for your printer.

### Parametric cap
- **Builds a cylindrical cap** from scratch — a closed top with a side wall and
  an open bottom (a cup / knob shape). Fits over a cylindrical neck, or works as
  a foot, knob, or protective cap.
- **Diameter / Height**: the cap's outer dimensions in scene units.
- **Wall thickness**: the cylindrical side-wall thickness (must be smaller than
  half the diameter).
- **Top thickness**: the closed-top thickness (must be smaller than the height).
- The cap is added as a new object in one **undoable** step; it sits on the bed
  (base at y = 0) at the origin.

### Cross section
- A clipping plane slices the scene open so you can inspect interiors —
  walls, cavities, infill — without touching the geometry.
- Pick the **axis** (X side / Y top / Z front) and drag the **position**
  slider to sweep the cut through the model. The print bed is never clipped.

### Recent files
- Models you opened or dropped recently, kept across sessions (stored
  locally). Click a row to open it again; **Clear list** empties it.

### Project
- **Save .swh** writes the entire scene — geometry, transforms, per-object
  colors, visibility and locks — as one project file. **Open .swh** replaces
  the scene with a project file (undoable).
- **Autosave** (desktop app) snapshots the scene every 2 minutes and restores
  it automatically on the next startup.

### Threads
- Real ISO 60° metric coarse threads, **M3–M24**, built as helical sweeps —
  not cosmetic textures. **Bolt** = external thread; **Nut** = internal
  thread tube with fit class (tight / normal / loose).
- Threads are generated at true millimetre size using the panel's **scene
  scale** (mm per unit) — they are *not* normalized, so they match your bed
  settings.
- **Fit info** shows the basic ISO dimensions (major / pitch / minor) and the
  resulting pitch and radial clearance for the chosen fit class — planning
  figures, not gauge tolerances.

### Print bed
- Draws a real printer bed (Ender 3, Prusa MK4, Bambu X1C, Voron 2.4,
  Prusa XL, or custom) under the scene, sized through the **scene scale**
  (mm per unit), with plate-coverage utilization.
- **Drop selected to bed** seats the selected object flat on the bed and
  reports whether it fits with margins.
- The bed is a visual aid only: never selected, never clipped, never
  exported, never saved into projects.

### Printability
- Analyses the selected object or the whole scene: bed fit, overhang /
  support load, mesh health (manifold / boundary / non-manifold edges),
  stability (center of mass vs footprint), plus rough mass, filament length
  and print-time estimates.
- The report renders in the panel and exports as Markdown.

### Batch ops
- Runs an operation on **every object** in one undoable step, with a progress
  overlay, cancel, and a per-object triangle report: drop all to bed, reset
  all transforms, simplify all, or optimize all (meshoptimizer).
- Distinct from the Render-section **Batch folder** panel, which exports
  files for a folder of models.

## Studio

### Material
- Modes: `Original` (authored colors/textures), `PBR`, `Parts`, `Wireframe`,
  `Blueprint`.
- 25 grouped PBR presets (plastics, paints, metals, woods, filaments,
  stones) plus a custom preset with your own colors, roughness and
  metalness.

### Lighting
- 11 bundled HDR environment presets, or load a custom environment image.
- **Env map intensity** and **Orientation** tune the lighting; **Tone
  mapping** picks the filmic curve (AgX, Neutral, ACES, Reinhard, Linear)
  and **Exposure** the camera exposure.
- **GTAO** adds ambient occlusion (radius/strength), **Ground shadow** adds
  a soft shadow catcher.

### Background
- Flat color, radial gradient, or image with cover / contain / stretch fit.

### Export
- **Export 3MF** writes the whole scene as a 3MF package: true millimetre
  units (the scene scale is baked into the vertices), per-object colors as
  display materials, one object per scene entry. The print bed and helpers
  are excluded.
- **Selected → STL** writes only the selected object as binary STL.
- **Screenshot** saves a supersampled PNG (1x/2x/4x).
- **Create 360** renders a turntable MP4 (duration, fps, resolution are
  configurable). Studio uses a local FFmpeg executable when available and
  falls back to the bundled WebAssembly encoder when no executable is found.

### View presets
- Save / load / delete the full render configuration (material, lighting,
  background, camera) as JSON.

### Batch folder
- Load a folder of models and run *create image* and/or *create 360* on
  every model, with progress and cancellation. Each new run creates a
  subfolder under `Studio renders/` in the selected source folder.

## Surface

Displacement pipeline: a heightmap is projected onto the
mesh, vertices are displaced along their normals, and the mesh is
subdivided so the detail lands on geometry. Export writes binary STL.

### Intelligent Paint
- Paint regions of the model by clicking — no unwrapping or face selection
  needed. Turn on **Paint mode**, pick a color, and click the model. The fill
  understands the shape intelligently:
  - **Smart fill (autopaint)** grows a crease-bounded patch, bridges coplanar
    faces across thin seams, and snaps to the whole part when the patch already
    covers most of it.
  - **Smooth fill** is the baseline crease-bounded flood fill (normal similarity).
  - **Fill part** fills the entire connected component under the cursor.
  - **Brush / Eraser** paint (or reset) a circular region around the click.
- Studio stores face paint as vertex colors. Save a **.swh** project to keep
  editable paint or use **3MF** for color interchange. Check colors in the
  receiving app. STL export carries geometry only. Every click is one
  undoable step. **Clear paint** removes all paint from the selected object and
  restores its normal material.

- **Source:** 23 procedural patterns (waves, bricks, honeycomb, voronoi,
  wood grain, marble, circuit, …), a custom image, or text.
- **Projection:** planar XY/XZ/YZ, triplanar blend, cylindrical, spherical
  or top-down stamp, with scale (repeat) and U/V offset.
- **Displacement:** amplitude sets the depth; symmetric mode displaces
  ±half amplitude around the surface.
- **Density:** midpoint subdivision targets a maximum edge length so fine
  detail resolves; optional QEM decimation reduces the result afterwards.
- **Preview** applies the displacement live (undoable); **Cancel preview**
  reverts; **Export STL** writes the displaced mesh.

## Editing and productivity tools

### 1. Multi-select
- `Ctrl+click` (or `Cmd+click`) an object in the viewport **or** in the
  Objects list to add/remove it from the selection. Every selected object
  gets its own amber box. Most tools (align, distribute, delete, duplicate,
  export) then act on the whole selection in one undoable step.

### 2. Align & distribute
- Lines up two or more selected objects on world-space bounding boxes:
  left/mid/right, bottom/mid/top, front/mid/back on each axis. Reference is
  the selection's combined box, or the world origin (checkbox).
- **Distribute X / Z** spreads 3+ objects evenly (first and last stay put).
- **Center selection on origin** centers the combined box at X/Z = 0.

### 3. Mirror
- Mirrors the selected object's geometry across an axis-aligned plane
  (through the object center or the world origin). **Mirror in place** flips
  it; **Mirror as copy** keeps the original and adds a mirrored duplicate.
  Triangle winding and normals are fixed automatically.

### 4. Array
- Generates **linear** (step vector), **radial** (ring around an axis, with
  sweep angle and radius) or **stacked** (vertical column) patterns of
  copies. The original is never modified; copies are added in one undoable
  step.

### 5. Exploded view
- Slides every object outward from the scene center so an assembly can be
  inspected. The **Spread** slider is live and non-destructive — drag back
  to 0 (or press **Reassemble**) to put everything back.

### 6. Capped section
- A **real** cut, unlike the visual clipping slider: slices the selected
  object with a plane (axis + 0–1 position + keep side) and caps the opening
  via CSG. The result is added as a new, watertight-ish object.

### 7. Auto-repair
- One-click mesh doctor in the Modify panel: welds duplicate vertices,
  removes degenerate triangles and fills boundary edge loops with a centroid
  fan. Reports how many vertices/triangles/holes were fixed. Undoable.

### 8. Voxel remesh
- Rebuilds the selected object as a **watertight** voxel surface (column
  ray-parity voxelization → boundary faces → weld → Laplacian smooth).
  Fixes self-intersections, duplicate faces and messy scans. The resolution
  slider trades detail for triangle count. Undoable.

### 9. Heightmap terrain
- Procedural terrain from seeded value-noise heightmaps — **fBm, ridged,
  terraced, waves, craters or dunes** — turned into watertight solids (top
  surface + skirt walls + base). Resolution, seed, size, height and octave
  count are all configurable; **New seed** rerolls.

### 10. Fits calculator
- Practical FDM pin/hole fits: recommends **hole and pin diameters** and the
  resulting clearance for **sliding, close, press and snap** joints at a
  nominal diameter, with optional per-side adjustments. Planning figures for
  printable joints.

### 11. Auto-orient
- Scores candidate orientations (clustered face normals) by overhang area,
  bed contact and height, then **rotates the selected object** onto the best
  one. Shows the candidate table so you can see why. Undoable.

### 12. Raft & brim
- Builds real adhesion geometry sized in millimetres: a **raft** (a slab
  under the object's footprint with a margin) or a **brim** (a thin ring
  around the footprint). Added as separate objects; **Remove last** undoes
  the most recent one.

### 13. Multi-format export
- The Export panel now also writes **OBJ** (text), **PLY** (binary) and
  **GLB** (binary glTF with materials) for the selected object — or the
  whole scene for GLB — alongside the existing 3MF / STL / PNG / MP4.

### 14. X-ray
- Display toggle: makes every object translucent so interior geometry,
  cavities and infill are visible without a clipping plane.

### 15. Wireframe overlay
- Display toggle: draws a wireframe twin over each mesh to reveal the
  triangle layout. Non-pickable, so selection still hits the solid.

### 16. Overhang heatmap
- Display toggle: colors the selected object's faces by overhang severity
  (green = safe, yellow = borderline, red = needs support) using the same
  threshold as the printability report. Fully reversible.

### 17. Camera views & bookmarks
- One-click **front / back / left / right / top / bottom / iso** presets and
  **Fit to scene**. Toggle **orthographic** projection. Save the current
  camera as a named **bookmark** and restore or delete it later.

### 18. Object search & reorder
- The Objects panel has a **search** box that filters the list by name as
  you type, and **Up / Down** buttons that reorder the selected object in
  the scene tree.

### 19. Snap to grid
- Transform panel toggle: snaps the gizmo's translation to a grid step so
  parts line up cleanly. The step size is configurable.

### 20. Productivity trio — context menu, command palette, history timeline
- **Right-click** an object in the viewport for a context menu: duplicate,
  mirror X/Y/Z, drop to bed, hide/show, lock/unlock, delete.
- **Ctrl+K** (or the command icon) opens the **command palette** — type to
  find and run any view, shape, edit, print-prep, display or export action.
- The **history timeline** (clock icon) lists every undoable step; click a
  row to rewind the scene to the state right after that step.

### 21. Batch render — a whole folder at once
- Point the **Batch folder** panel at a directory of models and render every
  one in a single run: a supersampled **PNG** image and/or a **360° turntable
  MP4** per model. Use **Recent batches** to check progress. Choose **Resume
  unfinished models** or **Retry failed models** with the same folder,
  output choices, and preset to continue in the same output directory.

## Keyboard shortcuts

- `Ctrl+Z` — undo
- `Ctrl+Y` or `Ctrl+Shift+Z` — redo
- `Del` — delete selected object
- `Ctrl+K` — command palette
- `Ctrl+click` — add/remove object from the selection
- `Right-click` — object context menu
- `F1` — open this help

## File formats

- **Read:** STL (binary + ASCII), OBJ, GLB/glTF, 3MF.
- **Write:** binary STL (texture export), OBJ, PLY, GLB, 3MF, PNG
  screenshots, MP4 turntable, and `.swh` project files.
- 3MF keeps authored colors in `Original` mode; GLB/glTF keep embedded
  textures and materials.

## Tips

- Boolean and split need the selected object to be a single mesh — run
  **Repair** first if a model misbehaves.
- Very high subdivision settings can produce millions of triangles; watch
  the density info line and raise the target edge length if needed.
- The amber highlight in the object list and the 3D box always mark the
  current selection.