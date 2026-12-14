// Build with cargo build --release --manifest-path src-tauri/Cargo.toml --example engine-check
import * as T from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { enginePacket, unpackRecords } from '../src/lib/engine.js';
import { packageOptions, build3MF } from '../src/lib/threemf-export.js';
import { collectProject, projectFiles, parseProjectZip, objectsFromProject } from '../src/lib/project.js';
import { analyzeObject, nativeReport } from '../src/lib/build/printability.js';

const dir = mkdtempSync(join(tmpdir(),'studio-engine-'));
const cli = 'src-tauri/target/'+(process.argv.includes('--debug')?'debug':'release')+'/examples/engine-check' + (process.platform === 'win32' ? '.exe' : '');
function run(op, options) {
  const start = performance.now();
  const {packet,triangleCount} = enginePacket(op,options);
  const path = join(dir,'scene.'+op);
  writeFileSync(join(dir,'input'),packet);
  const ms = Number(execFileSync(cli,[join(dir,'input'),path]));
  const bytes = readFileSync(path);
  console.log(op,triangleCount,'triangles, Rust',ms,'ms, with packing, process and disk',Math.round(performance.now()-start),'ms');
  return bytes;
}
function rejects(packet, expected) {
  const input = join(dir,'invalid');
  writeFileSync(input,packet);
  assert.throws(()=>execFileSync(cli,[input,join(dir,'invalid.out')],{stdio:'pipe'}),
    error=>error.status!==0 && expected.test(error.stderr.toString()));
}

