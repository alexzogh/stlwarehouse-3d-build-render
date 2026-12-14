import { packGeometry, transferList, unpackGeometry } from './geometry-job.js';
import { applySteps } from './modifiers.js';

import { transfer } from './correspondence.js';
import { Mesh, Color } from 'three';

self.onmessage = ({ data: { mesh, steps, mm, reference } }) => {
  try {
    if (reference) {
      const base = new Mesh(unpackGeometry(reference));
      const target = new Mesh(unpackGeometry(mesh));
      const mapped = transfer(base,target,0.25/mm,new Color(0xff00ff));
      const result = packGeometry(mapped.mesh.geometry);
      self.postMessage({result,review:mapped.review},transferList(result));
      return;
    }
    const geometry = applySteps(unpackGeometry(mesh),steps,mm,progress => self.postMessage({progress}));
    const result = packGeometry(geometry);
    self.postMessage({result},transferList(result));
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
