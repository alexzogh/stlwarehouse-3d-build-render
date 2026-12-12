// ---------------------------------------------------------------------------
// Help system: master help modal (renders HELP.md) + per-feature "?" tooltips.
// Dots are injected at runtime from the maps below so index.html stays clean.
// ---------------------------------------------------------------------------
import helpMd from '../../HELP.md?raw';

// key: [title, body] — tooltip-sized explanations.
const HELP = {
  // Viewport
  'panel-viewport': ['Viewport', 'Shared 3D view for all sections. Drag to orbit, wheel to zoom, right-drag to pan.'],
  'viewport-rotate': ['Auto-rotate', 'Slowly spins the model so you can inspect it from every side.'],

  // Build — Objects
  'panel-objects': ['Objects', 'Every top-level object in the scene. The selected object (amber) is the target of all tools. Ctrl+click a row (or in the viewport) to add/remove it from the selection — most tools then act on the whole selection. The search box filters by name, and Up/Down reorder the selected object in the tree. Each row has per-object controls: a color swatch (overrides the material for that object), an eye (hide/show) and a lock (blocks viewport picking so the object cannot be grabbed by accident). Right-click an object in the viewport for a context menu (duplicate, mirror, drop to bed, hide, lock, delete).'],
  'object-clone': ['Clone', 'Duplicates the selected object and selects the copy.'],
  'object-delete': ['Delete', 'Removes the selected object. Same as the Del key. Undoable.'],
  'object-rename': ['Rename', 'Sets a custom name for the selected object, shown in the object list.'],

  // Build — Add shape
  'panel-add-shape': ['Add shape', 'Adds parametric solids to the scene. Each new shape is selectable and transformable.'],
  'primitive-type': ['Primitive', 'Which parametric solid to add: 10 shapes from cube to helix tube.'],
  'primitive-quality': ['Quality', 'Tessellation (segments) of the new shape. Higher = smoother surface, more triangles.'],
  'add-primitive': ['Add shape', 'Creates the selected primitive at the scene origin and selects it.'],

  // Build — Transform
  'panel-transform': ['Transform', 'Move, rotate or scale the selected object with the gizmo or exact numbers.'],
  'tf-pos': ['Position', 'Exact X/Y/Z position in model units. Type a value and press Apply numbers.'],
  'tf-rot': ['Rotation', 'Exact rotation around X/Y/Z in degrees.'],
  'tf-scale': ['Scale', 'Uniform scale factor; 1 = original size.'],
  'apply-transform': ['Apply numbers', 'Commits the typed position/rotation/scale values to the selected object.'],
  'reset-transform': ['Reset', 'Returns the selected object to identity (no offset, no rotation, scale 1).'],

  // Build — Boolean
  'panel-boolean': ['Boolean', 'CSG operations between the selected object and a second object (three-bvh-csg).'],
  'boolean-with': ['With object', 'The second operand. The selected object is the first operand.'],
  'bool-union': ['Join', 'Fuses both solids into a single mesh (union).'],
  'bool-subtract': ['Subtract', 'Cuts the second object out of the selected one.'],
  'bool-intersect': ['Intersect', 'Keeps only the volume shared by both objects.'],

  // Build — Split
  'panel-split': ['Split', 'Cuts the selected mesh with a plane and keeps the chosen half.'],
  'split-plane': ['Plane', 'Cut orientation: horizontal (XZ), frontal (XY) or side (YZ).'],
  'split-offset': ['Offset', 'Slides the cutting plane across the model bounds (-1 to 1).'],
  'split-side': ['Keep', 'Which part survives: both, upper or lower.'],
  'split-run': ['Split object', 'Cuts the selected mesh at the configured plane. Undoable.'],

  // Build — Cut
  'panel-cut': ['Cut', 'Advanced cuts beyond Split: grid slices, radial sectors, regional boxes, conic, wormhole drills, wavy flexi and puzzle joints — plus alignment connectors.'],
  'cut-type': ['Cut type', 'Planar = single plane; Grid = parallel slices; Radial = pie sectors; Regional = extract a box; Conic = cone split; Wormhole = drill a hole; Flexi = wavy joint; Puzzle = jigsaw joint.'],
  'cut-axis': ['Axis', 'Primary direction of the cut (Y = horizontal cut plane, like splitting a print layer).'],
  'cut-angle': ['Tilt angle', 'Rotates the cut plane around X (degrees) for angled planar cuts.'],
  'cut-offset': ['Plane offset', 'Slides the cut plane across the model (-1 to 1 of half the diagonal).'],
  'cut-count': ['Slice count', 'Number of parallel slices for a grid cut (2–12).'],
  'cut-stagger': ['Stagger', 'Offsets alternate slices slightly so the edges interlock like a puzzle.'],
  'cut-sectors': ['Sector count', 'Number of pie sectors for a radial cut (2–12).'],
  'cut-box': ['Box size', 'Size of the regional extraction box as a fraction of the model diagonal.'],
  'cut-off': ['Box offset', 'Moves the regional box away from the model center.'],
  'cut-cone': ['Cone size', 'Radius and height of the conic cutting volume.'],
  'cut-hole': ['Hole size', 'Radius of the wormhole drill and its offset from the model center.'],
  'cut-wave': ['Wave shape', 'Amplitude and count of the wavy (flexi) or jigsaw (puzzle) cut profile.'],
  'cut-connector': ['Connector', 'Adds alignment hardware across the cut: dowel pins (printed pegs + sockets), magnet sinks (recesses for round magnets) or frame screws (clearance channel + pilot hole).'],
  'cut-conn-size': ['Connector size', 'Diameter of the connector as % of the model diagonal.'],
  'cut-conn-clearance': ['Clearance', 'Extra gap around the connector so the parts fit without forcing.'],
  'cut-conn-chamfer': ['Chamfer', 'Lead-in bevel so connectors slide in easily.'],
  'cut-conn-count': ['Connector count', 'How many connectors are placed on the cut interface.'],
  'cut-run': ['Cut object', 'Cuts the selected object with the chosen type and connectors. Undoable.'],
  'cut-recommended': ['Recommended cut', 'Searches cut planes (axis-aligned plus the dominant overhang directions) and picks the one minimizing the total support area of both printed pieces — roof-like cuts that need little or no support material.'],
  'cut-to-intelligent': ['Intelligent cut…', 'Jumps to the Intelligent Cut panel (Print Prep tab) for automated cut planning.'],

  // Build — Intelligent Cut (Print Prep)
  'panel-intelligent-cut': ['Intelligent Cut', 'Automatic cut planning for the selected object. "Minimize supports" finds the cut plane that leastens the support material needed to print the pieces; "Fit to bed" slices the model so every piece fits the printer’s build volume. Both use the same connectors as the Cut panel.'],
  'icut-strategy': ['Strategy', 'Minimize supports = find the cut that reduces support material. Fit to bed = slice into pieces that fit the build volume.'],
  'icut-overhang': ['Overhang threshold', 'Faces steeper than this angle count as needing support. Used by the minimize-supports search.'],
  'icut-samples': ['Plane samples', 'How many candidate cut planes are tested per axis. More = better result, slower.'],
  'icut-axis': ['Cut axis', 'Which direction to slice for fit-to-bed. Auto picks the axis that overflows the build volume the most.'],
  'icut-bed': ['Bed size', 'The printer’s build volume (width × depth × height in mm). Read from the Print bed panel when it is enabled, otherwise from these fields.'],
  'icut-connector': ['Connector', 'Adds alignment hardware across every cut interface: dowel pins, magnet sinks or frame screws. Same options as the Cut panel.'],
  'icut-conn-size': ['Connector size', 'Diameter of the connector as % of the model diagonal.'],
  'icut-conn-clearance': ['Clearance', 'Extra gap around the connector so the parts fit without forcing.'],
  'icut-conn-chamfer': ['Chamfer', 'Lead-in bevel so connectors slide in easily.'],
  'icut-conn-count': ['Connector count', 'How many connectors are placed on each cut interface.'],
  'icut-preview': ['Preview plan', 'Shows the planned cut(s) and a fit report without modifying the model.'],
  'icut-run': ['Apply cut', 'Performs the planned cut and replaces the object with the pieces. Undoable.'],

  // Build — Lithophane
  'panel-lithophane': ['Lithophane', 'Turns a photo into a backlit plate: thickness follows brightness, so the image appears when lit from behind. Print in white filament.'],
  'litho-image': ['Load image', 'Loads the photo to convert. High-contrast photos work best.'],
  'litho-width': ['Width', 'Plate width in mm; the height follows the image aspect ratio.'],
  'litho-min-t': ['Min thickness', 'Thickness at the brightest pixels — most light passes through.'],
  'litho-max-t': ['Max thickness', 'Thickness at the darkest pixels — blocks the light.'],
  'litho-curv': ['Curvature', 'Gentle cylindrical bend in X and/or Y (mm of sag at the center).'],
  'litho-border': ['Border', 'Width of the solid frame around the image area.'],
  'litho-invert': ['Invert', 'Swaps light and dark — useful for negatives or front-lit prints.'],
  'litho-keychain': ['Keychain hole', 'Drills a hole near a corner so the plate can hang from a keychain.'],
  'litho-res': ['Resolution', 'Sampling grid of the heightmap; higher = finer detail, more triangles.'],
  'litho-build': ['Build lithophane', 'Generates the watertight lithophane solid and adds it to the scene.'],
  'litho-surface-mode': ['Projection', 'How the image is mapped onto the model surface: front/top/side planar, or wrapped cylindrical/spherical for curved objects.'],
  'litho-surface-depth': ['Relief depth', 'How far the dark pixels raise the surface, as % of the model size.'],
  'litho-surface': ['Apply to selected model', 'Projects the image as relief onto the selected model’s surface (dark pixels raised). Undoable.'],
  'litho-place': ['Place on model', 'Starts interactive placement: a rectangle gizmo appears on the model. Drag it to move, drag the corner handles to resize, and the surface deforms live as a preview. Uses the Front/Top/Side projection above. Apply commits it (undoable); Cancel restores the model.'],
  'litho-place-apply': ['Apply placement', 'Commits the deformed region as a single undoable step.'],
  'litho-place-cancel': ['Cancel', 'Aborts placement and restores the model to its original shape.'],

  // Build — Extrude
  'panel-extrude': ['Extrude', 'Pull faces out as prisms, or build a relief solid from an image heightmap.'],
  'extrude-face-mode': ['Face mode', 'When on, clicking a face in the viewport extrudes it as a prism by the distance below.'],
  'extrude-distance': ['Distance', 'How far the clicked face is pulled out.'],
  'extrude-image': ['Load image', 'Loads an image whose brightness becomes a heightmap for the relief solid.'],
  'extrude-image-height': ['Image height', 'Relief height scale: how tall the brightest pixels become.'],
  'build-relief': ['Build relief', 'Creates a watertight solid whose top surface follows the image heightmap.'],

  // Build — Text
  'panel-text': ['Text', 'Create 3D text objects, or emboss/deboss text onto a selected mesh.'],
  'text-input': ['Text', 'The string used for 3D text and for emboss/deboss projection.'],
  'add-text': ['Add 3D text', 'Creates a new text object from the field and selects it.'],
  'emboss-depth': ['Emboss depth', 'Projection depth of the text heightmap onto the surface.'],
  'emboss-axis': ['Direction', 'Projection direction: from top, front or side of the selected mesh.'],
  'emboss-text': ['Emboss', 'Raises the text above the selected mesh surface.'],
  'deboss-text': ['Deboss', 'Engraves the text into the selected mesh surface.'],

  // Build — Measure
  'panel-measure': ['Measure', 'Click points on the model to measure distances and angles.'],
  'measure-mode': ['Mode', 'Distance: click 2 points. Angle: click 3 points (angle at the middle one).'],
  'measure-clear': ['Clear marks', 'Removes all measurement points and labels.'],

  // Build — Modify
  'panel-modify': ['Modify', 'Mesh cleanup and analysis: smooth, repair, inspect.'],
  'smooth-iterations': ['Iterations', 'Number of Taubin smoothing passes. More = smoother, shape preserved.'],
  'smooth': ['Smooth', 'Taubin smoothing: reduces noise without shrinking the model.'],
  'repair': ['Repair', 'Welds duplicate vertices, drops degenerate triangles and unused vertices. Fixes most broken meshes.'],
  'inspect': ['Inspect', 'Reports triangles, vertices and boundary / non-manifold edge counts.'],

  // Render — Material
  'panel-material': ['Material', 'How the model is shaded: authored colors, PBR, parts, wireframe or blueprint.'],
  'material-mode': ['Mode', 'Original keeps authored colors/textures; the others apply shading styles.'],
  'pbr-preset': ['PBR preset', 'One of 25 material presets grouped by family (plastics, metals, woods, filaments…).'],
  'custom-colors': ['Custom colors', 'Low/medium/high colors of the custom material preset.'],
  'custom-rough': ['Roughness', '0 = mirror gloss, 1 = fully matte.'],
  'custom-metal': ['Metalness', '0 = dielectric (plastic), 1 = pure metal.'],

  // Render — Lighting
  'panel-lighting': ['Lighting', 'HDR environments, tone mapping, exposure, ambient occlusion and shadows.'],
  'lighting-preset': ['Environment', 'Bundled HDR environment that lights and reflects on the model.'],
  'custom-env': ['Custom environment', 'Loads your own equirectangular image as the lighting environment.'],
  'env-use-as-bg': ['Also background', 'Uses the same environment image as the viewport background.'],
  'envmap-intensity': ['Intensity', 'Brightness multiplier for environment lighting and reflections.'],
  'lighting-orientation': ['Orientation', 'Rotates the environment around the model (degrees).'],
  'tone-mapping': ['Tone mapping', 'Filmic curve that maps HDR light to the screen. AgX and ACES are film-like; Neutral is PBR-accurate.'],
  'exposure': ['Exposure', 'Camera exposure: brightens or darkens the final image.'],
  'ao-enabled': ['GTAO', 'Ground-truth ambient occlusion: darkens creases and contact areas.'],
  'ao-radius': ['AO radius', 'World-space radius of the occlusion sampling.'],
  'ao-strength': ['AO strength', 'How strongly the occlusion darkens.'],
  'ground-shadow': ['Ground shadow', 'Adds a soft shadow catcher plane under the model.'],

  // Render — Background
  'panel-background': ['Background', 'What is behind the model: flat color, gradient or image.'],
  'background-type': ['Type', 'Flat color, radial gradient, or an image.'],
  'bg-flat-color': ['Color', 'The flat background color.'],
  'bg-gradient': ['Gradient', 'Center and border colors of the radial gradient.'],
  'bg-fit': ['Fit', 'How the background image fills the viewport: cover (crop), contain (letterbox) or stretch.'],

  // Render — Export
  'panel-export': ['Export', 'PNG screenshots and turntable 360 MP4 videos.'],
  'screenshot': ['Screenshot', 'Saves a PNG of the current view via the native save dialog.'],
  'screenshot-scale': ['Resolution', 'Supersampling factor for screenshots: 2x/4x render larger and downsample.'],
  'video360': ['Create 360', 'Renders a full-turntable MP4 around the model (ffmpeg-core WASM).'],
  'v360-settings': ['360 settings', 'Video duration, frame rate and output resolution of the turntable render.'],

  // Render — Presets
  'panel-presets': ['View presets', 'Save or load the full render configuration (material, lighting, background, camera) as JSON.'],
  'presets': ['Presets', 'Save stores the current configuration; Load applies a stored one; Delete removes it.'],

  // Render — Batch
  'panel-batch': ['Batch folder', 'Runs an export action on every model in a folder.'],
  'batch-folder': ['Choose folder', 'Picks a folder of models to process.'],
  'batch-actions': ['Actions', 'Which exports run per model: create image and/or create 360.'],
  'batch-run': ['Run batch', 'Processes every model in the folder with progress and cancellation.'],

  // Texture
  'panel-intelligent-paint': ['Intelligent Paint', 'Paint regions of the model by clicking. The fill understands the shape — it grows across smooth surfaces and flat panels, bridges thin seams, and can snap to a whole part — like slicer autopaint. Turn on Paint mode, pick a color and click the model.'],
  'paint-enabled': ['Paint mode', 'When on, clicking the model paints instead of selecting. Turn it off to go back to normal selection.'],
  'paint-color': ['Paint color', 'The color applied to the filled region.'],
  'paint-mode': ['Tool', 'Smart fill = autopaint (smooth patch + seam bridging + part snap). Smooth fill = crease-bounded flood fill. Fill part = the whole connected component. Brush / Eraser = a circular region around the click.'],
  'paint-radius': ['Brush radius', 'Radius of the brush / eraser as % of the model diagonal.'],
  'paint-angle': ['Surface angle', 'How far neighbouring surface normals may differ for a face to join the fill (degrees). Higher = fills across gentler curves.'],
  'paint-snap': ['Snap to part', 'When the filled patch already covers most of a connected part, snap the fill to the whole part.'],
  'paint-clear': ['Clear paint', 'Removes all paint from the selected object and restores its normal material.'],
  'panel-texture-source': ['Texture source', 'The heightmap that drives the displacement: pattern, image or text.'],
  'texture-pattern': ['Pattern', 'One of 23 procedural heightmaps (waves, bricks, honeycomb, voronoi, wood, marble…).'],
  'texture-image': ['Load image', 'Uses a custom image as the heightmap source.'],
  'texture-text': ['Text source', 'Renders the typed text as a heightmap.'],
  'texture-text-use': ['Use text', 'Switches the heightmap source to the typed text.'],
  'panel-texture-projection': ['Projection', 'How the 2D heightmap is mapped onto the 3D surface.'],
  'texture-projection': ['Mode', 'Planar XY/XZ/YZ, triplanar blend, cylindrical, spherical or top-down stamp.'],
  'texture-scale': ['Scale', 'Tile repeat of the heightmap; higher = smaller, more repeats.'],
  'texture-offset': ['Offset', 'Shifts the heightmap in U/V (texture space).'],
  'panel-texture-displacement': ['Displacement', 'Pushes vertices along their normals using the heightmap.'],
  'texture-amplitude': ['Amplitude', 'Displacement depth: how far vertices move at the brightest height.'],
  'texture-symmetric': ['Symmetric', 'Displaces ±half amplitude around the surface instead of one-sided.'],
  'panel-texture-density': ['Density', 'Subdivides the mesh so displaced detail lands on vertices; optionally decimates after.'],
  'texture-target-edge': ['Target edge', 'Maximum edge length after midpoint subdivision. Smaller = finer detail, more triangles.'],
  'texture-decimate': ['Decimate', 'QEM decimation target as % of the subdivided mesh (0 = keep everything).'],
  'panel-texture-apply': ['Apply', 'Preview the displacement live, or export the result as binary STL.'],
  'texture-preview': ['Preview', 'Applies subdivision + displacement to the scene. Undoable.'],
  'texture-cancel': ['Cancel', 'Reverts the preview and restores the original mesh.'],
  'texture-export': ['Export STL', 'Writes the displaced mesh as binary STL via the native save dialog.'],

  // Build — Hollow
  'panel-hollow': ['Hollow', 'Shells the selected solid to a uniform wall thickness and optionally pierces drain holes through the bottom wall. Saves material; prevents resin suction traps. Undoable.'],
  'hollow-thickness': ['Wall thickness', 'Shell thickness as % of the model’s bounding-box diagonal, so it scales with any model. Too large for tight inner corners? Lower it.'],
  'hollow-drains': ['Drain holes', 'Pierces the bottom wall so liquid resin can drain out instead of curing as a trapped suction cup. Turn off for solid-looking prints that never hold liquid.'],
  'hollow-drain-count': ['Drain count', 'How many drain holes to pierce (1–12). Holes are spread apart automatically.'],
  'hollow-drain-radius': ['Drain radius', 'Hole radius as % of the model size. Bigger holes drain faster but weaken the bottom.'],
  'hollow-run': ['Hollow mesh', 'Replaces the selected object with its shelled version. Dense meshes are slow — decimate first if needed.'],

  // Build — Nesting / layout
  'panel-nest': ['Nest / Layout', 'Auto-arranges every part on a print plate so they sit flat, side by side, ready to slice. Undoable.'],
  'nest-autofit': ['Auto-fit plate', 'Sizes the plate to snugly fit all parts with a little margin, so you never have to guess a bed size. Turn off to set width/depth by hand.'],
  'nest-plate-width': ['Plate width', 'Left–right extent of the print plate (scene units). Only used when auto-fit is off.'],
  'nest-plate-depth': ['Plate depth', 'Front–back extent of the print plate (scene units). Only used when auto-fit is off.'],
  'nest-clearance': ['Part spacing', 'Minimum gap kept between neighbouring parts so they never touch — gives the slicer room and avoids fused prints.'],
  'nest-border': ['Border margin', 'Empty margin kept around the plate edge so parts never hang off the bed.'],
  'nest-rotate': ['Allow 90° rotation', 'Lets the packer turn a part a quarter-turn when that makes it fit the plate better. Turn off to keep every part’s original facing.'],
  'nest-run': ['Nest parts', 'Lays out all parts on the plate in one step. Each part is dropped onto the bed so its lowest point rests on the plate surface.'],
  'nest-next': ['Next layout', 'Re-packs the same parts in a different order to try another arrangement. Click repeatedly to cycle through layouts.'],

  // Build — Supports
  'panel-supports': ['Supports', 'Adds tapered pillars under the model’s steep overhangs so the slicer has material to print into. A separate, removable object — the model is untouched.'],
  'support-angle': ['Support angle', 'Overhangs steeper than this angle get a support pillar. Lower = more supports (even gentle overhangs); higher = fewer (only near-horizontal ceilings). 0° = vertical walls, 90° = flat ceilings.'],
  'support-spacing': ['Pillar spacing', 'Minimum distance between support pillars, as % of the model size. Lower = denser supports (better holding, more material); higher = sparser.'],
  'support-radius': ['Pillar size', 'Base radius of each pillar, as % of the model size. Bigger pillars hold heavier overhangs but use more material and are harder to remove.'],
  'support-run': ['Generate supports', 'Builds the support pillars under the selected model and adds them as a separate “Supports” object. The model itself is not modified.'],

  // Build — Inflate / Deflate
  'panel-inflate': ['Inflate / Deflate', 'Grows or shrinks the selected model’s surface by a uniform offset — for clearance fits, press fits, shrouds and grips. Positive inflates, negative deflates.'],
  'inflate-amount': ['Amount', 'How far the surface moves, as % of the model size. Positive = inflate (grow), negative = deflate (shrink). 2% is a typical clearance offset.'],
  'inflate-run': ['Inflate / Deflate', 'Offsets the selected model’s surface and replaces it (same name, still selected). Undoable.'],

  // Build — Densify
  'panel-densify': ['Densify', 'Raises the mesh’s triangle density by subdivision — the opposite of Simplify. Each level splits every triangle into 4.'],
  'densify-levels': ['Subdivision levels', 'How many subdivision passes. Each level quadruples the triangle count (1 → 4 → 16 → 64×). Level 1 is a good starting point.'],
  'densify-run': ['Densify', 'Subdivides the selected model and replaces it (same name, still selected). Undoable.'],

  // Build — Parametric box + lid
  'panel-pbox': ['Parametric box', 'Builds a printable open-top storage box and a matching lip lid from scratch — no model needed. Both sit on the bed in one undoable step.'],
  'pbox-width': ['Width (X)', 'The box’s outer width along X, in scene units.'],
  'pbox-depth': ['Depth (Z)', 'The box’s outer depth along Z, in scene units.'],
  'pbox-height': ['Height (Y)', 'The box’s outer height along Y, in scene units.'],
  'pbox-wall': ['Wall thickness', 'Thickness of the box’s side walls and floor. Must be smaller than half the smallest footprint side and smaller than the height.'],
  'pbox-clearance': ['Lid clearance', 'Total fit gap between the lid’s lip and the box opening. Increase for a looser (slip-fit) lid, set 0 for a tight press fit.'],
  'pbox-lid': ['Include matching lid', 'Also builds a flat lid with a raised lip that drops into the box opening. Untick for the box alone.'],
  'pbox-run': ['Build box', 'Creates the parametric box (+ optional lid) as separate objects in one undoable step.'],

  // Build — Parametric cap
  'panel-pcap': ['Parametric cap', 'Builds a cylindrical cap from scratch — a closed top with a side wall and an open bottom (a cup/knob shape). Sits on the bed in one undoable step.'],
  'pcap-diameter': ['Diameter', 'The cap’s outer diameter, in scene units.'],
  'pcap-height': ['Height', 'The cap’s outer height, in scene units.'],
  'pcap-wall': ['Wall thickness', 'Thickness of the cap’s cylindrical side wall. Must be smaller than half the diameter.'],
  'pcap-top': ['Top thickness', 'Thickness of the cap’s closed top. Must be smaller than the height.'],
  'pcap-run': ['Build cap', 'Creates the parametric cap as a new object in one undoable step.'],

  // Build — Cross section (clipping)
  'panel-cross-section': ['Cross section', 'Slices the scene open with a clipping plane so you can inspect interiors — walls, cavities, infill. The print bed and helpers are never clipped, and nothing is cut from the actual geometry.'],
  'clip-enabled': ['Enable clipping', 'Turns the clipping plane on or off. Off = the scene renders whole again.'],
  'clip-axis': ['Axis', 'Which direction the cut plane faces: X (side cut), Y (top cut, like a layer line) or Z (front cut).'],
  'clip-position': ['Position', 'Where the cut sits along the axis, from 0% (all kept) to 100% (everything clipped away) of the model’s bounds. Drag to sweep through the model.'],

  // Build — Recent files
  'panel-recent-files': ['Recent files', 'The models you opened or dropped recently, kept across sessions. Click a row to open it again.'],
  'recent-clear': ['Clear list', 'Empties the recent-files list. The files themselves are not touched.'],

  // Build — Project
  'panel-project': ['Project', 'Saves the whole scene — geometry, transforms, colors, visibility and locks — as a single .swh file you can reopen later. The desktop app can also autosave every 2 minutes and restore the session on startup.'],
  'project-save': ['Save .swh', 'Writes the current scene to a .swh project file via the save dialog.'],
  'project-open': ['Open .swh', 'Replaces the current scene with the contents of a .swh project file. Undoable.'],
  'autosave-enabled': ['Autosave', 'Every 2 minutes, a snapshot of the scene is written to the app’s autosave file. On next startup the session is restored automatically (desktop app only).'],

  // Build — Threads
  'panel-threads': ['Threads', 'Generates real ISO 60° metric coarse threads (M3–M24) as helical solids — bolts and nuts you can print or subtract from a part — plus a fit calculator for planning clearances.'],
  'thread-size': ['Size', 'The nominal metric size (M3–M24) with its standard coarse pitch.'],
  'thread-type': ['Type', 'Bolt = external thread (a printable screw shaft). Nut = internal thread (a tube with an internal helix, ready to be inserted into a hole).'],
  'thread-length': ['Length', 'Axial length of the thread in millimetres.'],
  'thread-fit': ['Fit class', 'How loose the nut is: tight (close fit), normal (6H/6g-like, the ISO default) or loose (free fit). Applies to the internal thread’s pitch diameter.'],
  'thread-scale': ['Scene scale', 'How many millimetres one scene unit represents. The thread is built at true mm size and converted with this scale, so it matches your bed settings.'],
  'thread-generate': ['Generate thread', 'Builds the thread solid and adds it to the scene at true size (no normalization). Undoable.'],
  'thread-fit-info': ['Fit info', 'Shows the basic ISO dimensions and the resulting pitch/radial clearance for the selected size and fit class — planning figures, not gauge tolerances.'],

  // Build — Print bed
  'panel-print-bed': ['Print bed', 'Draws a real-world printer bed under the scene so you can check whether parts fit the plate, drop them onto it, and see plate utilization. The bed is a visual aid: never selected, never clipped, never exported.'],
  'bed-enabled': ['Show print bed', 'Shows or hides the bed visual.'],
  'bed-preset': ['Bed preset', 'A common FDM printer bed (Ender 3, Prusa MK4, Bambu X1C, Voron 2.4, Prusa XL) or a custom size.'],
  'bed-custom': ['Custom bed', 'Width × depth of a custom bed in millimetres.'],
  'bed-scale': ['Scene scale', 'How many millimetres one scene unit represents — the bridge between your unitless scene and real bed sizes.'],
  'bed-drop': ['Drop selected to bed', 'Moves the selected object so it sits flat on the bed (lowest point at bed level, centred on the origin) and reports whether it fits. Undoable.'],

  // Build — Printability
  'panel-printability': ['Printability', 'Checks whether an object (or the whole scene) is ready to print: bed fit, overhangs, mesh health, stability, plus rough mass, filament and print-time estimates.'],
  'printability-scope': ['Scope', 'Analyse just the selected object, or every object in the scene (one summary table).'],
  'printability-overhang': ['Overhang threshold', 'Faces tilted beyond this angle from vertical count as overhangs needing support. 45° is the common FDM rule of thumb.'],
  'printability-run': ['Run report', 'Analyses the scene and shows a Markdown report with verdict, issues, warnings and estimates.'],
  'printability-export': ['Export .md', 'Saves the last report as a Markdown file.'],

  // Build — Batch ops
  'panel-batch-ops': ['Batch ops', 'Runs an operation on every object in the scene in one undoable step, with a progress overlay and a per-object report. (The Batch folder panel in Render is a different thing — it exports files for a folder of models.)'],
  'batch-simplify-ratio': ['Simplify target', 'Triangle budget as % of the current count, applied to every object by Simplify all / Optimize all.'],
  'batch-drop-bed': ['Drop all to bed', 'Lowers every object so it sits on the bed plane.'],
  'batch-reset': ['Reset transforms', 'Returns every object to identity (no offset, no rotation, scale 1).'],
  'batch-simplify': ['Simplify all', 'Decimates every mesh to the target ratio with meshoptimizer (quadric edge collapse). One undo step for the whole batch.'],
  'batch-optimize': ['Optimize all', 'Full export pipeline per mesh: simplify (if target < 100%) then compact duplicate vertices and reorder for the GPU vertex cache. One undo step for the whole batch.'],

  // Build — Modify additions (mesh optimizer)
  'meshopt-ratio': ['Simplify target', 'Triangle budget as % of the current count. meshoptimizer stops earlier if further collapse would distort the shape beyond its error bound — “no change” means the mesh is already at that quality floor.'],
  'meshopt-simplify': ['Simplify', 'Decimates the selected object with meshoptimizer’s quadric edge collapse — far faster and higher quality than the Texture-section decimator on big scans. Undoable.'],
  'meshopt-optimize': ['Optimize', 'Compacts duplicate vertices and reorders triangles for the GPU vertex cache (smaller, faster draws). Optionally simplifies first per the target slider. Undoable.'],

  // Render — Export additions
  'export-3mf': ['Export 3MF', 'Writes the whole scene as a 3MF package: true millimetre units (scene scale applied), per-object colors as display materials, one object per scene entry. The bed and helpers are excluded.'],
  'export-selected-stl': ['Selected → STL', 'Writes only the selected object as binary STL, at its current world transform.'],

  // ---- Feature batch 2: Edit group ----
  'panel-align': ['Align & distribute', 'Lines up two or more selected objects (Ctrl+click to add to the selection) using world-space bounding boxes, spreads them evenly, or centers them on the origin.'],
  'align-reference-world': ['Reference', 'Off: align to the selection’s combined bounding box. On: align to the world origin.'],
  'align-button': ['Align', 'Moves every selected object so the chosen edge or center on that axis matches the reference.'],
  'distribute-button': ['Distribute', 'Spreads 3+ selected objects evenly along the axis, keeping the first and last in place.'],
  'center-xz': ['Center on origin', 'Centers the selection’s combined bounding box on the world origin in X and Z.'],

  'panel-mirror': ['Mirror', 'Mirrors the selected object’s geometry across an axis-aligned plane. “In place” flips it; “as copy” keeps the original and adds a mirrored duplicate.'],
  'mirror-axis': ['Axis', 'The plane’s normal: mirror across X, Y or Z.'],
  'mirror-through': ['Mirror through', 'Object center: the plane passes through the object’s own bbox center. World origin: the plane passes through x=0 / y=0 / z=0.'],
  'btn-mirror': ['Mirror in place', 'Flips the selected object’s geometry across the plane and recomputes normals. Undoable.'],
  'btn-mirror-copy': ['Mirror as copy', 'Adds a mirrored duplicate and keeps the original. Undoable.'],

  'panel-array': ['Array', 'Generates linear, radial (ring) or stacked (vertical) patterns of copies. The original object is never modified.'],
  'array-type': ['Pattern', 'Linear = step vector; Radial = ring around an axis; Stack = vertical column.'],
  'array-count': ['Count', 'Number of copies to generate (the original keeps its slot).'],
  'array-step': ['Step', 'X/Y/Z offset between copies, in scene units.'],
  'array-radial-angle': ['Sweep', 'Total angle of the ring. 360° = closed ring with even spacing; less = open arc.'],
  'array-radial-radius': ['Ring radius', 'Radius of the ring. 0 = use the object’s current distance from the axis.'],
  'array-radial-axis': ['Ring axis', 'The axis the ring revolves around (Y = around the vertical).'],
  'array-stack-gap': ['Gap', 'Empty space between stacked copies.'],
  'btn-array-generate': ['Generate array', 'Creates the copies and adds them to the scene in one undoable step.'],

  'panel-explode': ['Exploded view', 'Slides every object outward from the scene center so assemblies can be inspected. Non-destructive — drag back to 0 to reassemble.'],
  'explode-factor': ['Spread', 'How far objects slide outward (0 = assembled, 1 = fully exploded).'],
  'btn-explode-reset': ['Reassemble', 'Returns every object to its original position.'],

  'panel-section-cap': ['Capped section', 'A REAL cut (unlike the visual clipping slider): slices the selected object with a plane and caps the opening via CSG, added as a new object.'],
  'section-axis': ['Axis', 'The cutting plane’s normal: X, Y or Z.'],
  'section-fraction': ['Cut position', 'Where the plane sits, 0–1 of the object’s bounding box along the axis.'],
  'section-keep': ['Keep', 'Which side survives: the low side or the high side of the plane.'],
  'btn-section-cap': ['Cut & cap', 'Slices the selected object and caps the opening. Undoable.'],

  // ---- Feature batch 2: Generators group ----
  'panel-heightmap': ['Heightmap terrain', 'Procedural terrain: seeded value-noise heightmaps turned into watertight solids (top surface + skirt walls + base).'],
  'heightmap-type': ['Type', 'The noise flavor: fBm hills, ridged mountains, terraced steps, waves, craters or dunes.'],
  'heightmap-res': ['Resolution', 'Heightmap grid size. Higher = finer detail, more triangles.'],
  'heightmap-seed': ['Seed', 'The random seed. Same seed + same settings = same terrain.'],
  'heightmap-size': ['Size', 'Width/depth of the terrain solid, in scene units.'],
  'heightmap-height': ['Height', 'Peak-to-base height of the terrain, in scene units.'],
  'heightmap-octaves': ['Detail', 'Number of noise octaves (fBm layers). More = finer detail.'],
  'btn-heightmap-generate': ['Generate terrain', 'Builds the watertight terrain solid and adds it to the scene. Undoable.'],
  'btn-heightmap-reroll': ['New seed', 'Picks a random seed and generates a new terrain.'],

  'panel-fits': ['Fits calculator', 'Practical FDM pin/hole fits: recommends hole and pin diameters for sliding, close, press and snap joints.'],
  'fits-nominal': ['Nominal diameter', 'The joint’s nominal diameter in millimetres.'],
  'fits-class': ['Fit class', 'How the parts move: sliding, close (locational), press (interference) or snap.'],
  'fits-hole-adjust': ['Hole adjust', 'Extra mm added to (or subtracted from) the recommended hole diameter.'],
  'fits-pin-adjust': ['Pin adjust', 'Extra mm added to (or subtracted from) the recommended pin diameter.'],
  'btn-fits-compute': ['Compute fit', 'Shows the recommended hole/pin diameters and clearance for the inputs.'],

  // ---- Feature batch 2: Print group additions ----
  'panel-auto-orient': ['Auto-orient', 'Finds the orientation that minimizes overhangs and maximizes bed contact, then rotates the selected object onto it.'],
  'orient-overhang': ['Overhang threshold', 'Faces tilted beyond this angle from vertical count as overhangs.'],
  'btn-orient-suggest': ['Suggest orientation', 'Scores candidate orientations and shows the best one.'],
  'btn-orient-apply': ['Apply suggestion', 'Rotates the selected object onto the suggested orientation. Undoable.'],

  'panel-raft': ['Raft & brim', 'Builds real adhesion geometry under (raft) or around (brim) the selected object’s footprint, sized in millimetres.'],
  'raft-mm-per-unit': ['Scene scale', 'How many millimetres one scene unit represents.'],
  'raft-thickness': ['Raft thickness', 'Height of the raft under the object, in mm.'],
  'raft-margin': ['Raft margin', 'How far the raft extends past the object’s footprint, in mm.'],
  'brim-width': ['Brim width', 'How far the brim extends around the footprint, in mm.'],
  'btn-build-raft': ['Build raft', 'Adds a raft under the selected object. Undoable.'],
  'btn-build-brim': ['Build brim', 'Adds a brim around the selected object. Undoable.'],
  'btn-remove-raft': ['Remove last raft/brim', 'Removes the most recently added raft or brim.'],

  // ---- Feature batch 2: Modify additions ----
  'btn-auto-repair': ['Auto-repair', 'One-click mesh doctor: welds duplicate vertices, removes degenerate triangles and fills boundary holes. Undoable.'],
  'remesh-resolution': ['Remesh resolution', 'Voxels along the largest dimension. Higher = finer remesh, more triangles.'],
  'btn-voxel-remesh': ['Voxel remesh', 'Rebuilds the selected object as a watertight voxel surface. Fixes self-intersections and messy scans. Undoable.'],

  // ---- Feature batch 2: Objects / Transform additions ----
  'object-search': ['Search', 'Filters the object list by name as you type.'],
  'btn-move-up': ['Move up', 'Moves the selected object up in the scene tree.'],
  'btn-move-down': ['Move down', 'Moves the selected object down in the scene tree.'],
  'snap-enabled': ['Snap to grid', 'Snaps the gizmo’s translation to a grid step so parts align cleanly.'],
  'snap-size': ['Grid step', 'The snap interval in scene units.'],

  // ---- Feature batch 2: Render — Display ----
  'panel-display': ['Display', 'Viewport display modes: X-ray, wireframe overlay and the overhang heatmap.'],
  'display-xray': ['X-ray', 'Makes every object translucent so you can see interior geometry.'],
  'display-edges': ['Wireframe overlay', 'Draws a wireframe twin over each mesh to show the triangle layout.'],
  'display-heatmap': ['Overhang heatmap', 'Colors the selected object’s faces by overhang severity (green = safe, red = needs support).'],
  'heatmap-threshold': ['Overhang threshold', 'The angle (from vertical) at which faces start counting as overhangs.'],

  // ---- Feature batch 2: Render — Camera ----
  'panel-camera': ['Camera', 'Jump to standard views, fit the scene, switch to orthographic projection, and save/restore camera bookmarks.'],
  'camera-ortho': ['Orthographic', 'Switches between perspective and orthographic (parallel) projection.'],
  'camera-bookmark-select': ['Bookmark', 'A saved camera position. Save the current view, then restore it later.'],
  'btn-bookmark-save': ['Save view', 'Saves the current camera position and projection as a named bookmark.'],
  'btn-bookmark-restore': ['Restore', 'Returns the camera to the selected bookmark.'],
  'btn-bookmark-delete': ['Delete', 'Removes the selected bookmark.'],

  // ---- Feature batch 2: Render — Export additions ----
  'btn-export-obj': ['Export OBJ', 'Writes the selected object as a Wavefront OBJ (text).'],
  'btn-export-ply': ['Export PLY', 'Writes the selected object as a binary PLY.'],
  'btn-export-glb': ['Export GLB', 'Writes the selection (or whole scene) as a binary glTF (GLB) with materials.'],

  // ---- Feature batch 2: top bar productivity ----
  'btn-command-palette': ['Command palette', 'Ctrl+K. Type to find and run any command — views, shapes, edit, print prep, display and export actions.'],
  'btn-history-timeline': ['History timeline', 'Lists every undoable step. Click a row to rewind the scene to the state right after that step.'],
};

