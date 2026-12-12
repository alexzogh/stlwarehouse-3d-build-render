import { invoke } from '@tauri-apps/api/core';

// The desktop shell provides the binary IPC transport. Pure geometry modules
// and the web preview can use their synchronous implementations independently.
export function desktopEngine() {
  return typeof globalThis.window?.__TAURI_INTERNALS__?.transformCallback === 'function';
}

function byteView(array) {
  return new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
}

function xyz(attribute) {
  if (attribute.array instanceof Float32Array && !attribute.isInterleavedBufferAttribute &&
      attribute.itemSize === 3 && !attribute.normalized) return attribute.array;
  const values = new Float32Array(attribute.count * 3);
  for (let i = 0; i < attribute.count; i++) {
    values[3*i] = attribute.getX(i);
    values[3*i+1] = attribute.getY(i);
    values[3*i+2] = attribute.getZ(i);
  }
  return values;
}

export function enginePacket(operation, { objects = [], files = {}, scale = 1, angle, objectColor, params } = {}) {
  const chunks = [];
  const header = { operation, files: [], objects: [], scale, angle, params };
  for (const [name, bytes] of Object.entries(files)) {
    header.files.push([name, bytes.byteLength]);
    chunks.push(byteView(bytes));
  }
  let triangles = 0;
  let vertices = 0;
  for (const root of objects) {
    root.updateWorldMatrix(true,true);
    const parts = [];
    root.traverseVisible(mesh => {
      if (!mesh.isMesh || mesh.userData.isEdgeOverlay) return;
      const { index, attributes } = mesh.geometry;
      const position = attributes.position;
      if (!position?.count) return;
      const paint = objectColor && attributes.color;
      if (paint && paint.count !== position.count) throw Error('Paint and vertex counts differ');
      chunks.push(byteView(xyz(position)));
      if (index) {
        const ids = index.array instanceof Uint32Array ? index.array : Uint32Array.from(index.array);
        chunks.push(byteView(ids));
      }
      if (paint) chunks.push(byteView(xyz(paint)));
      parts.push({ vertices: position.count, indices: index?.count || 0,
        matrix: mesh.matrixWorld.toArray(), painted: !!paint });
      triangles += (index?.count ?? position.count) / 3;
      vertices += position.count;
    });
    if (parts.length) header.objects.push({
      name: root.userData.sceneName || root.name || 'Object ' + (header.objects.length+2),
      color: objectColor?.(root), parts,
    });
  }
  if (['inspect','orient','stl','3mf'].includes(operation) && !header.objects.length) throw Error('No visible meshes');
  const metadata = new TextEncoder().encode(JSON.stringify(header));
  const packet = new Uint8Array(chunks.reduce((sum,chunk) => sum+chunk.length,4+metadata.length));
  new DataView(packet.buffer).setUint32(0,metadata.length,true);
  packet.set(metadata,4);
  let offset = 4 + metadata.length;
  for (const chunk of chunks) {
    packet.set(chunk,offset);
    offset += chunk.length;
  }
  return { packet, objectCount:header.objects.length, triangleCount:triangles, vertexCount:vertices };
}

export async function runEngine(operation, options) {
  const { packet, ...counts } = enginePacket(operation, options);
  let bytes;
  try { bytes = new Uint8Array(await invoke('run_engine',packet)); }
  catch (error) { throw new Error(String(error)); }
  return { ...counts, bytes };
}

export async function nativeZip(files) {
  return (await runEngine('zip',{files})).bytes;
}

export async function extractArchive(kind, input) {
  const {bytes} = await runEngine('unpack-'+kind,{files:{input}});
  return unpackRecords(bytes);
}

export function unpackRecords(bytes) {
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const decoder = new TextDecoder();
  const files = Object.create(null);
  let offset = 0;
  while (offset < bytes.length) {
    const nameLength = view.getUint32(offset,true);
    const size = view.getUint32(offset+4,true);
    offset += 8;
    const name = decoder.decode(bytes.subarray(offset,offset+nameLength));
    offset += nameLength;
    if (name in files || offset+size > bytes.length) throw Error('Invalid archive record');
    files[name] = bytes.subarray(offset,offset+size);
    offset += size;
  }
  return files;
}