function inspect(root) {
  const options = {mmPerUnit:2,overhangDeg:50};
  const result = nativeReport(root,options,JSON.parse(run('inspect',{objects:[root],angle:50})));
  const start = performance.now();
  const js = analyzeObject(root,options);
  console.log('JS inspect',Math.round(performance.now()-start),'ms');
  for (const key of ['volCm3','areaCm2','supportPct']) assert.ok(Math.abs(result[key]-js[key])<0.001,key);
  assert.deepEqual(result.dims,js.dims);
  assert.deepEqual(result.edges,js.edges);
}
try {
  const root = new T.Group();
  root.userData.sceneName = 'Épreuve 模型 #1';
  const child = new T.Mesh(new T.BoxGeometry(100,40,30).toNonIndexed());
  child.position.x=37;
  child.scale.x=-1;
  root.add(child);
  const paint = new Float32Array(108);
  for (let i=0;i<36;i++) paint[i*3+(i%6<3?0:1)] = 1;
  child.geometry.setAttribute('color',new T.BufferAttribute(paint,3));
  const objects = [root];
  inspect(root);
  const orientations = JSON.parse(run('orient',{objects,angle:45}));
  assert.equal(orientations.totalArea,16400);
  assert.equal(orientations.candidates.length,6);
  assert.equal(orientations.candidates[0].contactArea,4000);
  assert.equal(orientations.candidates[0].overhangArea,4000);
  const stl = run('stl',{objects,scale:2});
  const packet = enginePacket('inspect',{objects}).packet;
  rejects(packet.subarray(0,packet.length-1),/Truncated/);
  const broken = Buffer.from(stl);
  broken.writeFloatLE(Infinity,96);
  rejects(enginePacket('read-stl',{files:{input:broken}}).packet,/Invalid STL coordinate/);
  rejects(enginePacket('unpack-project',{files:{input:stl}}).packet,/archive|zip/i);
  rejects(enginePacket('stl',{objects,scale:-1}).packet,/Invalid unit scale/);
  const geo = new STLLoader().parse(stl.buffer.slice(stl.byteOffset,stl.byteOffset+stl.length));
  geo.computeBoundingBox();
  assert.deepEqual(geo.boundingBox.getSize(new T.Vector3()).toArray(),[200,80,60]);
  const files = projectFiles(collectProject({getObjects:()=>objects},{mmPerUnit:10}));
  const zipped = new Uint8Array(run('save-project',{files}));
  if (process.env.STUDIO_EXCHANGE)
    writeFileSync(join(process.env.STUDIO_EXCHANGE,'fixture-v1.swh'), zipped);
  const shifted=root.clone();
  shifted.position.set(50,24,-100);
  assert.deepEqual(run('fingerprint',{objects}),run('fingerprint',{objects:[shifted]}));
  const larger=shifted.clone();
  larger.scale.setScalar(2);
  assert.notDeepEqual(run('fingerprint',{objects}),run('fingerprint',{objects:[larger]}));
  const inflated = unpackRecords(new Uint8Array(run('unpack-project',{files:{input:zipped}})));
  for (const [name,value] of Object.entries(files)) {
    if(name==='project.json') assert.deepEqual(JSON.parse(strFromU8(inflated[name])),JSON.parse(strFromU8(value)));
    else assert.deepEqual(inflated[name],value);
  }
  const project = parseProjectZip(zipped);
  assert.equal(Buffer.from(run('thumbnail-stl',{files:{input:stl}})).readUInt32BE(16),128);
  const attributes = new Float32Array(new Uint8Array(run('read-stl',{files:{input:stl}})).buffer);
  assert.deepEqual(attributes.subarray(0,108),geo.attributes.position.array);
  assert.deepEqual(attributes.subarray(108),geo.attributes.normal.array);
  const restored = objectsFromProject(project)[0].children[0];
  assert.equal(restored.position.x,37);
  assert.deepEqual(restored.geometry.attributes.color.array,paint);
  assert.equal(project.meta.mmPerUnit,10);
  const documentFields = {metadata:{Title:'A & B <prototype>', Designer:'Ana', privateKey:'omit-me'}};
  for (const archive of [run('3mf',packageOptions(objects, documentFields)),build3MF(objects, documentFields).bytes]) {
    const xml = strFromU8(unzipSync(archive)['3D/3dmodel.model']);
    const extras = { ...unzipSync(archive), 'Metadata/project_settings.config':strToU8('{"filament":"red"}') };
    const change = (files,field) => ({files:{input:zipSync(files)},params:{field,value:'B & <C>'}});
    assert.equal(Buffer.from(run('thumbnail-3mf',{files:{input:archive}})).readUInt32BE(20),128);
    const baked = unzipSync(run('scale-source-3mf',{files:{input:zipSync(extras)},params:{factor:1.5,bake:true}}));
    assert.equal(strFromU8(baked['Metadata/project_settings.config']),'{"filament":"red"}');
    const scaled = unzipSync(run('scale-source-3mf',{files:{input:zipSync(extras)},params:{factor:1.5}}));
    const scaledXml=strFromU8(scaled['3D/3dmodel.model']);
    assert.equal(scaledXml.split('<build>')[0],xml.split('<build>')[0]);
    assert.match(scaledXml,/transform="1.5 0 0 0 1.5 0 0 0 1.5 0 0 0"/);
    assert.equal(strFromU8(scaled['Metadata/project_settings.config']),'{"filament":"red"}');
    rejects(enginePacket('scale-source-3mf',{files:{input:archive},params:{factor:-1}}).packet,/scale/);
    const annotated = unzipSync(run('annotate-3mf', change(extras,'Title')));
    assert.equal(strFromU8(annotated['3D/3dmodel.model']),xml.replace('A &amp; B &lt;prototype&gt;','B &amp; &lt;C&gt;'));
    assert.equal(strFromU8(annotated['Metadata/project_settings.config']),'{"filament":"red"}');
    const added = unzipSync(run('annotate-3mf',change(extras,'Description')));
    assert.equal(strFromU8(added['3D/3dmodel.model']),xml.replace('<resources>', '<metadata name="Description">B &amp; &lt;C&gt;</metadata><resources>'));
    rejects(enginePacket('annotate-3mf',change(extras,'unit')).packet,/Unsupported document/);
    rejects(enginePacket('annotate-3mf',change({...extras,'_xmlsignatures/sig.xml':new Uint8Array()},'Title')).packet,/signed/);
    const unpacked = unpackRecords(run('unpack-3mf',{files:{input:archive}}));
    assert.equal(strFromU8(unpacked['3D/3dmodel.model']),xml);
    assert.ok(xml.includes('<metadata name="Title">A &amp; B &lt;prototype&gt;</metadata>'));
    assert.ok(!xml.includes('omit-me'));
    assert.match(xml,/unit="millimeter"/);
    assert.match(xml,/#FF0000/i);
    assert.match(xml,/#00FF00/i);
    assert.equal(xml.match(/<triangle .*?p1=/g)?.length,12);
    const box = new T.Box3();
    for (const [,x,y,z] of xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g))
      box.expandByPoint(new T.Vector3(+x,+y,+z));
    assert.deepEqual(box.min.toArray(),[-13,-20,-15]);
    assert.deepEqual(box.max.toArray(),[87,20,15]);
  }
  const prusa = process.env.PRUSA_CLI || 'C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe';
  if (existsSync(prusa)) {
    const info = execFileSync(prusa,['--datadir',join(dir,'profile'),'--info',join(dir,'scene.3mf')],{encoding:'utf8'});
    console.log(info);
    assert.match(info,/manifold\s*=\s*yes/);
    assert.match(info,/number_of_parts\s*=\s*1\b/);
    if (process.env.TEST_SLICE) {
      const output=join(dir,'box.gcode');
      execFileSync(prusa,['--datadir',join(dir,'profile'),'--export-gcode','--output',output,join(dir,'scene.3mf')]);
      const gcode=readFileSync(output,'utf8');
      const levels=[...gcode.matchAll(/^;Z:([\d.]+)/gm)].map(m=>Number(m[1]));
      assert.ok(levels.length>1);
      assert.ok(Math.abs(levels.at(-1)-30)<0.31);
      console.log('PrusaSlicer generated',levels.length,'layers, last Z',levels.at(-1));
    }
    for (const [axis,n] of Object.entries({x:100,y:40,z:30}))
      assert.equal(Number(info.match(new RegExp('size_'+axis+'\\s*=\\s*([\\d.]+)'))?.[1]),n);
  }
  if (process.env.BENCH) {
    const sphere = new T.Mesh(new T.SphereGeometry(50,1024,512));
    inspect(sphere);
    run('orient',{objects:[sphere],angle:45});
    run('3mf',packageOptions([sphere]));
    const start = performance.now();
    build3MF([sphere]);
    console.log('JS 3mf',Math.round(performance.now()-start),'ms');
  }
} finally { rmSync(dir,{recursive:true,force:true}); }