// Control id -> help key (dots injected into the field's label).
const FIELD_MAP = {
  'auto-rotate': 'viewport-rotate',
  'primitive-type': 'primitive-type',
  'primitive-quality': 'primitive-quality',
  'tf-pos-x': 'tf-pos',
  'tf-rot-x': 'tf-rot',
  'tf-scale': 'tf-scale',
  'rename-input': 'object-rename',
  'boolean-with': 'boolean-with',
  'split-plane': 'split-plane',
  'split-offset': 'split-offset',
  'split-side': 'split-side',
  'cut-type': 'cut-type',
  'cut-axis': 'cut-axis',
  'cut-angle': 'cut-angle',
  'cut-offset': 'cut-offset',
  'cut-count': 'cut-count',
  'cut-stagger': 'cut-stagger',
  'cut-sectors': 'cut-sectors',
  'cut-box-x': 'cut-box',
  'cut-box-y': 'cut-box',
  'cut-box-z': 'cut-box',
  'cut-off-x': 'cut-off',
  'cut-off-y': 'cut-off',
  'cut-off-z': 'cut-off',
  'cut-cone-radius': 'cut-cone',
  'cut-cone-height': 'cut-cone',
  'cut-hole-radius': 'cut-hole',
  'cut-hole-off-x': 'cut-hole',
  'cut-hole-off-y': 'cut-hole',
  'cut-wave-amp': 'cut-wave',
  'cut-wave-count': 'cut-wave',
  'cut-connector': 'cut-connector',
  'cut-conn-size': 'cut-conn-size',
  'cut-conn-clearance': 'cut-conn-clearance',
  'cut-conn-chamfer': 'cut-conn-chamfer',
  'cut-conn-count': 'cut-conn-count',
  // Intelligent Cut
  'icut-strategy': 'icut-strategy',
  'icut-overhang': 'icut-overhang',
  'icut-samples': 'icut-samples',
  'icut-axis': 'icut-axis',
  'icut-bed-w': 'icut-bed',
  'icut-bed-d': 'icut-bed',
  'icut-bed-h': 'icut-bed',
  'icut-connector': 'icut-connector',
  'icut-conn-size': 'icut-conn-size',
  'icut-conn-clearance': 'icut-conn-clearance',
  'icut-conn-chamfer': 'icut-conn-chamfer',
  'icut-conn-count': 'icut-conn-count',
  // Intelligent Paint
  'paint-enabled': 'paint-enabled',
  'paint-color': 'paint-color',
  'paint-mode': 'paint-mode',
  'paint-radius': 'paint-radius',
  'paint-angle': 'paint-angle',
  'paint-snap': 'paint-snap',
  'litho-width': 'litho-width',
  'litho-min-t': 'litho-min-t',
  'litho-max-t': 'litho-max-t',
  'litho-curv-x': 'litho-curv',
  'litho-curv-y': 'litho-curv',
  'litho-border': 'litho-border',
  'litho-invert': 'litho-invert',
  'litho-keychain': 'litho-keychain',
  'litho-keychain-r': 'litho-keychain',
  'litho-res': 'litho-res',
  'litho-surface-mode': 'litho-surface-mode',
  'litho-surface-depth': 'litho-surface-depth',
  'extrude-face-mode': 'extrude-face-mode',
  'extrude-distance': 'extrude-distance',
  'extrude-image-height': 'extrude-image-height',
  'text-input': 'text-input',
  'emboss-depth': 'emboss-depth',
  'emboss-axis': 'emboss-axis',
  'measure-mode': 'measure-mode',
  'smooth-iterations': 'smooth-iterations',
  'material-mode': 'material-mode',
  'pbr-preset': 'pbr-preset',
  'custom-low-color': 'custom-colors',
  'custom-roughness': 'custom-rough',
  'custom-metalness': 'custom-metal',
  'lighting-preset': 'lighting-preset',
  'env-use-as-bg': 'env-use-as-bg',
  'envmap-intensity': 'envmap-intensity',
  'lighting-orientation': 'lighting-orientation',
  'tone-mapping': 'tone-mapping',
  'exposure': 'exposure',
  'ao-enabled': 'ao-enabled',
  'ao-radius': 'ao-radius',
  'ao-strength': 'ao-strength',
  'ground-shadow': 'ground-shadow',
  'background-type': 'background-type',
  'bg-flat-color': 'bg-flat-color',
  'bg-center-color': 'bg-gradient',
  'bg-fit': 'bg-fit',
  'screenshot-scale': 'screenshot-scale',
  'v360-duration': 'v360-settings',
  'v360-fps': 'v360-settings',
  'v360-size': 'v360-settings',
  'texture-pattern': 'texture-pattern',
  'texture-text': 'texture-text',
  'texture-projection': 'texture-projection',
  'texture-scale': 'texture-scale',
  'texture-offset-u': 'texture-offset',
  'texture-offset-v': 'texture-offset',
  'texture-amplitude': 'texture-amplitude',
  'texture-symmetric': 'texture-symmetric',
  'texture-target-edge': 'texture-target-edge',
  'texture-decimate': 'texture-decimate',
  'hollow-thickness': 'hollow-thickness',
  'hollow-drains': 'hollow-drains',
  'hollow-drain-count': 'hollow-drain-count',
  'hollow-drain-radius': 'hollow-drain-radius',
  'nest-autofit': 'nest-autofit',
  'nest-plate-width': 'nest-plate-width',
  'nest-plate-depth': 'nest-plate-depth',
  'nest-clearance': 'nest-clearance',
  'nest-border': 'nest-border',
  'nest-rotate': 'nest-rotate',
  'support-angle': 'support-angle',
  'support-spacing': 'support-spacing',
  'support-radius': 'support-radius',
  'inflate-amount': 'inflate-amount',
  'densify-levels': 'densify-levels',
  'pbox-width': 'pbox-width',
  'pbox-depth': 'pbox-depth',
  'pbox-height': 'pbox-height',
  'pbox-wall': 'pbox-wall',
  'pbox-clearance': 'pbox-clearance',
  'pbox-lid': 'pbox-lid',
  'pcap-diameter': 'pcap-diameter',
  'pcap-height': 'pcap-height',
  'pcap-wall': 'pcap-wall',
  'pcap-top': 'pcap-top',
  'clip-enabled': 'clip-enabled',
  'clip-axis': 'clip-axis',
  'clip-position': 'clip-position',
  'autosave-enabled': 'autosave-enabled',
  'thread-size': 'thread-size',
  'thread-type': 'thread-type',
  'thread-length': 'thread-length',
  'thread-fit': 'thread-fit',
  'thread-scale': 'thread-scale',
  'bed-enabled': 'bed-enabled',
  'bed-preset': 'bed-preset',
  'bed-width': 'bed-custom',
  'bed-depth': 'bed-custom',
  'bed-mm-per-unit': 'bed-scale',
  'printability-scope': 'printability-scope',
  'printability-overhang': 'printability-overhang',
  'batch-simplify-ratio': 'batch-simplify-ratio',
  'meshopt-ratio': 'meshopt-ratio',
  // Feature batch 2
  'align-reference-world': 'align-reference-world',
  'mirror-axis': 'mirror-axis',
  'mirror-through': 'mirror-through',
  'array-type': 'array-type',
  'array-count': 'array-count',
  'array-step-x': 'array-step',
  'array-step-y': 'array-step',
  'array-step-z': 'array-step',
  'array-radial-angle': 'array-radial-angle',
  'array-radial-radius': 'array-radial-radius',
  'array-radial-axis': 'array-radial-axis',
  'array-stack-gap': 'array-stack-gap',
  'explode-factor': 'explode-factor',
  'section-axis': 'section-axis',
  'section-fraction': 'section-fraction',
  'section-keep': 'section-keep',
  'heightmap-type': 'heightmap-type',
  'heightmap-res': 'heightmap-res',
  'heightmap-seed': 'heightmap-seed',
  'heightmap-size': 'heightmap-size',
  'heightmap-height': 'heightmap-height',
  'heightmap-octaves': 'heightmap-octaves',
  'fits-nominal': 'fits-nominal',
  'fits-class': 'fits-class',
  'fits-hole-adjust': 'fits-hole-adjust',
  'fits-pin-adjust': 'fits-pin-adjust',
  'orient-overhang': 'orient-overhang',
  'raft-mm-per-unit': 'raft-mm-per-unit',
  'raft-thickness': 'raft-thickness',
  'raft-margin': 'raft-margin',
  'brim-width': 'brim-width',
  'remesh-resolution': 'remesh-resolution',
  'object-search': 'object-search',
  'snap-enabled': 'snap-enabled',
  'snap-size': 'snap-size',
  'display-xray': 'display-xray',
  'display-edges': 'display-edges',
  'display-heatmap': 'display-heatmap',
  'heatmap-threshold': 'heatmap-threshold',
  'camera-ortho': 'camera-ortho',
  'camera-bookmark-select': 'camera-bookmark-select',
};

