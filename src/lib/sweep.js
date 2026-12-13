import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';

// A surface point at radius r moves at most r * deltaRadians. Certify an
// entire interval from its midpoint clearance, subdividing only near contact.
// If time or precision runs out, report the remaining interval as uncertain.
export async function firstContact(moving, fixed, pivot, axis, degrees, tolerance, budget = 512) {
  const tree = new MeshBVH(fixed, { indirect: true });
  moving.boundsTree = new MeshBVH(moving, { indirect: true });
  const pos = moving.attributes.position,
    point = new T.Vector3();
  let radius = 0;
  for (let i = 0; i < pos.count; i++) {
    point.fromBufferAttribute(pos, i).sub(pivot);
    radius = Math.max(radius, point.cross(axis).length());
  }
  const matrix = new T.Matrix4(),
    angle = T.MathUtils.degToRad(degrees);
  let queries = 0;
  const distance = (t) => {
    matrix.makeRotationAxis(axis, t * angle);
    matrix.setPosition(point.copy(pivot).applyMatrix4(matrix).negate().add(pivot));
    queries++;
    const d = tree.closestPointToGeometry(moving, matrix, {}, {}, tolerance / 4)?.distance;
    if (!Number.isFinite(d)) throw Error('Unable to bound assembly clearance');
    return d;
  };
  const span = radius * Math.abs(angle);
  const pending = [[0, 1]];
  while (pending.length) {
    const [a, b] = pending.pop(),
      mid = (a + b) / 2;
    const travel = (span * (b - a)) / 2;
    if (queries >= budget) return { state: 'unresolved', from: a * degrees, to: degrees, queries };
    if (queries && queries % 12 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    const gap = distance(mid);
    if (gap > travel + tolerance) continue;
    if (travel <= tolerance / 2 || b - a < 1e-10) {
      return {
        state: gap <= tolerance ? 'contact' : 'possible contact',
        from: a * degrees,
        to: b * degrees,
        queries,
      };
    }
    pending.push([mid, b], [a, mid]);
  }
  return { state: 'clear', queries };
}
