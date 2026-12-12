(async () => {
  const ipc = window.__TAURI_INTERNALS__;
  const send = ipc.invoke.bind(ipc);
  const folder = __OUTPUT_DIRECTORY__;
  const wait = async predicate => {
    for (let i=0;i<800;i++) {
      if (predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Desktop test timed out');
  };
  try {
    await wait(()=>window.__psv);
    const {viewer, THREE,texture} = window.__psv;
    const status=id=>document.getElementById(id).textContent;
    if (typeof ipc.transformCallback!=='function') throw Error('Desktop engine unavailable');
    const click=id=>document.getElementById(id).click();
    const box=new THREE.Mesh(new THREE.BoxGeometry(100,40,30));
    await viewer.loadModel(texture.objectToBinarySTL(box),'box.stl');
    click('btn-export-3mf');
    await wait(()=>status('export-status').includes('Exported'));
    const bytes=await send('read_model_bytes',{path:folder+'/scene.3mf'});
    const {object}=await viewer.parseModelData(bytes,'box.3mf');
    const dimensions=new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).toArray();
    if (String(dimensions)!=='100,40,30') throw Error('Incorrect dimensions '+dimensions);
    click('btn-project-save');
    await wait(()=>status('project-status').includes('Saved'));
    click('btn-project-open');
    await wait(()=>status('project-status').includes('Opened'));
    const video=await window.__psv.render360Video(viewer,{width:160,height:120,duration:1,fps:4});
    if(String.fromCharCode(...video.slice(4,8))!=='ftyp') throw Error('Invalid video');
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
    const started=performance.now();
    click('btn-export-3mf');
    await wait(()=>status('export-status').includes('Exported'));
    const exportMs=Math.round(performance.now()-started);
    const metadata=btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({kind:'Batch',folder,name:'batch.3mf'}))));
    await send('write_output',new Uint8Array(bytes),{headers:{'x-studio-output':metadata}});
    await send('finish_test',{passed:true,message:JSON.stringify({dimensions,inspectMs,orientMs,exportMs,videoBytes:video.length})});
  } catch(error) {
    await send('finish_test',{passed:false,message:String(error)+' '+(error.stack||'')+' '+document.getElementById('export-status')?.textContent});
  }
})();