// Button id -> help key (dot injected next to the button).
const BUTTON_MAP = {
  'btn-clone': 'object-clone',
  'btn-delete': 'object-delete',
  'btn-add-primitive': 'add-primitive',
  'btn-apply-transform': 'apply-transform',
  'btn-reset-transform': 'reset-transform',
  'btn-bool-union': 'bool-union',
  'btn-bool-subtract': 'bool-subtract',
  'btn-bool-intersect': 'bool-intersect',
  'btn-split': 'split-run',
  'btn-cut': 'cut-run',
  'btn-recommended-cut': 'cut-recommended',
  'btn-cut-to-intelligent': 'cut-to-intelligent',
  'btn-icut-preview': 'icut-preview',
  'btn-icut-run': 'icut-run',
  'btn-litho-image': 'litho-image',
  'btn-build-litho': 'litho-build',
  'btn-litho-surface': 'litho-surface',
  'btn-litho-place': 'litho-place',
  'btn-litho-place-apply': 'litho-place-apply',
  'btn-litho-place-cancel': 'litho-place-cancel',
  'btn-extrude-image': 'extrude-image',
  'btn-build-relief': 'build-relief',
  'btn-add-text': 'add-text',
  'btn-emboss-text': 'emboss-text',
  'btn-deboss-text': 'deboss-text',
  'btn-measure-clear': 'measure-clear',
  'btn-smooth': 'smooth',
  'btn-repair': 'repair',
  'btn-inspect': 'inspect',
  'btn-custom-env': 'custom-env',
  'btn-screenshot': 'screenshot',
  'btn-video360': 'video360',
  'btn-save-preset': 'presets',
  'btn-load-preset': 'presets',
  'btn-delete-preset': 'presets',
  'btn-batch-folder': 'batch-folder',
  'btn-batch-run': 'batch-run',
  'btn-texture-image': 'texture-image',
  'btn-texture-use-text': 'texture-text-use',
  'btn-texture-preview': 'texture-preview',
  'btn-texture-cancel': 'texture-cancel',
  'btn-texture-export': 'texture-export',
  'btn-paint-clear': 'paint-clear',
  'btn-hollow': 'hollow-run',
  'btn-nest': 'nest-run',
  'btn-nest-next': 'nest-next',
  'btn-supports': 'support-run',
  'btn-inflate': 'inflate-run',
  'btn-densify': 'densify-run',
  'btn-pbox': 'pbox-run',
  'btn-pcap': 'pcap-run',
  'btn-recent-clear': 'recent-clear',
  'btn-project-save': 'project-save',
  'btn-project-open': 'project-open',
  'btn-thread-generate': 'thread-generate',
  'btn-thread-fit-info': 'thread-fit-info',
  'btn-bed-drop': 'bed-drop',
  'btn-printability-run': 'printability-run',
  'btn-printability-export': 'printability-export',
  'btn-batch-drop-bed': 'batch-drop-bed',
  'btn-batch-reset-transforms': 'batch-reset',
  'btn-batch-simplify': 'batch-simplify',
  'btn-batch-optimize': 'batch-optimize',
  'btn-meshopt-simplify': 'meshopt-simplify',
  'btn-meshopt-optimize': 'meshopt-optimize',
  'btn-export-3mf': 'export-3mf',
  'btn-export-selected-stl': 'export-selected-stl',
  // Feature batch 2
  'btn-align-x-min': 'align-button',
  'btn-align-x-center': 'align-button',
  'btn-align-x-max': 'align-button',
  'btn-align-y-min': 'align-button',
  'btn-align-y-center': 'align-button',
  'btn-align-y-max': 'align-button',
  'btn-align-z-min': 'align-button',
  'btn-align-z-center': 'align-button',
  'btn-align-z-max': 'align-button',
  'btn-distribute-x': 'distribute-button',
  'btn-distribute-z': 'distribute-button',
  'btn-center-xz': 'center-xz',
  'btn-mirror': 'btn-mirror',
  'btn-mirror-copy': 'btn-mirror-copy',
  'btn-array-generate': 'btn-array-generate',
  'btn-explode-reset': 'btn-explode-reset',
  'btn-section-cap': 'btn-section-cap',
  'btn-heightmap-generate': 'btn-heightmap-generate',
  'btn-heightmap-reroll': 'btn-heightmap-reroll',
  'btn-fits-compute': 'btn-fits-compute',
  'btn-orient-suggest': 'btn-orient-suggest',
  'btn-orient-apply': 'btn-orient-apply',
  'btn-build-raft': 'btn-build-raft',
  'btn-build-brim': 'btn-build-brim',
  'btn-remove-raft': 'btn-remove-raft',
  'btn-auto-repair': 'btn-auto-repair',
  'btn-voxel-remesh': 'btn-voxel-remesh',
  'btn-move-up': 'btn-move-up',
  'btn-move-down': 'btn-move-down',
  'btn-export-obj': 'btn-export-obj',
  'btn-export-ply': 'btn-export-ply',
  'btn-export-glb': 'btn-export-glb',
  'btn-command-palette': 'btn-command-palette',
  'btn-history-timeline': 'btn-history-timeline',
};

