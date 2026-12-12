import * as THREE from 'three';
import { packGeometry, transferList, unpackGeometry } from './geometry-job.js';
import { materialize } from './operations.js';
import { showProgress, setProgress, hideProgress, progressVisible } from './progress.js';

import { desktopEngine } from './engine.js';
import { nativeMeshes,surface,reindex } from './native-mesh.js';

let worker;

export async function buildVariant(source, steps, mm) {
  if (progressVisible()) throw Error('Finish the current operation first');
  const active=steps.filter(step=>step.enabled!==false);
  if (desktopEngine() && active.length===1) {
    const {type,value}=active[0];
    if (type==='Weld (mm)') {
      const {result}=await reindex(materialize(source),'repair',{tolerance:value/mm});
      return new THREE.Mesh(result,new THREE.MeshStandardMaterial());
    }
    if (type==='Hollow (mm)' || type==='Drained shell (mm)') {
      const {parts}=await nativeMeshes('hollow',[source],{
        thickness:value/mm,drains:type==='Drained shell (mm)',drainRadius:1.5/mm,drainCount:2
      });
      return new THREE.Mesh(surface(parts[0]),new THREE.MeshStandardMaterial());
    }
  }
  const start = performance.now();
  try {
    return await new Promise((resolve,reject) => {
      function stop(error) {
        worker?.terminate();
        worker = null;
        reject(error);
      }
      showProgress({ title:'Building variant', text:source.name, onCancel:() => stop(Error('Cancelled')) });
      const mesh = packGeometry(materialize(source));
      worker ||= new Worker(new URL('./modifier-worker.js',import.meta.url),{type:'module'});
      worker.onmessage = ({ data }) => {
        if (data.error) return reject(Error(data.error));
        if (data.result) {
          resolve(new THREE.Mesh(unpackGeometry(data.result), new THREE.MeshStandardMaterial()));
          return;
        }
        const elapsed = (performance.now() - start) / 1000;
        const remaining = Math.ceil(elapsed * (1 - data.progress) / data.progress);
        setProgress(data.progress, remaining > 0 ? 'About ' + remaining + ' s remaining' : 'Finishing');
      };
      worker.onerror = e => stop(Error(e.message));
      worker.postMessage({mesh, steps, mm},transferList(mesh));
    });
  } finally {
    if (worker) worker.onmessage = worker.onerror = null;
    hideProgress();
  }
}
