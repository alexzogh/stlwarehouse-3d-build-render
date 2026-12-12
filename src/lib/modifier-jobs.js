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
  let geometry = materialize(source);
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
        while (i < active.length && !useNative(active[i])) i++;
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
      geometry = next;
      if (cancelled) throw Error('Cancelled');
      setProgress(i / active.length);
    }
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  } catch (error) {
    geometry.dispose();
    throw error;
  } finally {
    worker?.terminate();
    if (!cancelled) hideProgress();
  }
}
