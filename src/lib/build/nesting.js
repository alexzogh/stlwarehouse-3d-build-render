// Nesting / layout: auto-arrange the scene's parts on a print plate.
//
// The scene is Y-up (see overhang.js), so the print bed is the XZ plane at
// y=0: each part's
// footprint is its XZ bounding-box projection, parts are placed sitting on the
// bed (min.y = 0), and in-plane re-orientation is a 90° turn around Y.
//
// Packing is a bottom-aligned shelf algorithm (first-fit-decreasing style):
// parts are sorted, laid left-to-right along X, and a new shelf (row) starts in
// Z whenever the next part no longer fits. Shelf packing is deliberately simple
// and robust — it never overlaps parts and always produces a valid layout, at
// the cost of some unused plate area versus a perfect nesting.
import * as THREE from 'three';

// Sort orders cycled by "Next layout" so re-packing yields visibly different
// arrangements from the same parts.
export const SORT_VARIANTS = ['area-desc', 'width-desc', 'depth-desc', 'area-asc', 'order'];

// Pick a part's footprint orientation. Shelves are height-limited by the depth
// (Z extent), so when rotation is allowed we prefer the orientation with the
// smaller depth. Returns { w, d, rotated } where w/d are the chosen X/Z extents.
export function chooseOrientation(w, d, allowRotate) {
  if (!allowRotate) return { w, d, rotated: false };
  if (d > w) return { w: d, d: w, rotated: true }; // turn 90° -> smaller depth
  return { w, d, rotated: false };
}

function sortItems(items, variant) {
  if (variant === 'area-desc') items.sort((a, b) => (b.w * b.d) - (a.w * a.d));
  else if (variant === 'width-desc') items.sort((a, b) => b.w - a.w);
  else if (variant === 'depth-desc') items.sort((a, b) => b.d - a.d);
  else if (variant === 'area-asc') items.sort((a, b) => (a.w * a.d) - (b.w * b.d));
  // 'order' keeps the input order.
}

// Shelf-pack footprints onto a plate. Pure — no THREE scene access.
// footprints: [{ w, d }] (orientation already chosen). plate: { width, depth,
// border }. clearance: gap between parts and between shelves. Returns
// { placements, overflow, extent }. placements[i] = { x, z, w, d, fits } where
// (x, z) is the footprint's min corner in plate coords (plate centred on the
// origin). overflow counts parts that do not fit inside the bordered plate.
export function packShelves(footprints, plate, clearance = 0, variant = 'area-desc') {
  const border = plate.border || 0;
  const minX = -plate.width / 2 + border;
  const maxX = plate.width / 2 - border;
  const minZ = -plate.depth / 2 + border;
  const maxZ = plate.depth / 2 - border;
  const EPS = 1e-9;

  const items = footprints.map((f, i) => ({ w: f.w, d: f.d, index: i }));
  sortItems(items, variant);

  const placements = new Array(items.length);
  let cursorX = minX;   // left edge for the next part
  let shelfZ = minZ;    // min-Z edge of the current shelf
  let shelfH = 0;       // Z extent of the current shelf (max depth placed)
  let overflow = 0;
  let usedMaxX = minX, usedMaxZ = minZ;

  for (const item of items) {
    const { w, d, index } = item;
    // No room left in this shelf (and not the first part of it) -> new shelf.
    if (cursorX > minX && cursorX + w > maxX + EPS) {
      shelfZ += shelfH + clearance;
      shelfH = 0;
      cursorX = minX;
    }
    const x = cursorX;
    const z = shelfZ;
    const fits = x + w <= maxX + EPS && z + d <= maxZ + EPS;
    if (!fits) overflow++;
    placements[index] = { x, z, w, d, fits };
    cursorX = x + w + clearance;
    shelfH = Math.max(shelfH, d);
    usedMaxX = Math.max(usedMaxX, x + w);
    usedMaxZ = Math.max(usedMaxZ, z + d);
  }
  return {
    placements,
    overflow,
    extent: { minX, minZ, maxX: usedMaxX, maxZ: usedMaxZ },
  };
}

