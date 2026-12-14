import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';
import {parseProjectZip} from './project.js';
const limit=256*1048576;
const queriesKey='studio.library.queries.v1';
function portable(card) {
  const {name,tags,info,image,hash,size,favorite,time}=card;
  if (![name,tags,info,image].every(x=>typeof x==='string') ||
      !/^data:image\/(webp|png|jpeg);base64,[a-z0-9+/=]+$/i.test(image) ||
      (hash!=null && !/^[0-9a-f]{64}$/.test(hash))) throw Error('Invalid library record');
  return {name,tags,info,image,hash,size:Number(size)||0,favorite:!!favorite,time:Number(time)||0};
}
export async function backup(cards,readProject,queries) {
  const files={}, records=[];
  let total=0;
  for (const [i,card] of cards.entries()){
    records.push(portable(card));
    if(card.hash)continue;
    const bytes=await readProject(card.id);
    if(!bytes?.byteLength)throw Error('Missing scene '+card.name);
    files[i+'.swh']=new Uint8Array(bytes);
    total+=bytes.byteLength;
    if(total>limit)throw Error('Library exceeds 256 MiB');
  }
  files['library.json']=strToU8(JSON.stringify({version:1,records,queries}));
  if(total+files['library.json'].length>limit)throw Error('Library exceeds 256 MiB');
  return zipSync(files,{level:0});
}
export function unpack(bytes){
  const names=new Set();
  let total=0;
  const files=unzipSync(bytes,{filter(e){
    total+=e.originalSize;
    if(total>limit || e.compression!==0 || e.originalSize!==e.size ||
      names.has(e.name) || !/^(library\.json|\d+\.swh)$/.test(e.name)) throw Error('Invalid library archive');
    names.add(e.name);
    return true;
  }});
  const {version,records,queries}=JSON.parse(strFromU8(files['library.json']));
  if(version!==1 || !Array.isArray(records) || !Array.isArray(queries))throw Error('Invalid library manifest');
  const entries=records.map((r,i)=>{
    const card={...portable(r),id:crypto.randomUUID()};
    const project=files[i+'.swh'];
    if(!card.hash)parseProjectZip(project);
    return {card,project};
  });
  const saved=queries.map(q=>Object.fromEntries(['name','query','format','min','max'].map(k=>[k,String(q[k]??'')])));
  return {entries,saved};
}

export async function reconcile(cards,models,hashFile){
  const sizes=new Set(cards.map(c=>c.size)), matches=new Map();
  for(const m of models){
    if(!sizes.has(m.size))continue;
    const hash=await hashFile(m.path);
    matches.set(hash,matches.has(hash)?null:m);
  }
  return cards.flatMap(c=>{
    const m=matches.get(c.hash);
    return m?[{...c,...m}]:[];
  });
}

export function installBackup({search,db,read,saveBytes,run,list,choose,models,digest,refreshQueries}){
  const control=(text,fn)=>{
    const button=document.createElement('button');
    button.className='btn';
    button.textContent=text;
    button.onclick=()=>run(fn);
    search.before(button);
  };
  async function store(entries){
    const tx=(await db).transaction(['cards','projects'],'readwrite');
    try {
      for(const {card,project} of entries){
        tx.objectStore('cards').put(card,card.id);
        if(project)tx.objectStore('projects').put(project,card.id);
      }
    } catch(e){tx.abort();throw e}
    await new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error);
    });
    await list();
  }
  const queries=()=>JSON.parse(localStorage.getItem(queriesKey)||'[]');
  control('Back up scenes, cards and searches',async()=>{
    const data=await backup(await read('cards'),id=>read('projects',id),queries());
    if(await saveBytes(data,'studio-library.zip'))return 'Library saved. Keep external models separately.';
  });
  const input=document.createElement('input');
  input.type='file';
  input.accept='.zip';
  control('Restore library copies',()=>{input.value='';input.click()});
  input.onchange=()=>run(async()=>{
    const file=input.files[0];
    if(!file || file.size>limit+1048576)throw Error('Choose a Studio library backup up to 256 MiB');
    const {entries,saved}=unpack(new Uint8Array(await file.arrayBuffer()));
    if(!confirm('Add '+entries.length+' cards as new copies? External files must be reconnected.'))return;
    await store(entries);
    const old=queries();
    localStorage.setItem(queriesKey,JSON.stringify([...old,...saved.filter(q=>!old.some(o=>o.name===q.name))]));
    refreshQueries();
    return 'Restored '+entries.length+' cards';
  });
  if(!choose)return;
  const group=document.createElement('select');
  group.setAttribute('aria-label','Folder to reconnect');
  async function populate(){
    const current=group.value;
    group.replaceChildren(new Option('Unlinked backup cards',''));
    for(const folder of new Set((await read('cards')).map(c=>c.folder).filter(Boolean)))
      group.add(new Option(folder,folder));
    group.value=current;
    if(group.selectedIndex<0)group.selectedIndex=0;
  }
  group.onfocus=populate;
  search.before(group);
  populate().catch(e=>console.warn(e));
  control('Reconnect folder by SHA-256',async()=>{
    const original=group.value;
    const cards=(await read('cards')).filter(c=>c.hash && (c.folder||'')===original);
    if(!cards.length)throw Error('Choose a source folder with indexed cards');
    const folder=await choose();
    if(!folder)return;
    const found=await reconcile(cards,await models(folder),digest);
    if(found.length && confirm('Reconnect '+found.length+' exact matches to '+folder+'?'))
      await store(found.map(c=>({card:{...c,folder}})));
    await populate();
    return found.length+' exact matches · '+(cards.length-found.length)+' missing or ambiguous';
  });
}
