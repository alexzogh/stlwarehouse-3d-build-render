import { transfer } from './correspondence.js';
import * as THREE from 'three';
import { packGeometry, transferList, unpackGeometry } from './geometry-job.js';
import { materialize } from './operations.js';
import { showProgress, setProgress, hideProgress, progressVisible } from './progress.js';

import { desktopEngine } from './engine.js';
import { nativeMeshes,surface,reindex } from './native-mesh.js';

const nativeSteps = new Set(['Weld (mm)', 'Hollow (mm)', 'Drained shell (mm)']);

// Run adjacent browser-only steps in one transfer. Native steps always use
// the preceding result, including when the original is hidden by a variant.
export async function buildVariant(source, steps, mm) {
  if (progressVisible()) throw Error('Finish the current operation first');
  const active = steps.filter(step => step.enabled !== false);
  if (!(mm > 0 && Number.isFinite(mm)) ||
      active.some(step => !Number.isFinite(step.value) || step.value <= 0)) {
    throw Error('Choose a modifier and enter a positive value');
  }
  const native = desktopEngine();
  const useNative = step => native && nativeSteps.has(step.type);
  const meshes = [];
  source.traverse(o=>{if(o.isMesh && !o.userData.isEdgeOverlay) meshes.push(o)});
  const single = meshes.length===1 ? meshes[0] : null;
  let geometry = materialize(source);
  if (single?.geometry.attributes.uv && single.material?.map) geometry.setAttribute('uv',single.geometry.attributes.uv.clone());
  let reviewFaces = 0;
  let worker, rejectJob, cancelled = false;
  const onCancel = () => {
    cancelled = true;
    worker?.terminate();
    rejectJob?.(Error('Cancelled'));
  };
  showProgress({ title:'Building variant', text:source.name, onCancel });
  try {
    for (let i = 0; i < active.length;) {
      const {type,value} = active[i];
      let next;
      const preserve = geometry.attributes.color || geometry.attributes.uv;
      const reference = preserve && /Weld|Hollow|shell|Rebuild|Repair/i.test(type) ? geometry.clone() : null;
      if (useNative(active[i])) {
        if (type === 'Weld (mm)') {
          next = (await reindex(geometry,'repair',{tolerance:value/mm})).result;
        } else {
          const {parts} = await nativeMeshes('hollow',[new THREE.Mesh(geometry)],{
            thickness:value/mm, drains:type==='Drained shell (mm)', drainRadius:1.5/mm, drainCount:2
          });
          next = surface(parts[0]);
        }
        i++;
      } else {
        const start = i;
        if (preserve) i++;
        else while (i < active.length && !useNative(active[i])) i++;
        const group = active.slice(start,i).map(step => ({...step,enabled:true}));
        const mesh = packGeometry(geometry);
        worker ||= new Worker(new URL('./modifier-worker.js',import.meta.url),{type:'module'});
        next = await new Promise((resolve,reject) => {
          rejectJob = reject;
          worker.onerror = event => reject(Error(event.message));
          worker.onmessage = ({data}) => {
            if (data.error) reject(Error(data.error));
            else if (data.result) resolve(unpackGeometry(data.result));
            else setProgress((start + data.progress * group.length) / active.length);
          };
          worker.postMessage({mesh, steps:group, mm},transferList(mesh));
        });
        rejectJob = null;
      }
      geometry.dispose();
      if (reference && typeof Worker === 'undefined') {
        const mapped = transfer(new THREE.Mesh(reference),new THREE.Mesh(next),0.25/mm,new THREE.Color(0xff00ff));
        reference.dispose();
        next.dispose();
        reviewFaces += mapped.review;
        next = mapped.mesh.geometry;
      } else if (reference) {
        const before = packGeometry(reference), mesh = packGeometry(next);
        worker ||= new Worker(new URL('./modifier-worker.js',import.meta.url),{type:'module'});
        const mapped = await new Promise((resolve,reject)=>{
          rejectJob = reject;
          worker.onerror = event=>reject(Error(event.message));
          worker.onmessage = ({data})=>data.error ? reject(Error(data.error)) : resolve(data);
          worker.postMessage({mesh, reference:before, mm},[...transferList(before),...transferList(mesh)]);
        });
        rejectJob = null;
        reference.dispose();
        next.dispose();
        reviewFaces += mapped.review;
        next = unpackGeometry(mapped.result);
      }
      geometry = next;
      if (cancelled) throw Error('Cancelled');
      setProgress(i / active.length);
    }
    const result = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors:!!geometry.attributes.color, map:geometry.attributes.uv ? single?.material?.map || null : null
    }));
    result.userData.reviewFaces = reviewFaces;
    return result;
  } catch (error) {
    geometry.dispose();
    throw error;
  } finally {
    worker?.terminate();
    if (!cancelled) hideProgress();
  }
}
