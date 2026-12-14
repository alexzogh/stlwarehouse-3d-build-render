import {buildVariant} from '../src/lib/modifier-jobs.js';
import {inspect} from '../src/lib/inspection.js';
import * as T from 'three';
import assert from 'node:assert/strict';
import {zipSync, strToU8,unzipSync,strFromU8} from 'fflate';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {nativeMeshes,surface,reindex} from '../src/lib/native-mesh.js';
import {readNativeAssembly} from '../src/lib/viewer.js';
import {build3MF,packageOptions} from '../src/lib/threemf-export.js';
import {runEngine} from '../src/lib/engine.js';
import {analyzeObject} from '../src/lib/build/printability.js';
const dir=mkdtempSync(join(tmpdir(),'studio-solids-'));
const cli='src-tauri/target/'+(process.argv.includes('--debug')?'debug':'release')+'/examples/engine-check'+(process.platform==='win32'?'.exe':'');
globalThis.window={__TAURI_INTERNALS__:{transformCallback(){},invoke(cmd,bytes){
  assert.equal(cmd,'run_engine');
  writeFileSync(join(dir,'in'),bytes);
  execFileSync(cli,[join(dir,'in'),join(dir,'out')],{stdio:'pipe',timeout:30000});
  return new Uint8Array(readFileSync(join(dir,'out')));
}}};
try {
  const a=new T.Mesh(new T.BoxGeometry(10,10,10));
  const b=a.clone();b.position.x=5;
  const stats=part=>analyzeObject(new T.Mesh(surface(part)));
  for (const [op,volume] of [['union',1.5],['intersect',0.5],['subtract',0.5]]) {
    const {parts}=await nativeMeshes(op,[a,b]);
    assert.ok(Math.abs(stats(parts[0]).volCm3-volume)<1e-8);
    assert.equal(stats(parts[0]).edges.boundary,0);
    console.log(op,'volume',volume);
  }
  const {parts}=await nativeMeshes('segment',[a],{limits:[5,10,5],order:'xyz'});
  assert.equal(parts.length,4);
  for(const p of parts) assert.ok(Math.abs(stats(p).volCm3-0.25)<1e-8);
  for (const type of ['magnet','dowel','screw']) {
    const block=new T.Mesh(new T.BoxGeometry(100,50,40));
    const split=await nativeMeshes('segment',[block],{limits:[60,50,40],order:'xyz',
      connector:{type,size:4,depth:6,clearance:0.2}});
    assert.equal(split.parts.length,2);
    for(const piece of split.parts) {
      const info=stats(piece);
      assert.equal(info.edges.boundary,0);
      assert.ok(info.dims.w<=60);
      assert.ok(info.tris>12);
    }
  }
  const hollow=await nativeMeshes('hollow',[a],{thickness:1});
  assert.ok(Math.abs(stats(hollow.parts[0]).volCm3-0.488)<0.001);
  const drained=await nativeMeshes('hollow',[a],{thickness:1,drains:true,drainCount:2,drainRadius:0.5});
  assert.ok(stats(drained.parts[0]).volCm3<0.488);
  assert.equal(stats(drained.parts[0]).edges.boundary,0);
  const compare=(target,ref,mm)=>inspect(target,ref,1,mm,()=>{},new AbortController().signal);
  assert.match((await compare(a,b,2)).report,/0\.000 to 10\.000 mm/);
  const inner=new T.Mesh(new T.BoxGeometry(8,8,8));
  const report=(await compare(inner,a,2)).report;
  assert.match(report,/-4\.00 .* -4\.00 .* -4\.00 mm .* -3\.904 cm/);
  assert.match(report,/2\.000 to 2\.000 mm/);
  globalThis.document={getElementById:()=>null};
  const hidden=a.clone();
  hidden.visible=false;
  hidden.geometry=hidden.geometry.clone();
  const color=new Float32Array(hidden.geometry.attributes.position.count*3).fill(0.4);
  hidden.geometry.setAttribute('color',new T.BufferAttribute(color,3));
  const recipe=[{type:'Weld (mm)',value:0.001,enabled:true},{type:'Hollow (mm)',value:2,enabled:true}];
  const result=await buildVariant(hidden,recipe,2);
  assert.ok(result.geometry.attributes.color && result.userData.reviewFaces>0);
  assert.ok(Math.abs(analyzeObject(result).volCm3-0.488)<0.001);
  await assert.rejects(buildVariant(hidden,[{...recipe[0],value:-1}],2),/positive/);
  delete globalThis.document;
  const walls=await runEngine('walls',{objects:[a]});
  for (const d of new Float32Array(walls.bytes.buffer)) assert.ok(Math.abs(d-10)<0.001);
  const group=new T.Group();
  b.position.y=20;group.add(a,b);
  const pillars=await nativeMeshes('supports',[group]);
  assert.ok(pillars.meta.pillars>0);
  assert.equal(stats(pillars.parts[0]).edges.boundary,0);
  const dense=await nativeMeshes('subdivide',[a],{levels:2});
  assert.equal(stats(dense.parts[0]).tris,192);
  const fixed=await reindex(a.geometry.toNonIndexed(),'repair',{tolerance:0.0001});
  assert.equal(fixed.result.attributes.position.count,8);
  assert.equal(fixed.welded,28);
  const sphere=new T.SphereGeometry(10,64,32);
  if (!process.argv.includes('--debug') || process.env.TEST_SDF) {
    const ball=new T.Mesh(sphere);
    const {parts}=await nativeMeshes('hollow',[ball],{thickness:2});
    const shell=stats(parts[0]);
    assert.ok(Math.abs(shell.volCm3-2.044)<0.04,'Sphere shell '+shell.volCm3);
    assert.equal(shell.edges.boundary,0);
  }
  const reduced=await reindex(sphere,'simplify',{ratio:0.5,optimize:true});
  assert.ok(reduced.result.index.count<sphere.index.count*0.6);
  const units = {millimeter:1, centimeter:10, inch:25.4, foot:304.8, meter:1000, micron:0.001};
  for (const [unit,scale] of Object.entries(units)) {
    const box = new T.Mesh(new T.BoxGeometry(100,40,30));
    const colors = new Float32Array(box.geometry.attributes.position.count * 3).fill(0.75);
    box.geometry.setAttribute('color',new T.BufferAttribute(colors,3));
    // Convert exact millimeter coordinates after XML generation to avoid premature rounding.
    const files = unzipSync(build3MF([box]).bytes);
    const path = '3D/3dmodel.model';
    files[path] = strToU8(strFromU8(files[path])
      .replace(/([xyz])="([\d.-]+)"/g,(_,axis,v)=>axis+'="'+(Number(v)/scale)+'"')
      .replace('unit="millimeter"','unit="'+unit+'"')
      .replace('<item ','<item transform="-1 0 0 0 1 0 0 0 1 2 0 0" '));
    let input = zipSync(files);
    for (let i=0; i<5; i++) {
      const obj = readNativeAssembly((await runEngine('read-3mf',{files:{input}})).bytes);
      const bounds = new T.Box3().setFromObject(obj);
      const dims = bounds.getSize(new T.Vector3()).toArray();
      const center = bounds.getCenter(new T.Vector3()).x;
      assert.ok(Math.abs(center-2*scale)<0.0002,unit+' '+center);
      assert.ok(dims.every((v,k)=>Math.abs(v-[100,40,30][k])<0.0002),unit+' '+dims);
      assert.ok(obj.children[0].geometry.attributes.color);
      input = (await runEngine('3mf',packageOptions([obj]))).bytes;
    }
    console.log(unit, 'passed five native round trips');
  }
  const files=unzipSync(build3MF([a]).bytes);
  files['3D/Objects/part.model']=files['3D/3dmodel.model'];
  files['3D/3dmodel.model']=strToU8('<model unit="inch" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources><object id="2"><components><component p:path="/3D/Objects/part.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object></resources><build><item objectid="2"/></build></model>');
  const read=()=>runEngine('read-3mf',{files:{input:zipSync(files)}});
  const {bytes}=await read();
  const size=new DataView(bytes.buffer).getUint32(0,true);
  const xyz=new Float32Array(bytes.buffer,4+Math.ceil(size/4)*4,108);
  const xs=xyz.filter((_,i)=>i%3===0);
  assert.ok(Math.abs(Math.min(...xs)-45.8)<1e-4 && Math.abs(Math.max(...xs)-55.8)<1e-4);
  files['3D/3dmodel.model']=strToU8(strFromU8(files['3D/3dmodel.model']).replace('/3D/Objects/part.model','/3D/3dmodel.model'));
  await assert.rejects(read);
  console.log('Native split, hollow, supports, wall thickness, repair, subdivision, simplification and external 3MF components passed');
}finally{rmSync(dir,{recursive:true,force:true});}