// Panel <h2> text -> help key (dot injected into the panel summary).
const PANEL_MAP = {
  'Viewport': 'panel-viewport',
  'Objects': 'panel-objects',
  'Add shape': 'panel-add-shape',
  'Transform': 'panel-transform',
  'Boolean': 'panel-boolean',
  'Split': 'panel-split',
  'Cut': 'panel-cut',
  'Intelligent Cut': 'panel-intelligent-cut',
  'Lithophane': 'panel-lithophane',
  'Extrude': 'panel-extrude',
  'Text': 'panel-text',
  'Measure': 'panel-measure',
  'Modify': 'panel-modify',
  'Hollow': 'panel-hollow',
  'Nest / Layout': 'panel-nest',
  'Supports': 'panel-supports',
  'Inflate / Deflate': 'panel-inflate',
  'Densify': 'panel-densify',
  'Parametric box': 'panel-pbox',
  'Parametric cap': 'panel-pcap',
  'Cross section': 'panel-cross-section',
  'Recent files': 'panel-recent-files',
  'Project': 'panel-project',
  'Threads': 'panel-threads',
  'Print bed': 'panel-print-bed',
  'Printability': 'panel-printability',
  'Batch ops': 'panel-batch-ops',
  'Material': 'panel-material',
  'Lighting': 'panel-lighting',
  'Background': 'panel-background',
  'Export': 'panel-export',
  'View presets': 'panel-presets',
  'Batch folder': 'panel-batch',
  'Intelligent Paint': 'panel-intelligent-paint',
  'Texture source': 'panel-texture-source',
  'Projection': 'panel-texture-projection',
  'Displacement': 'panel-texture-displacement',
  'Density': 'panel-texture-density',
  'Apply': 'panel-texture-apply',
  // Feature batch 2
  'Align & distribute': 'panel-align',
  'Mirror': 'panel-mirror',
  'Array': 'panel-array',
  'Exploded view': 'panel-explode',
  'Capped section': 'panel-section-cap',
  'Heightmap terrain': 'panel-heightmap',
  'Fits calculator': 'panel-fits',
  'Auto-orient': 'panel-auto-orient',
  'Raft & brim': 'panel-raft',
  'Display': 'panel-display',
  'Camera': 'panel-camera',
};

