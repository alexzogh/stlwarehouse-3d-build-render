// Parents precede children so a failed rebuild never requires a partial scene edit.
export function descendants(source, objects) {
  const id = source.userData.sourceId;
  if (!id) return [];
  const children = new Map(), owners = new Map();
  for (const o of objects) {
    const {basedOn,sourceId,recipe} = o.userData;
    if (sourceId) owners.set(sourceId,(owners.get(sourceId)||0)+1);
    if (!basedOn || !recipe) continue;
    if (!children.has(basedOn)) children.set(basedOn,[]);
    children.get(basedOn).push(o);
  }
  const queue = [source], seen = new Set();
  for (const o of queue) {
    const key = o.userData.sourceId;
    if (!key) continue;
    if (seen.has(key) || owners.get(key)>1) throw Error('Cycle or duplicate variant ID');
    seen.add(key);
    for (const child of children.get(key)||[]) queue.push(child);
  }
  return queue.slice(1);
}
