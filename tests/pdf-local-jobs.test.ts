import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
 createJobStore,createLocalJob,replaceLocalJob,runLocalJob,fingerprintSource,fingerprintValue,validateJobManifest,
 type JobBackend,type JobIdentity,type JobManifest,
} from '../src/pdf-local-jobs.ts'

const MiB=1024*1024
class FakeBackend implements JobBackend {
 readonly kind='test' as const
 files=new Map<string,Blob>()
 rejectWrite?:(name:string,blob:Blob)=>boolean
 afterWrite?:(name:string)=>void
 reads:string[]=[]
 writes:string[]=[]
 async read(name:string){this.reads.push(name);return this.files.get(name)??null}
 async write(name:string,blob:Blob){
  if(this.rejectWrite?.(name,blob))throw new DOMException('Storage full','QuotaExceededError')
  this.files.set(name,blob);this.writes.push(name);this.afterWrite?.(name)
 }
 async remove(name:string){this.files.delete(name)}
 async clear(){this.files.clear()}
}
function makeStore(backend=new FakeBackend()){
 let locked=false
 const lock=async<T>(fn:()=>Promise<T>)=>{if(locked)throw Error('busy');locked=true;try{return await fn()}finally{locked=false}}
 return {backend,store:createJobStore(backend,lock)}
}
async function identity(units:number[][]= [[0,1],[2,3],[4]],kind='ocr-txt'):Promise<JobIdentity>{
 return {kind,source:await fingerprintSource(new Blob(['synthetic PDF bytes'])),params:await fingerprintValue({language:'vie+eng'}),units}
}
function partName(m:JobManifest,index:number){return 'part-'+m.id+'-'+String(index).padStart(4,'0')+'.bin'}
const output=(pages:number[])=>new Blob([pages.join(',')],{type:'text/plain'})

test('source hash reads no more than 4 MiB per chunk, notices late-byte/order changes',async()=>{
 class ObservedBlob extends Blob{
  reads:number[]=[]
  override slice(start?:number,end?:number,type?:string){const part=super.slice(start,end,type);this.reads.push(part.size);return part}
  override arrayBuffer():Promise<ArrayBuffer>{throw Error('Must never buffer entire source')}
 }
 const bytes=new Uint8Array(9*MiB+13)
 bytes[bytes.length-1]=1
 const observed=new ObservedBlob([bytes])
 const first=await fingerprintSource(observed)
 assert.deepEqual(observed.reads,[4*MiB,4*MiB,MiB+13])
 assert.equal(first,await fingerprintSource(new Blob([bytes])))
 bytes[bytes.length-1]=2
 assert.notEqual(first,await fingerprintSource(new Blob([bytes])))
 bytes[bytes.length-1]=1;bytes[0]=5
 assert.notEqual(first,await fingerprintSource(new Blob([bytes])))
 assert.notEqual(await fingerprintSource(new Blob([])),first)
 const c=new AbortController();c.abort()
 await assert.rejects(()=>fingerprintSource(observed,c.signal),{name:'AbortError'})
})

test('settings digest stable for property order, distinguishes array order and rejects non-JSON',async()=>{
 assert.equal(await fingerprintValue({z:[1,2],a:'vie'}),await fingerprintValue({a:'vie',z:[1,2]}))
 assert.notEqual(await fingerprintValue({z:[2,1],a:'vie'}),await fingerprintValue({a:'vie',z:[1,2]}))
 await assert.rejects(()=>fingerprintValue({image:new Uint8Array(4)}))
 await assert.rejects(()=>fingerprintValue({x:undefined}))
 const circular:Record<string,unknown>={};circular.self=circular
 await assert.rejects(()=>fingerprintValue(circular))
})

