// Parametric primitives (the shape gallery).
// Each factory returns a THREE.Mesh with unit-ish size, centered at origin,
// ready to be added to the scene via viewer.addObject().
import * as THREE from 'three';

export const PrimitiveTypes = [
  { id: 'box', label: 'Cube' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'cone', label: 'Cone' },
  { id: 'torus', label: 'Torus' },
  { id: 'capsule', label: 'Capsule' },
  { id: 'icosphere', label: 'Icosphere' },
  { id: 'torusknot', label: 'Torus knot' },
  { id: 'plane', label: 'Plane' },
  { id: 'tube', label: 'Tube (helix)' },
];

// params: { segments (quality), size }
export function makePrimitive(type, params = {}) {
  const q = Math.max(3, Math.round(params.segments ?? 32));
  let geometry;
  switch (type) {
    case 'box':
      geometry = new THREE.BoxGeometry(1.4, 1.4, 1.4, 1, 1, 1);
      break;
    case 'sphere':
      geometry = new THREE.SphereGeometry(0.9, q, Math.max(3, q >> 1));
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(0.7, 0.7, 1.6, q, 1, false);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(0.8, 1.6, q, 1, false);
      break;
    case 'torus':
      geometry = new THREE.TorusGeometry(0.7, 0.28, Math.max(8, q >> 1), q);
      break;
    case 'capsule':
      geometry = new THREE.CapsuleGeometry(0.5, 1.0, 8, Math.max(8, q >> 1));
      break;
    case 'icosphere':
      geometry = new THREE.IcosahedronGeometry(0.9, Math.min(4, Math.max(1, Math.round((params.detail ?? 2)))));
      break;
    case 'torusknot':
      geometry = new THREE.TorusKnotGeometry(0.65, 0.22, q * 2, Math.max(8, q >> 1));
      break;
    case 'plane':
      geometry = new THREE.PlaneGeometry(2, 2, q, q);
      break;
    case 'tube': {
      // Helix tube — a custom curve swept with TubeGeometry.
      class HelixCurve extends THREE.Curve {
        getPoint(t) {
          const turns = 3;
          const angle = t * Math.PI * 2 * turns;
          const radius = 0.6;
          const height = 1.6;
          return new THREE.Vector3(
            Math.cos(angle) * radius,
            (t - 0.5) * height,
            Math.sin(angle) * radius
          );
        }
      }
      geometry = new THREE.TubeGeometry(new HelixCurve(), q * 2, 0.16, 12, false);
      break;
    }
    default:
      throw new Error(`Unknown primitive: ${type}`);
  }
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}