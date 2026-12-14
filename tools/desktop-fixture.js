(async () => {
  const ipc = window.__TAURI_INTERNALS__;
  const send = ipc.invoke.bind(ipc);
  const folder = __OUTPUT_DIRECTORY__;
  const wait = async predicate => {
    // Native debug builds can spend over a minute on a million-triangle save.
    for (let i=0;i<2400;i++) {
      if (predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Desktop test timed out');
  };
  try {
    await wait(()=>window.__psv);
    // Only explicit saves belong in this isolated host. Its temporary profile
    // has no checkpoint_bytes handler. studio-browser-test exercises autosave.
    document.getElementById('autosave-enabled').checked = false;
    const {viewer, THREE,texture} = window.__psv;
    const status=id=>document.getElementById(id).textContent;
    if (typeof ipc.transformCallback!=='function') throw Error('Desktop engine unavailable');
    const mac = /^Mac/.test(navigator.platform);
    const elapsed = start => Math.round(performance.now() - start);
    const metrics = {};
    const click=id=>document.getElementById(id).click();
    const saveTestFile = async (destination, data) => {
      const descriptor = new TextEncoder().encode(JSON.stringify(destination));
      const headers = {'x-studio-output': btoa(String.fromCharCode(...descriptor))};
      await send('write_output', data, {headers});
    };
    const phase = __RESTART__;
    if (phase) {
      const input=folder+'/Bâtch fixtures #1';
      if (phase==='interrupt') {
        for (const width of [10,20,30]) {
          const data=texture.objectToBinarySTL(new THREE.Mesh(new THREE.BoxGeometry(width,20,40)));
          await saveTestFile({kind:'Batch',folder:input,name:width+'.stl'},new Uint8Array(data));
        }
      } else {
        const [job]=await send('queue_load',{});
        if(Object.keys(job.proofs).length!==1) throw Error('Expected one durable job');
        document.getElementById('batch-mode').value='resume';
      }
      click('btn-batch-folder');
      await wait(()=>status('batch-status').includes('3 model(s) found'));
      document.getElementById('batch-actions').value='screenshot';
      document.getElementById('shot-enabled').checked=true;
      document.getElementById('shot-views').value='iso';
      document.getElementById('shot-size').value='2048';
      click('btn-batch-run');
      await wait(()=>status('batch-status').includes('succeeded') || !document.getElementById('btn-batch-run').disabled);
      if(!status('batch-status').includes('2/2 succeeded')) throw Error(status('batch-status'));
      const [job]=await send('queue_load',{});
      if(Object.keys(job.proofs).length!==3) throw Error('Resume incomplete');
      for(const proof of Object.values(job.proofs)) for(const output of proof.outputs)
        if(await send('file_digest',{path:output.path})!==output.hash) throw Error('Bad resumed image');
      return send('finish_test',{message:'Interrupted batch recovered and verified',passed:true});
    }
    const box=new THREE.Mesh(new THREE.BoxGeometry(100,40,30));
    const stl = texture.objectToBinarySTL(box);
    let started = performance.now();
    await viewer.loadModel(stl,'box.stl');
    metrics.stlImportMs = elapsed(started);
    started = performance.now();
    click('btn-export-3mf');
    await wait(()=>status('export-status').includes('Exported'));
    metrics.small3mfExportMs = elapsed(started);
    const bytes=await send('read_model_bytes',{path:folder+'/scene.3mf'});
    started = performance.now();
    const {object}=await viewer.parseModelData(bytes,'box.3mf');
    metrics.small3mfImportMs = elapsed(started);
    const dimensions=new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).toArray();
    if (String(dimensions)!=='100,40,30') throw Error('Incorrect dimensions '+dimensions);
    const objText = window.__psv.build.batch2.exporters.objectToOBJ(box);
    const obj = await viewer.parseModelData(objText,'box.obj');
    const objDimensions = new THREE.Box3().setFromObject(obj.object).getSize(new THREE.Vector3()).toArray();
    if (String(objDimensions)!=='100,40,30') throw Error('Incorrect OBJ dimensions '+objDimensions);
    click('btn-project-save');
    await wait(()=>status('project-status').includes('Saved'));
    click('btn-project-open');
    await wait(()=>status('project-status').includes('Opened'));
    const {sceneManager}=window.__psv;
    async function tool(id, statusId, expected) {
      document.getElementById(statusId).textContent='';
      (typeof id === 'string' ? document.getElementById(id) : id).click();
      await wait(()=>status(statusId).includes(expected)||/fail|error/i.test(status(statusId)));
      if (!status(statusId).includes(expected)) throw Error(status(statusId));
    }
    viewer.setSelected(viewer.getObjects()[0]);
    await tool('btn-repair','modify-status','Repaired');
    await tool('btn-densify','densify-status','Densified');
    started = performance.now();
    await tool('btn-meshopt-simplify','modify-status','Simplified');
    metrics.simplifyMs = elapsed(started);
    if(!sceneManager.undo()||!sceneManager.undo()||!sceneManager.undo()) throw Error('Geometry undo failed');
    const second=new THREE.Mesh(new THREE.BoxGeometry(40,40,40));
    second.position.x=45;
    sceneManager.mutate(()=>viewer.addObject(second,'Tool',{normalize:false,select:true}));
    viewer.setSelected(second);
    const first=sceneManager.list().find(item=>item.object!==second);
    const select=document.getElementById('boolean-with');
    select.replaceChildren(new Option('Box',String(first.id)));
    started = performance.now();
    await tool('btn-bool-union','modify-status','done');
    metrics.unionMs = elapsed(started);
    if(viewer.getObjects().length!==1 || !sceneManager.undo() || !sceneManager.undo()) throw Error('Boolean undo failed');
    viewer.setSelected(viewer.getObjects()[0]);
    document.getElementById('hollow-drains').checked=true;
    await tool('btn-hollow','hollow-status','Hollowed');
    if(!sceneManager.undo()) throw Error('Shell undo failed');
    viewer.setSelected(viewer.getObjects()[0]);
    const action = title => [...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(title)).click();
    for(const [name,value] of [['Resize (%)',50],['Weld (mm)',0.001],['Hollow (mm)',1],['Resize (%)',150]]) {
      document.getElementById('modifier').value=name;
      document.getElementById('amount').value=value;
      action('Add step');
      await wait(()=>![...document.querySelectorAll('button')].find(b=>b.textContent==='Add step').disabled);
    }
    action('Create variant');
    await wait(()=>status('studio-message').includes('Original hidden'));
    const size=new THREE.Box3().setFromObject(viewer.selected).getSize(new THREE.Vector3());
    if(Math.abs(size.x-75)>0.001||!sceneManager.undo()) throw Error('Mixed modifier order or undo failed '+size.x);
    const gl = viewer.renderer.getContext();
    if (!(gl instanceof WebGL2RenderingContext)) throw Error('WebGL2 required');
    const gpu = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl.getParameter(gpu ? gpu.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    if (mac) {
      document.getElementById('samples').value = 2;
      const started = performance.now();
      await tool([...document.querySelectorAll('button')].find(b =>
        b.textContent === 'Path trace ISO view to PNG'), 'studio-message', 'Saved');
      metrics.traceMs = elapsed(started);
      const traced = await send('read_model_bytes',{path:folder+'/studio.png'});
      const bitmap = await createImageBitmap(new Blob([traced],{type:'image/png'}));
      const sample = document.createElement('canvas');
      sample.width = sample.height = 32;
      const painter = sample.getContext('2d');
      painter.drawImage(bitmap,0,0,32,32);
      bitmap.close();
      const pixels = painter.getImageData(0,0,32,32).data;
      const colors = new Set();
      for (let i=0; i<pixels.length; i+=4) colors.add(pixels[i]+256*pixels[i+1]+65536*pixels[i+2]);
      if (colors.size < 8) throw Error('Path trace produced a nearly uniform image');
      metrics.traceColors = colors.size;
      const native = await send('video_begin',{fps:4});
      if (native) await send('video_end',{cancel:true});
      if (native !== __EXPECT_NATIVE_FFMPEG__) throw Error('Unexpected native FFmpeg availability');
      metrics.nativeVideo = native;
    }
    const videoStart = performance.now();
    const videoSize = mac ? {width:1920,height:1080} : {width:160,height:120};
    const video=await window.__psv.render360Video(viewer,{...videoSize,duration:1,fps:4});
    const videoMs = elapsed(videoStart);
    if(String.fromCharCode(...video.slice(4,8))!=='ftyp') throw Error('Invalid video');
    {
      await saveTestFile({kind:'Dialog',name:'turntable.mp4'}, video);
      const input = folder + '/Bâtch fixtures #1';
      for (const [i,width] of [10,20,30].entries()) {
        const part = new THREE.Mesh(new THREE.BoxGeometry(width,20,40));
        const data = texture.objectToBinarySTL(part);
        await saveTestFile({kind:'Batch',folder:input,name:'Part ' + i + '.stl'}, new Uint8Array(data));
      }
      started = performance.now();
      await send('catalog_scan',{folder:input});
      const index = await send('catalog_page',{query:'part',offset:0});
      metrics.catalogMs = elapsed(started);
      if (index.total !== 3) throw Error('Native catalog returned '+index.total+' files');
      const scoped = await send('catalog_page',{query:'part',offset:0,root:input});
      if (scoped.total !== 3 || !scoped.roots.some(r => r.path === input)) throw Error('Folder snapshot missing');
      await send('catalog_preview',{path:scoped.rows[0].path});
      const cached = await send('catalog_page',{query:'part',offset:0,root:input});
      if (!cached.rows[0].image?.startsWith('iVBOR') || cached.rows[0].similar!==1) throw Error('Preview cache missing');
      const filtered = await send('catalog_page',{query:'',offset:0,filters:{format:'3mf'}});
      if (filtered.total !== 0) throw Error('Format filter ignored');
      const library = document.querySelector('[data-format]').closest('details');
      library.open = true;
      await wait(() => library.querySelectorAll('.library-card').length === 3);
      library.querySelector('[data-min]').value = '10';
      library.querySelector('[data-min]').oninput();
      await wait(() => library.querySelector('output').textContent.startsWith('0 matching'));
      library.open = false;
      await send('catalog_forget',{folder:input});
      if ((await send('catalog_page',{query:'',offset:0})).indexed !== 0) throw Error('Forget failed');
      const original = viewer.getObjects()[0];
      const selection = viewer.selected;
      click('btn-batch-folder');
      await wait(()=>status('batch-status').includes('3 model(s) found'));
      document.getElementById('batch-actions').value = 'screenshot';
      document.getElementById('shot-enabled').checked = true;
      document.getElementById('shot-views').value = 'iso';
      document.getElementById('shot-size').value = '2048';
      started = performance.now();
      await tool('btn-batch-run','batch-status','3/3 succeeded');
      metrics.batchMs = elapsed(started);
      const [job] = await send('queue_load',{});
      if (Object.keys(job.proofs).length !== 3) throw Error('Missing durable batch records');
      if (viewer.getObjects()[0] !== original || viewer.selected !== selection)
        throw Error('Batch altered the active editor scene');
      document.getElementById('batch-mode').value = 'resume';
      await tool('btn-batch-run','batch-status','No matching models');
    }
    const sphere=new THREE.Mesh(new THREE.SphereGeometry(50,1024,512));
    viewer.addObject(sphere,'Sphere',{fit:true});
    viewer.setSelected(sphere);
    document.getElementById('printability-scope').value='selected';
    const inspectStart=performance.now();
    click('btn-printability-run');
    await wait(()=>status('printability-status').includes('Report ready'));
    const inspectMs=Math.round(performance.now()-inspectStart);
    const orientStart=performance.now();
    click('btn-orient-suggest');
    await wait(()=>status('orient-status').includes('Suggestion ready'));
    const orientMs=Math.round(performance.now()-orientStart);
    started=performance.now();
    click('btn-export-3mf');
    await wait(()=>status('export-status').includes('Exported'));
    const exportMs=Math.round(performance.now()-started);
    const metadata=btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({kind:'Batch',folder,name:'batch.3mf'}))));
    await send('write_output',new Uint8Array(bytes),{headers:{'x-studio-output':metadata}});
    const stored=await send('file_digest',{path:folder+'/batch.3mf'});
    const expected=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(stored!==expected)throw Error('Streaming digest mismatch');
    for(let i=0;i<2;i++){
      sphere.position.x=i*20;
      await tool('btn-project-save','project-status','Saved');
    }
    await tool('btn-project-open','project-status','Opened');
    if(viewer.getObjects().at(-1).position.x!==20) throw Error('Incremental transform did not round trip');
    {
      const last = () => viewer.getObjects().at(-1);
      sceneManager.history.clear();
      started = performance.now();
      for (let i=1; i<=12; i++) sceneManager.mutate(() => { last().position.x = 20+i; }, 'Move sphere');
      const copies = new Set(sceneManager.history.undoStack.map(entry =>
        entry.state.objects.at(-1).meshes[0].geometry));
      if (copies.size !== 1) throw Error('Transforms made duplicate sphere snapshots');
      for (let i=0; i<12; i++) if (!sceneManager.undo()) throw Error('Undo stopped early');
      if (last().position.x !== 20) throw Error('Undo did not restore the original position');
      for (let i=0; i<12; i++) if (!sceneManager.redo()) throw Error('Redo stopped early');
      if (last().position.x !== 32) throw Error('Redo did not restore the last position');
      metrics.historyMs = elapsed(started);
    }
    await send('finish_test',{passed:true,message:JSON.stringify({dimensions,renderer,inspectMs,orientMs,exportMs,videoMs,metrics,videoBytes:video.length})});
  } catch(error) {
    await send('finish_test',{passed:false,message:String(error)+' '+(error.stack||'')+' '+document.getElementById('export-status')?.textContent});
  }
})();