test('500 logical pages, bounded batches and strict sequential processing, no raw source or private params persisted',async()=>{
 const {backend,store}=makeStore(), units=Array.from({length:50},(_,i)=>Array.from({length:10},(_,j)=>10*i+j))
 const job=await identity(units), initial=await createLocalJob(store,job)
 let current=0,maxActive=0,maxPages=0,processed=0
 const complete=await runLocalJob(store,initial,job,async pages=>{
  current++;maxActive=Math.max(maxActive,current);maxPages=Math.max(maxPages,pages.length)
  await Promise.resolve();processed+=pages.length;current--;return output(pages)
 })
 assert.equal(processed,500);assert.equal(maxActive,1);assert.equal(maxPages,10);assert.equal(complete.parts.length,50)
 assert.equal(backend.files.size,51);assert.ok(backend.files.has('manifest.json'))
 const raw=await backend.files.get('manifest.json')!.text()
 assert.ok(!raw.includes('synthetic PDF bytes'));assert.ok(!raw.includes('vie+eng'))
 assert.equal((await store.read())?.parts.length,50)
 for(let i=0;i<units.length;i++)assert.equal(await (await store.getPart(complete,i)).text(),units[i].join(','))
 await store.discard();assert.equal(await store.read(),null);assert.equal(backend.files.size,0)
})

test('pause after checkpoint, recreate store (reload), resume only unfinished batches',async()=>{
 const {backend,store}=makeStore(), job=await identity(), initial=await createLocalJob(store,job)
 const ctrl=new AbortController();let calls=0
 await assert.rejects(()=>runLocalJob(store,initial,job,async pages=>{calls++;return output(pages)},{signal:ctrl.signal,onProgress:m=>{if(m.parts.length===1)ctrl.abort()}}),{name:'AbortError'})
 assert.equal(calls,1)
 const second=makeStore(backend).store, saved=await second.read()
 assert.equal(saved?.parts.length,1)
 const pending:number[][]=[]
 const complete=await runLocalJob(second,saved!,job,async pages=>{pending.push(pages);return output(pages)})
 assert.deepEqual(pending,[[2,3],[4]])
 assert.equal(await (await second.getPart(complete,0)).text(),'0,1')
 assert.equal(await (await second.getPart(complete,2)).text(),'4')
 // Idempotent completed resume does not process output again.
 await runLocalJob(second,complete,job,async()=>{throw Error('Unexpected recompute')})
})

