import { packGeometry, transferList, unpackGeometry } from './geometry-job.js';
import { applySteps } from './modifiers.js';

self.onmessage = ({ data: { mesh, steps, mm } }) => {
  try {
    const geometry = applySteps(unpackGeometry(mesh),steps,mm,progress => self.postMessage({progress}));
    const result = packGeometry(geometry);
    self.postMessage({result},transferList(result));
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
