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
    const {sceneManager}=window.__psv;
    async function tool(id, statusId, expected) {
      document.getElementById(statusId).textContent='';
      click(id);
      await wait(()=>status(statusId).includes(expected)||/fail|error/i.test(status(statusId)));
      if (!status(statusId).includes(expected)) throw Error(status(statusId));
    }
    viewer.setSelected(viewer.getObjects()[0]);
    await tool('btn-repair','modify-status','Repaired');
    await tool('btn-densify','densify-status','Densified');
    await tool('btn-meshopt-simplify','modify-status','Simplified');
    if(!sceneManager.undo()||!sceneManager.undo()||!sceneManager.undo()) throw Error('Geometry undo failed');
    const second=new THREE.Mesh(new THREE.BoxGeometry(40,40,40));
    second.position.x=45;
    sceneManager.mutate(()=>viewer.addObject(second,'Tool',{normalize:false,select:true}));
    viewer.setSelected(second);
    const first=sceneManager.list().find(item=>item.object!==second);
    const select=document.getElementById('boolean-with');
    select.replaceChildren(new Option('Box',String(first.id)));
    await tool('btn-bool-union','modify-status','done');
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
    const stored=await send('file_digest',{path:folder+'/batch.3mf'});
    const expected=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(stored!==expected)throw Error('Streaming digest mismatch');
    for(let i=0;i<2;i++){
      sphere.position.x=i*20;
      await tool('btn-project-save','project-status','Saved');
    }
    await tool('btn-project-open','project-status','Opened');
    if(viewer.getObjects().at(-1).position.x!==20) throw Error('Incremental transform did not round trip');
    await send('finish_test',{passed:true,message:JSON.stringify({dimensions,inspectMs,orientMs,exportMs,videoBytes:video.length})});
  } catch(error) {
    await send('finish_test',{passed:false,message:String(error)+' '+(error.stack||'')+' '+document.getElementById('export-status')?.textContent});
  }
})();