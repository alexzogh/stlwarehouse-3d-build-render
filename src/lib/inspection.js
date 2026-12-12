import {desktopEngine,runEngine} from './engine.js';
import * as THREE from 'three';
import { materialize } from './operations.js';

function triangles(source) {
  const g = materialize(source);
  if (!g.index) return g;
  const flat = g.toNonIndexed();
  g.dispose();
  return flat;
}

export async function inspect(source, other, wall, mm, progress, signal) {
  const geometry = triangles(source);
  const native = desktopEngine();
  const worker = native ? null : new Worker(new URL('./inspection-worker.js', import.meta.url), { type: 'module' });
  try {
    const result = native ? await nativeSamples(geometry,other,mm,wall,signal) : await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('Inspection cancelled')), { once: true });
      worker.onerror = e => reject(Error(e.message));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error));
        else if ('progress' in data) progress(data.progress);
        else resolve(data);
      };
      const positions = geometry.attributes.position.array;
      const reference = other && triangles(other).attributes.position.array;
      worker.postMessage({ positions, reference, wall, mm });
    });
    geometry.setAttribute('color', new THREE.BufferAttribute(result.colors, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true }));
    const legend = other ? 'Green < 0.01 mm, orange below threshold, red above'
      : result.thin + ' thin faces (red), orange marginal, green passing, blue thick';
    return { mesh, report: result.changes + 'Face-center samples: ' + result.min.toFixed(3) + ' to ' + result.max.toFixed(3) +
      ' mm · ' + result.unknown + ' unresolved (gray). ' + legend };
  } finally {
    worker?.terminate();
  }
}

export function paintMask(source, slope, paint) {
  const geometry = triangles(source);
  const { position } = geometry.attributes;
  const colors = geometry.attributes.color || new THREE.BufferAttribute(new Float32Array(position.count * 3).fill(1), 3);
  const normal = new THREE.Vector3();
  const triangle = new THREE.Triangle();
  const color = new THREE.Color(paint);
  let count = 0;
  for (let i = 0; i < position.count; i += 3) {
    triangle.a.fromBufferAttribute(position, i);
    triangle.b.fromBufferAttribute(position, i + 1);
    triangle.c.fromBufferAttribute(position, i + 2);
    if (triangle.getNormal(normal).y < Math.cos(slope * Math.PI / 180)) continue;
    for (let j = i; j < i + 3; j++) colors.setXYZ(j, color.r, color.g, color.b);
    count++;
  }
  if (!count) throw Error('No faces within this angle from vertical');
  geometry.setAttribute('color', colors);
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true }));
}

export function filamentParts(source, slots) {
  const geometry = triangles(source);
  const { position, color } = geometry.attributes;
  if (!color) throw Error('Paint the model before separating filament slots');
  const bins = slots.map(() => []);
  const sample = new THREE.Color();
  for (let i = 0; i < position.count; i += 3) {
    sample.setRGB(0,0,0);
    for (let j = i; j < i + 3; j++) sample.add(new THREE.Color().fromBufferAttribute(color, j));
    sample.multiplyScalar(1 / 3);
    const distances = slots.map(c => (c.r-sample.r)**2 + (c.g-sample.g)**2 + (c.b-sample.b)**2);
    const bin = bins[distances.indexOf(Math.min(...distances))];
    for (let j = i; j < i + 3; j++) bin.push(position.getX(j), position.getY(j), position.getZ(j));
  }
  return bins.flatMap((array, i) => {
    if (!array.length) return [];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(array, 3));
    const part = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: slots[i] }));
    part.name = 'Filament ' + (i + 1);
    part.userData.matColor = '#' + slots[i].getHexString();
    return [part];
  });
}

async function nativeSamples(geometry,other,mm,wall,signal) {
  const objects = [new THREE.Mesh(geometry)];
  if (other) objects.push(other);
  const {bytes, triangleCount}=await runEngine(other ? 'compare' : 'walls',{objects,params:{mm}});
  if(signal.aborted) throw Error('Inspection cancelled');
  let changes = '';
  if (other) {
    const delta = new DataView(bytes.buffer,bytes.byteOffset,32);
    const size = [0,8,16].map(offset => (delta.getFloat64(offset,true)*mm).toFixed(2));
    const volume = delta.getFloat64(24,true)*mm**3/1000;
    const faces = 2*geometry.attributes.position.count/3 - triangleCount;
    changes = 'Change from reference: '+size.join(' \u00d7 ')+' mm (XYZ), '+
      volume.toFixed(3)+' cm\u00b3, '+faces+' triangles. ';
  }
  const offset = other ? 32 : 0;
  const samples=new Float32Array(bytes.buffer,bytes.byteOffset+offset,(bytes.length-offset)/4);
  if (samples.length*3 !== geometry.attributes.position.count) throw Error('Incomplete inspection result');
  let min=Infinity,max=0,thin=0,unknown=0;
  const colors=new Float32Array(samples.length*9);
  const color=new THREE.Color();
  samples.forEach((v,i)=>{
    if (v<0) unknown++;
    else { min=Math.min(min,v);max=Math.max(max,v);if(v<wall) thin++; }
    if (other) color.set(v<0.01?'#41b980':v<wall?'#edaa30':'#e44545');
    else color.set(v<0?'#888888':v<wall?'#ed3030':v<wall*1.2?'#ffa600':v>wall*4?'#338aff':'#32be7a');
    for(let j=0;j<9;j+=3) color.toArray(colors,9*i+j);
  });
  if(!Number.isFinite(min)) throw Error('No opposing faces found. Check normals or repair the mesh.');
  return {min,max,unknown,thin,colors,changes};
}
