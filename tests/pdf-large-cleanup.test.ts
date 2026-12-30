import test from 'node:test';
import assert from 'node:assert/strict';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend} from '../src/pdf-local-jobs.ts';
import {exportLargeResult,cleanupLargeExportTemps,readLargePartForDownload} from '../src/pdf-large-export.ts';
const device={mobile:true,memory:6};
function makeStore(){
 const files=new Map<string,Blob>();
 const backend:JobBackend={kind:'test',read:async name=>files.get(name)??null,write:async(name,data)=>{files.set(name,data)},remove:async name=>{files.delete(name)},clear:async()=>{files.clear()}};
 const store=createJobStore(backend,async f=>f());return {store,files,backend}
}
async function identity(source='x'){return {kind:'native-txt',source:await fingerprintSource(new Blob([source])),params:await fingerprintValue({mode:'native'}),units:[[0],[1]]}}
const process=async(p:number[])=>new Blob([p.join(',')],{type:'text/plain'});
test('stale discard X→Y, same-job stale progress, unreadable-only refusal',async()=>{
 const {store:a,backend,files}=makeStore(),b=createJobStore(backend,async f=>f());
 const x=await createLocalJob(a,await identity('x'));await b.discard(x);
 const id=await identity('y'),y=await createLocalJob(b,id),done=await runLocalJob(b,y,id,process);
 await assert.rejects(()=>a.discard(x));await assert.rejects(()=>a.discard(y));
 await assert.rejects(()=>a.discard(undefined,{unreadableOnly:true}));
 assert.deepEqual(await b.read(),done);assert.equal(files.size,3);
 await b.discard(done);assert.equal(files.size,0);
 files.set('manifest.json',new Blob(['invalid JSON']));
 await b.discard(undefined,{unreadableOnly:true});assert.equal(files.size,0);
});
function fakeOpfs(){
 const files=new Map<string,Blob>(),locks=new Map<string,symbol>();
 const missing=()=>new DOMException('not found','NotFoundError');
 const dir={async *keys(){yield* files.keys()},async removeEntry(n:string){if(!files.delete(n))throw missing()},
  async getFileHandle(n:string,o:{create?:boolean}={}){
   if(!files.has(n)&&!o.create)throw missing();if(!files.has(n))files.set(n,new Blob());
   return {async createWritable(){let parts:BlobPart[]=[];return {async write(b:Uint8Array<ArrayBuffer>){parts.push(b.slice())},async close(){files.set(n,new Blob(parts))},async abort(){parts=[]}}},async getFile(){const f=files.get(n);if(!f)throw missing();return f}}
  }};
 const original=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{storage:{estimate:async()=>({quota:2**40,usage:0}),getDirectory:async()=>({getDirectoryHandle:async()=>dir})},locks:{
  async request(n:string,_opts:unknown,cb:(lock:object|null)=>Promise<unknown>){
   if(locks.has(n))return cb(null);const token=Symbol();locks.set(n,token);try{return await cb({})}finally{if(locks.get(n)===token)locks.delete(n)}
  }
 }}});
 return {files,locks,restore(){if(original)Object.defineProperty(globalThis,'navigator',original);else Reflect.deleteProperty(globalThis,'navigator')}}
}
async function completed(){
 const {store,files}=makeStore(),id=await identity(),m=await createLocalJob(store,id);
 return {store,files,done:await runLocalJob(store,m,id,process)}
}
test('job-scoped cleanup respects active leases, orphan reload, and unrelated fresh outputs',async()=>{
 const f=fakeOpfs();try{
  const a=await completed(),b=await completed();
  const resultA=await exportLargeResult(a.store,a.done,{device}),resultB=await exportLargeResult(b.store,b.done,{device});
  assert.equal(resultA.temporaryFile,true);assert.equal(resultB.temporaryFile,true);assert.equal(f.files.size,2);
  assert.equal((await cleanupLargeExportTemps(a.done.id)).deferred,1);
  const pathA=[...f.files.keys()].find(n=>n.includes(a.done.id))!;
  // Simulate closed/reloaded tab: browser releases its lock, file remains.
  f.locks.delete('hepi-pdf-large-exports-v1:'+pathA);
  assert.equal((await cleanupLargeExportTemps(a.done.id)).removed,1);assert.equal(f.files.size,1);
  assert.ok([...f.files.keys()][0].includes(b.done.id));
  await resultA.dispose();await resultB.dispose();assert.equal(f.files.size,0);
  const old='export-'+a.done.id+'-1-'+crypto.randomUUID()+'.bin',fresh='export-'+b.done.id+'-'+Date.now()+'-'+crypto.randomUUID()+'.bin';
  f.files.set(old,new Blob(['old']));f.files.set(fresh,new Blob(['fresh']));
  assert.equal((await cleanupLargeExportTemps()).removed,1);assert.ok(f.files.has(fresh));
 }finally{f.restore()}
});
test('failed and canceled streamed export releases its temp and lease',async()=>{
 const f=fakeOpfs();try{
  const a=await completed();a.files.set('part-'+a.done.id+'-0001.bin',new Blob(['bad']));
  await assert.rejects(()=>exportLargeResult(a.store,a.done,{device}));
  await Promise.resolve();assert.equal(f.files.size,0);assert.equal(f.locks.size,0);
  const b=await completed(),c=new AbortController();
  await assert.rejects(()=>exportLargeResult(b.store,b.done,{device,signal:c.signal,onProgress:()=>c.abort()}),{name:'AbortError'});
  await Promise.resolve();assert.equal(f.files.size,0);assert.equal(f.locks.size,0);
 }finally{f.restore()}
});
test('abort during final sink close or checkpoint read never hands back downloadable output',async()=>{
 const a=await completed();
 for(const mode of ['auto','archive'] as const){
  const c=new AbortController();let disposed=false;
  await assert.rejects(()=>exportLargeResult(a.store,a.done,{device,mode,signal:c.signal,sinkFactory:async()=>({write:async()=>{},abort:async()=>{},finish:async()=>{c.abort();return {blob:new Blob(),dispose:async()=>{disposed=true}}}})}),{name:'AbortError'});assert.equal(disposed,true)
 }
 const c=new AbortController(),delayed={...a.store,getPart:async()=>{c.abort();return new Blob(['private'])}};
 await assert.rejects(()=>readLargePartForDownload(delayed,a.done,0,c.signal),{name:'AbortError'})
});
