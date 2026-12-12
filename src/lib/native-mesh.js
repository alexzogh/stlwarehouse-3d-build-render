import * as THREE from 'three';
import { runEngine } from './engine.js';
import { eachMesh, triangleCount } from './build/meshops.js';

// The header is padded to a 32-bit boundary. Every mesh record contains
// float count, index count, XYZ data and indices (all little endian).
export async function nativeMeshes(operation, objects, params) {
  const {bytes,triangleCount:trianglesBefore} = await runEngine(operation,{objects,params});
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let at = 4 + view.getUint32(0,true);
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4,at)));
  const parts = [];
  while (at < bytes.length) {
    const n = view.getUint32(at,true);
    const k = view.getUint32(at+4,true);
    at += 8;
    const positions = new Float32Array(bytes.buffer,bytes.byteOffset+at,n);
    at += n*4;
    const indices = new Uint32Array(bytes.buffer,bytes.byteOffset+at,k);
    at += k*4;
    parts.push({positions,indices});
  }
  return {meta,parts,trianglesBefore};
}

export function surface({positions,indices}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(positions,3));
  g.setIndex(new THREE.BufferAttribute(indices,1));
  g.computeVertexNormals();
  return g;
}

// Compact the remapped vertices while retaining paint, UVs and custom attributes.
export async function reindex(g,operation,params) {
  if (g.morphAttributes.position)
    throw Error('Separate morph targets or multiple materials before editing');
  const {meta,parts} = await nativeMeshes(operation,[new THREE.Mesh(g)],params);
  const source = [];
  const map = new Int32Array(g.attributes.position.count).fill(-1);
  const ids = parts[0].indices;
  for (let i=0;i<ids.length;i++) {
    const id=ids[i];
    if (map[id]<0) {map[id]=source.length; source.push(id);}
    ids[i]=map[id];
  }
  const result=new THREE.BufferGeometry();
  result.setIndex(new THREE.BufferAttribute(ids,1));
  for (const [name,attr] of Object.entries(g.attributes)) {
    if (name==='normal') continue;
    const a=attr.isInterleavedBufferAttribute?attr.clone():attr;
    const values = new a.array.constructor(source.length*a.itemSize);
    for (let i=0;i<source.length;i++)
      for (let c=0;c<a.itemSize;c++) values[i*a.itemSize+c]=a.array[source[i]*a.itemSize+c];
    result.setAttribute(name,new THREE.BufferAttribute(values,a.itemSize,a.normalized));
  }
  result.computeVertexNormals();
  return {result,...meta,unused:g.attributes.position.count-source.length-meta.welded};
}

export async function editMeshes(manager,object,operation,params) {
  const meshes=[];
  eachMesh(object,m=>meshes.push([m,m.geometry]));
  const pending=[];
  const report={before:0,after:0,welded:0,degenerate:0,unused:0};
  for(const [mesh,g] of meshes) {
    if (Array.isArray(mesh.material) && mesh.material.length>1) throw Error('Separate materials before this edit');
    const change=await reindex(g,operation,params);
    report.before+=triangleCount(g);
    report.after+=triangleCount(change.result);
    for(const key of ['welded','degenerate','unused']) report[key]+=change[key];
    pending.push([mesh,change.result]);
  }
  if(manager.viewer.selected!==object || meshes.some(([mesh,g])=>mesh.geometry!==g))
    throw Error('The selection changed during processing');
  manager.mutate(()=>{for(const [mesh,geometry] of pending) mesh.geometry=geometry;},operation);
  return report;
}

export async function prepareMesh(manager,operation,params) {
  const viewer=manager.viewer, obj=viewer.selected;
  const {meta,parts,trianglesBefore}=await nativeMeshes(operation,[obj],params);
  if(viewer.selected!==obj) throw Error('Selection changed');
  if (!parts.length) return {...meta,triangles:0,trianglesBefore};
  const supports=operation==='supports';
  const geometry=surface(parts[0]);
  const mat=supports ? new THREE.MeshStandardMaterial({color:0x8b93a5,roughness:0.85})
    : obj.material?.clone?.() || new THREE.MeshStandardMaterial();
  const mesh=new THREE.Mesh(geometry,mat);
  mesh.castShadow=mesh.receiveShadow=true;
  geometry.applyMatrix4(viewer.model.matrixWorld.clone().invert());
  manager.mutate(()=>{
    if(!supports) viewer.removeObject(obj);
    viewer.addObject(mesh,supports?'Supports':obj.userData.sceneName||obj.name||'Densified',{normalize:false,select:!supports});
    if(supports) mesh.material=mat;
  },operation);
  return {...meta,triangles:triangleCount(geometry),trianglesBefore};
}