// ---------------------------------------------------------------------------
// Dot injection
// ---------------------------------------------------------------------------
function makeDot(key) {
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'help-dot';
  dot.dataset.help = key;
  dot.textContent = '?';
  dot.setAttribute('aria-label', `Help: ${HELP[key] ? HELP[key][0] : key}`);
  return dot;
}

function injectDots() {
  for (const [id, key] of Object.entries(FIELD_MAP)) {
    const el = document.getElementById(id);
    if (!el || !HELP[key]) continue;
    const label = el.closest('label');
    const span = label && label.querySelector('span');
    (span || label || el.parentElement)?.appendChild(makeDot(key));
  }
  for (const [id, key] of Object.entries(BUTTON_MAP)) {
    const el = document.getElementById(id);
    if (!el || !HELP[key]) continue;
    el.parentElement.insertBefore(makeDot(key), el.nextSibling);
  }
  for (const panel of document.querySelectorAll('.panel')) {
    const h2 = panel.querySelector('summary h2');
    const key = h2 && PANEL_MAP[h2.textContent.trim()];
    if (key && HELP[key]) h2.after(makeDot(key));
  }
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
let tipEl = null;
let tipTimer = null;
let pinnedDot = null;

function showTip(dot) {
  const entry = HELP[dot.dataset.help];
  if (!entry) return;
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.id = 'help-tip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  tipEl.innerHTML = `<strong></strong><span></span>`;
  tipEl.querySelector('strong').textContent = entry[0];
  tipEl.querySelector('span').textContent = entry[1];
  tipEl.classList.add('show');

  const r = dot.getBoundingClientRect();
  const w = tipEl.offsetWidth;
  const h = tipEl.offsetHeight;
  let x = r.right + 8;
  let y = r.top + r.height / 2 - h / 2;
  if (x + w > window.innerWidth - 8) x = r.left - w - 8;
  if (x < 8) {
    x = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    y = r.bottom + 8;
  }
  if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
  if (y < 8) y = 8;
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${y}px`;
}

function hideTip() {
  clearTimeout(tipTimer);
  if (tipEl) tipEl.classList.remove('show');
}

function wireDots() {
  document.addEventListener('click', (e) => {
    const dot = e.target.closest('.help-dot');
    if (!dot) {
      if (pinnedDot) { pinnedDot = null; hideTip(); }
      return;
    }
    // Never trigger the underlying control (label toggle, details, button).
    e.preventDefault();
    e.stopPropagation();
    if (pinnedDot === dot) {
      pinnedDot = null;
      hideTip();
    } else {
      pinnedDot = dot;
      showTip(dot);
    }
  }, true);

  document.addEventListener('mouseover', (e) => {
    const dot = e.target.closest('.help-dot');
    if (!dot || pinnedDot) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(dot), 120);
  });

  document.addEventListener('mouseout', (e) => {
    const dot = e.target.closest('.help-dot');
    if (!dot || pinnedDot) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hideTip, 150);
  });

  document.addEventListener('focusin', (e) => {
    const dot = e.target.closest('.help-dot');
    if (dot && !pinnedDot) showTip(dot);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.closest('.help-dot') && !pinnedDot) hideTip();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pinnedDot) { pinnedDot = null; hideTip(); }
  });
  window.addEventListener('scroll', () => { if (!pinnedDot) hideTip(); }, true);
}

// ---------------------------------------------------------------------------
// Master help modal (renders HELP.md)
// ---------------------------------------------------------------------------
function mdToHtml(md) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
  let html = '';
  let inUl = false;
  const closeUl = () => { if (inUl) { html += '</ul>'; inUl = false; } };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^###\s+/.test(line)) { closeUl(); html += `<h3>${inline(line.slice(4))}</h3>`; }
    else if (/^##\s+/.test(line)) { closeUl(); html += `<h2>${inline(line.slice(3))}</h2>`; }
    else if (/^#\s+/.test(line)) { closeUl(); html += `<h1>${inline(line.slice(2))}</h1>`; }
    else if (/^---\s*$/.test(line)) { closeUl(); html += '<hr>'; }
    else if (/^-\s+/.test(line)) { if (!inUl) { html += '<ul>'; inUl = true; } html += `<li>${inline(line.slice(2))}</li>`; }
    else if (line.trim() === '') { closeUl(); }
    else { closeUl(); html += `<p>${inline(line)}</p>`; }
  }
  closeUl();
  return html;
}

function initModal() {
  const modal = document.getElementById('help-modal');
  const body = document.getElementById('help-body');
  const openBtn = document.getElementById('btn-help');
  const closeBtn = document.getElementById('btn-help-close');
  if (!modal || !openBtn) return;
  body.innerHTML = mdToHtml(helpMd);

  const open = () => {
    modal.classList.remove('hidden');
    closeBtn?.focus();
  };
  const close = () => modal.classList.add('hidden');

  openBtn.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); modal.classList.contains('hidden') ? open() : close(); }
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });
}

// ---------------------------------------------------------------------------
injectDots();
wireDots();
initModal();