// Grow a square plate until every part fits (simple iterative auto-fit). Used
// when the "fit plate to parts" option is on, so the user need not guess a size.
// Sized against the SAME sort variant the nest will actually use, so a
// non-default variant can't overflow the auto-fit plate.
export function autoFitPlate(footprints, clearance, border, variant = 'area-desc') {
  const totalArea = footprints.reduce((s, f) => s + f.w * f.d, 0);
  const largest = footprints.reduce((m, f) => Math.max(m, f.w, f.d), 0);
  let side = Math.sqrt(totalArea) * 1.25 + 2 * border;
  side = Math.max(side, largest + 2 * border, 1e-3);
  for (let i = 0; i < 16; i++) {
    const { overflow } = packShelves(footprints, { width: side, depth: side, border }, clearance, variant);
    if (overflow === 0) return { width: side, depth: side, border };
    side *= 1.15;
  }
  return { width: side, depth: side, border };
}

// ---------------------------------------------------------------------------
// Applied nesting (touches the scene)
// ---------------------------------------------------------------------------

// Root-local XZ footprint + bed facts for one object.
function partFacts(obj, rootInv) {
  obj.updateWorldMatrix(true, true);
  const worldBox = new THREE.Box3().setFromObject(obj);
  if (worldBox.isEmpty()) return null;
  const box = worldBox.clone().applyMatrix4(rootInv); // -> root space
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  return {
    obj,
    w: size.x,          // footprint X extent
    d: size.z,          // footprint Z extent
    h: size.y,          // height (Y)
    center,             // root-space AABB centre
    minBed: box.min.y,  // current lowest Y
  };
}

// Move/rotate one object so its footprint lands at placement pl and it sits on
// the bed (min.y = 0). Works in root space; obj.position is root-space because
// the object is a direct child of the root.
function applyPlacement(p, pl) {
  const obj = p.obj;
  if (p.rotated) {
    // 90° turn around the vertical (Y) line through the AABB centre, so the
    // footprint swaps X/Z in place and the centre/minBed are unchanged.
    const c = p.center;
    const m = new THREE.Matrix4().compose(obj.position, obj.quaternion, obj.scale);
    const toOrigin = new THREE.Matrix4().makeTranslation(-c.x, 0, -c.z);
    const rot = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    const back = new THREE.Matrix4().makeTranslation(c.x, 0, c.z);
    m.premultiply(toOrigin).premultiply(rot).premultiply(back);
    m.decompose(obj.position, obj.quaternion, obj.scale);
  }
  // Centre the footprint in its cell and drop the part onto the bed.
  const targetX = pl.x + pl.w / 2;
  const targetZ = pl.z + pl.d / 2;
  obj.position.x += targetX - p.center.x;
  obj.position.z += targetZ - p.center.z;
  obj.position.y += 0 - p.minBed;
  obj.updateMatrixWorld(true);
}

// Nest every scene object onto a plate as one undoable step. options:
// { plateWidth, plateDepth, partClearance, borderClearance, allowRotate,
//   autoFit, sortVariant }. Returns { placed, overflow, plate, variant }.
export function nestObjects(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const root = viewer.model;
  if (!root) throw new Error('Scene is empty');
  const objects = viewer.getObjects();
  if (objects.length === 0) throw new Error('No objects to nest');

  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const parts = [];
  for (const obj of objects) {
    const f = partFacts(obj, rootInv);
    if (f) parts.push(f);
  }
  if (parts.length === 0) throw new Error('Objects have no geometry');

  const allowRotate = options.allowRotate !== false;
  for (const p of parts) {
    const o = chooseOrientation(p.w, p.d, allowRotate);
    p.fw = o.w; p.fd = o.d; p.rotated = o.rotated;
  }

  const clearance = Math.max(0, options.partClearance ?? 0);
  const border = Math.max(0, options.borderClearance ?? 0);
  const footprints = parts.map((p) => ({ w: p.fw, d: p.fd }));

  const variant = options.sortVariant && SORT_VARIANTS.includes(options.sortVariant)
    ? options.sortVariant
    : 'area-desc';

  const plate = options.autoFit
    ? autoFitPlate(footprints, clearance, border, variant)
    : {
        width: Math.max(options.plateWidth ?? 6, 1e-3),
        depth: Math.max(options.plateDepth ?? 6, 1e-3),
        border,
      };

  const { placements, overflow } = packShelves(footprints, plate, clearance, variant);

  sceneManager.mutate(() => {
    parts.forEach((p, i) => applyPlacement(p, placements[i]));
  });

  return { placed: parts.length, overflow, plate, variant };
}