test('pause mid-processor or after part write leaves no false committed checkpoint',async()=>{
 const {backend,store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 const first=new AbortController()
 await assert.rejects(()=>runLocalJob(store,m,job,async pages=>{first.abort();return output(pages)},{signal:first.signal}),{name:'AbortError'})
 assert.equal((await store.read())?.parts.length,0)
 assert.equal(backend.files.size,1)
 const second=new AbortController()
 backend.afterWrite=name=>{if(name.startsWith('part-'))second.abort()}
 await assert.rejects(()=>runLocalJob(store,m,job,async pages=>output(pages),{signal:second.signal}),{name:'AbortError'})
 assert.equal((await store.read())?.parts.length,0)
 assert.ok(backend.files.has(partName(m,0)))
 backend.afterWrite=undefined
 const done=await runLocalJob(store,m,job,async pages=>output(pages))
 assert.equal(done.parts.length,3)
})

test('quota on part or manifest commit preserves last checkpoint and overwrites orphan safely',async()=>{
 const {backend,store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 backend.rejectWrite=name=>name===partName(m,1)
 await assert.rejects(()=>runLocalJob(store,m,job,async pages=>output(pages)),/Bộ nhớ lưu trữ/)
 assert.equal((await store.read())?.parts.length,1)
 assert.ok(!backend.files.has(partName(m,1)))
 backend.rejectWrite=name=>name==='manifest.json'
 await assert.rejects(()=>runLocalJob(store,m,job,async pages=>output(pages)),/Bộ nhớ lưu trữ/)
 assert.equal((await store.read())?.parts.length,1)
 assert.ok(backend.files.has(partName(m,1)))
 backend.rejectWrite=undefined
 const processed:number[][]=[]
 const done=await runLocalJob(store,m,job,async pages=>{processed.push(pages);return output(pages)})
 assert.deepEqual(processed,[[2,3],[4]])
 assert.equal(done.parts.length,3)
})

test('wrong source, parameters, order, job kind or job id fail before processing',async()=>{
 const {store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 const variants=[{...job,source:'a'.repeat(64)},{...job,params:'b'.repeat(64)},{...job,units:[[2,3],[0,1],[4]]},{...job,kind:'secure-pdf'}]
 let calls=0
 for(const variant of variants)await assert.rejects(()=>runLocalJob(store,m,variant,async()=>{calls++;return output([])}),/khác tiến trình/)
 await assert.rejects(()=>runLocalJob(store,{...m,id:crypto.randomUUID()},job,async()=>{calls++;return output([])}))
 assert.equal(calls,0)
})

test('deleted or same-size damaged output refuses resume/export and can be discarded',async()=>{
 const {backend,store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 const done=await runLocalJob(store,m,job,async pages=>output(pages))
 backend.files.set(partName(done,0),new Blob(['x,y'],{type:'text/plain'}))
 await assert.rejects(()=>store.getPart(done,0),/bị thiếu hoặc hỏng/)
 await assert.rejects(()=>runLocalJob(store,done,job,async()=>{throw Error('must not process')}),/bị thiếu hoặc hỏng/)
 backend.files.delete(partName(done,1))
 await assert.rejects(()=>store.getPart(done,1),/bị thiếu hoặc hỏng/)
 await store.discard();assert.equal(backend.files.size,0)
})

test('bad manifest schema fails closed, never implicitly cleaned by create; explicit discard works',async()=>{
 const {backend,store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 for(const malformed of [{...m,version:2},{...m,extra:'x'},{...m,params:'private'},{...m,units:[[0],[0]]},{...m,units:[[1500]]},{...m,units:[[]]},{...m,parts:[{size:-1,sha256:'c'.repeat(64),type:''}]}]){
  assert.throws(()=>validateJobManifest(malformed))
 }
 backend.files.set('manifest.json',new Blob(['{invalid']))
 await assert.rejects(()=>store.read(),/không hợp lệ/)
 await assert.rejects(()=>createLocalJob(store,job),/không hợp lệ/)
 assert.equal(await backend.files.get('manifest.json')!.text(),'{invalid')
 await store.discard()
 assert.equal((await createLocalJob(store,job)).parts.length,0)
})

test('cannot create a second job or discard while processing; stale manifest cannot export after discard',async()=>{
 const {store}=makeStore(),job=await identity(),m=await createLocalJob(store,job)
 await assert.rejects(()=>createLocalJob(store,job),/Đã có/)
 const done=await runLocalJob(store,m,job,async pages=>{
  await assert.rejects(()=>store.discard(),/busy/)
  return output(pages)
 })
 await store.discard()
 await assert.rejects(()=>store.getPart(done,0),/thay đổi/)
})

test('browser adapters select OPFS/IDB under lock, reselect after capability change and recover conflict',async()=>{
 // Minimal browser-shaped adapters. No real browser benchmark is claimed:
 // models OPFS MIME loss and commit-on-close, IDB transaction completion.
 const descriptors=['navigator','indexedDB'].map(name=>({name,descriptor:Object.getOwnPropertyDescriptor(globalThis,name)}))
 const opfsFiles=new Map<string,Map<string,Blob>>(),idbFiles=new Map<string,Map<string,Blob>>()
 let opfsAllowed=false,lockActive=false,dbConnections=0
 const directory=(files:Map<string,Blob>)=>({
  async getFileHandle(name:string,options?:{create?:boolean}){
   if(!files.has(name)){if(!options?.create)throw new DOMException('missing','NotFoundError');files.set(name,new Blob([]))}
   return {
    async getFile(){return files.get(name)!.slice(0,files.get(name)!.size,'')},
    async createWritable(){let pending:Blob|undefined;return {async write(value:Blob){pending=value},async close(){files.set(name,pending!)},async abort(){pending=undefined}}}
   }
  },
  async removeEntry(name:string){if(!files.delete(name))throw new DOMException('missing','NotFoundError')},
  async *keys(){yield* files.keys()}
 })
 const navigatorShim={
  storage:{async getDirectory(){if(!opfsAllowed)throw new DOMException('unavailable','NotAllowedError');return {async getDirectoryHandle(name:string){if(!opfsFiles.has(name))opfsFiles.set(name,new Map());return directory(opfsFiles.get(name)!)}}}},
  locks:{async request(_key:string,_opts:unknown,fn:(lock:object|null)=>Promise<unknown>){if(lockActive)return fn(null);lockActive=true;try{return await fn({})}finally{lockActive=false}}}
 }
 const idbShim={
  open(name:string){
   const existed=idbFiles.has(name)
   if(!existed)idbFiles.set(name,new Map())
   const files=idbFiles.get(name)!
   const request:Record<string,unknown>={}
   const db={
    createObjectStore(){},
    close(){dbConnections--},
    transaction(){
     const tx:Record<string,unknown>={}
     const req=(action:()=>unknown)=>{const r:Record<string,unknown>={};queueMicrotask(()=>{r.result=action();(tx.oncomplete as ()=>void)()});return r}
     tx.objectStore=()=>({
      get:(key:string)=>req(()=>files.get(key)),
      put:(blob:Blob,key:string)=>req(()=>{files.set(key,blob);return key}),
      delete:(key:string)=>req(()=>files.delete(key)),
      clear:()=>req(()=>files.clear())
     })
     return tx
    }
   }
   request.result=db;dbConnections++
   queueMicrotask(()=>{if(!existed)(request.onupgradeneeded as ()=>void)();(request.onsuccess as ()=>void)()})
   return request
  }
 }
 Object.defineProperty(globalThis,'navigator',{value:navigatorShim,configurable:true})
 Object.defineProperty(globalThis,'indexedDB',{value:idbShim,configurable:true})
 try{
  const {openLocalJobStore,openSecureJobStore}=await import('../src/pdf-local-jobs.ts')
  const namespace='hepi-pdf-local-jobs-v1'
  const store=await openLocalJobStore();assert.equal(store.kind,'IndexedDB')
  const job=await identity([[0]])
  const m=await createLocalJob(store,job)
  opfsAllowed=true
  // Cached store must find prior IDB job despite OPFS becoming available.
  assert.equal((await store.read())?.id,m.id);assert.equal(store.kind,'IndexedDB')
  const done=await runLocalJob(store,m,job,async pages=>output(pages))
  assert.equal(await (await store.getPart(done,0)).text(),'0')
  await store.discard()
  const fresh=await createLocalJob(store,job);assert.equal(store.kind,'OPFS')
  const complete=await runLocalJob(store,fresh,job,async pages=>output(pages))
  assert.equal((await store.getPart(complete,0)).type,'text/plain')
  const secure=await openSecureJobStore()
  await secure.transaction(b=>b.write('manifest.json',new Blob(['opaque secure manifest'])))
  // Force dual-manifest collision (e.g., prior fallback in another browser tab).
  idbFiles.get(namespace)!.set('manifest.json',new Blob(['{bad']))
  await assert.rejects(()=>store.read(),/hai tiến trình/)
  await store.discard()
  assert.equal(await store.read(),null)
  assert.equal(await secure.transaction(async b=>(await b.read('manifest.json'))?.text()),'opaque secure manifest')
  const {createSecureStageStore}=await import('../src/pdf-secure-job-store.ts')
  await createSecureStageStore(secure).discardUnreadable()
  assert.equal(dbConnections,0)
 }finally{
  for(const {name,descriptor} of descriptors)if(descriptor)Object.defineProperty(globalThis,name,descriptor);else Reflect.deleteProperty(globalThis,name)
 }
})

test('generic adaptive split persists only current uncommitted unit; exact source/settings/order and prior bytes unchanged',async()=>{
 const {store}=makeStore(),id=await identity([[0,1],[2,3,4,5],[6]],'raster-pdf'),initial=await createLocalJob(store,id);
 const commits:number[][]=[],splitNotices:number[]=[];
 const done=await runLocalJob(store,initial,id,async p=>{
  if(p.length>2)throw Error('stage budget');
  commits.push(p);return output(p)
 },{splitOversized:e=>e instanceof Error&&e.message==='stage budget',onSplit:(m,i,n)=>{assert.equal(m.parts.length,i);splitNotices.push(n)}});
 assert.deepEqual(splitNotices,[4]);assert.deepEqual(commits,[[0,1],[2,3],[4,5],[6]]);
 assert.equal(done.id,initial.id);assert.equal(done.source,id.source);assert.equal(done.params,id.params);
 assert.deepEqual(done.units.flat(),id.units.flat());assert.deepEqual(done.units,commits);
 for(let i=0;i<done.parts.length;i++)assert.equal(await(await store.getPart(done,i)).text(),commits[i].join(','));
});
test('cancel after adaptive split persists revised plan, resumes without duplicate committed prefix',async()=>{
 const {store}=makeStore(),id=await identity([[0],[1,2,3,4],[5]],'pdf-images'),initial=await createLocalJob(store,id),controller=new AbortController();
 await assert.rejects(()=>runLocalJob(store,initial,id,async p=>{
  if(p.length>2)throw Error('stage budget');return output(p)
 },{signal:controller.signal,splitOversized:e=>e instanceof Error&&e.message==='stage budget',onSplit:()=>controller.abort()}),{name:'AbortError'});
 const revised=await store.read();assert(revised);assert.equal(revised.parts.length,1);assert.deepEqual(revised.units,[[0],[1,2],[3,4],[5]]);
 // A stale caller cannot ignore the now-persisted stage boundaries.
 await assert.rejects(()=>runLocalJob(store,initial,id,async p=>output(p)),/Nguồn, thứ tự trang hoặc cài đặt khác/);
 const seen:number[][]=[];const done=await runLocalJob(store,revised,revised,async p=>{seen.push(p);return output(p)});
 assert.deepEqual(seen,[[1,2],[3,4],[5]]);assert.equal(done.parts[0].sha256,revised.parts[0].sha256);
});
test('adaptive backoff never applies to unknown/secure kind, singleton, or non-budget failures',async()=>{
 for(const [kind,units,match] of [['secure-redact',[[0,1]],true],['raster-pdf',[[0]],true],['raster-pdf',[[0,1]],false]] as const){
  const {store}=makeStore(),id=await identity(units.map(x=>[...x]),kind),initial=await createLocalJob(store,id);let attempts=0;
  await assert.rejects(()=>runLocalJob(store,initial,id,async()=>{attempts++;throw Error('test failure')},{splitOversized:()=>match}),/test failure/);
  const after=await store.read();assert.deepEqual(after?.units,id.units);assert.equal(attempts,1);assert.equal(after?.parts.length,0)
 }
});


test('pause → revised plan → restart preserves old checkpoint until verified replacement',async()=>{
 const {store,backend}=makeStore(),id=await identity([[0],[1],[2]]);
 const start=await createLocalJob(store,id),ctrl=new AbortController();
 await assert.rejects(runLocalJob(store,start,id,async p=>output(p),{signal:ctrl.signal,onProgress:m=>{if(m.parts.length===1)ctrl.abort()}}),{name:'AbortError'});
 const old=(await store.read())!,oldBytes=await (await store.getPart(old,0)).text();
 const changed={...id,source:await fingerprintSource(new Blob(['edited source'])),units:[[2],[0]]};
 await assert.rejects(replaceLocalJob(store,start,changed),/tab khác/);
 assert.deepEqual(await store.read(),old);
 const abort=new AbortController();abort.abort();
 await assert.rejects(replaceLocalJob(store,old,changed,abort.signal),{name:'AbortError'});
 backend.rejectWrite=name=>name==='manifest.json';
 await assert.rejects(replaceLocalJob(store,old,changed));backend.rejectWrite=undefined;
 assert.deepEqual(await store.read(),old);assert.equal(await (await store.getPart(old,0)).text(),oldBytes);
 let corrupted=false;backend.afterWrite=name=>{if(name==='manifest.json'&&!corrupted){corrupted=true;backend.files.set(name,new Blob(['bad']))}};
 await assert.rejects(replaceLocalJob(store,old,changed));backend.afterWrite=undefined;
 assert.deepEqual(await store.read(),old);assert.equal(await (await store.getPart(old,0)).text(),oldBytes);
 const result=await replaceLocalJob(store,old,changed);assert.notEqual(result.manifest.id,old.id);assert.equal(result.manifest.parts.length,0);
 const finished=await runLocalJob(store,result.manifest,changed,async p=>output(p));assert.deepEqual(finished.units,[[2],[0]]);assert.equal(await (await store.getPart(finished,0)).text(),'2');
 assert.equal(await (await store.getPart(finished,1)).text(),'0');assert(!backend.files.has(partName(old,0)));
});
