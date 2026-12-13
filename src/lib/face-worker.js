import { analyze } from './face-graph.js';
self.onmessage = ({ data: { xyz, kind, angle, seed } }) => {
  try {
    const { ids, keys } = analyze(xyz, kind, angle, seed);
    self.postMessage({ ids, keys }, [ids.buffer, keys.buffer]);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
