import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {zipSync,unzipSync} from 'fflate';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend,type JobManifest} from '../src/pdf-local-jobs.ts';
import {exportLargeResult,canMergeLargeRaster} from '../src/pdf-large-export.ts';
import {makeLargeUnits} from '../src/pdf-large-plan.ts';
const mobile={mobile:true,memory:6},desktop={mobile:false,memory:16};
function makeStore(){
 const files=new Map<string,Blob>();
 const backend:JobBackend={kind:'test',read:async name=>files.get(name)??null,write:async(name,data)=>{files.set(name,data)},remove:async name=>{files.delete(name)},clear:async()=>{files.clear()}};
 const store=createJobStore(backend,async f=>f());return {store,files}
}
async function produce(kind:string,count:number,size:number,processor:(pages:number[])=>Promise<Blob>){
 const {store,files}=makeStore();const identity={kind,source:await fingerprintSource(new Blob(['generated synthetic only'])),params:await fingerprintValue({kind}),units:makeLargeUnits(Array.from({length:count},(_,i)=>i),size)};
 const job=await createLocalJob(store,identity),done=await runLocalJob(store,job,identity,processor);return{store,files,done}
}
test('one final text result for 250/350/500/650 synthetic pages exact order',async()=>{
 for(const n of [250,350,500,650]){
  const {store,done}=await produce('native-txt',n,n<=500?10:25,async pages=>new Blob([pages.map(p=>'SAMPLE-'+p).join('\n\n')],{type:'text/plain;charset=utf-8'}));
  const result=await exportLargeResult(store,done,{device:n<=500?mobile:desktop});assert.equal(result.format,'text');
  assert.deepEqual((await result.blob.text()).split('\n\n'),Array.from({length:n},(_,i)=>'SAMPLE-'+i));await result.dispose()
 }
});
test('350/500/650 lightweight synthetic raster PDF pages one final PDF if budget allows',async()=>{
 for(const n of [350,500,650]){
  const {store,done}=await produce('raster-pdf',n,n<=500?10:25,async pages=>{
   const pdf=await PDFDocument.create();for(const p of pages)pdf.addPage([100+(p%37),100]);
   return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'})
  });
  assert.equal(canMergeLargeRaster(done,n<=500?mobile:desktop),true);
  const result=await exportLargeResult(store,done,{device:n<=500?mobile:desktop});
  assert.equal(result.format,'pdf');const merged=await PDFDocument.load(await result.blob.arrayBuffer());
  assert.equal(merged.getPageCount(),n);assert.deepEqual(merged.getPages().map(p=>p.getWidth()),Array.from({length:n},(_,i)=>100+(i%37)))
 }
});
test('flat final image ZIP 500 entries, ordered names and exact content; no nested ZIP',async()=>{
 const {store,done}=await produce('pdf-images',500,5,async pages=>{
  const entries=Object.fromEntries(pages.map(p=>['trang-'+String(p+1).padStart(4,'0')+'.jpg',new TextEncoder().encode('synthetic-image-'+p)]));
  return new Blob([new Uint8Array(zipSync(entries,{level:0}))],{type:'application/zip'})
 });
 const result=await exportLargeResult(store,done,{device:mobile});
 assert.equal(result.format,'zip');const zip=unzipSync(new Uint8Array(await result.blob.arrayBuffer()));assert.equal(Object.keys(zip).length,500);
 for(let p=0;p<500;p++)assert.equal(new TextDecoder().decode(zip['trang-'+String(p+1).padStart(4,'0')+'.jpg']),'synthetic-image-'+p);
});
test('overage raster output is one ZIP of verified PDF parts, never unsafe merge',async()=>{
 const {store,done}=await produce('raster-pdf',650,25,async pages=>{
  const pdf=await PDFDocument.create();for(const _ of pages)pdf.addPage([100,100]);
  return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'})
 });
 assert.equal(canMergeLargeRaster(done,mobile),false);
 const result=await exportLargeResult(store,done,{device:mobile});assert.equal(result.format,'zip');assert.equal(result.combinedPdfFallback,true);
 assert.equal(Object.keys(unzipSync(new Uint8Array(await result.blob.arrayBuffer()))).length,26)
});
test('corrupt checkpoint and canceled export abort sink without producing partial result',async()=>{
 const {store,files,done}=await produce('native-txt',20,5,async pages=>new Blob([pages.join(',')],{type:'text/plain;charset=utf-8'}));
 let aborted=false,finished=false,bytes=0;
 const factory=async()=>({write:async(b:Uint8Array)=>{bytes+=b.byteLength},finish:async()=>{finished=true;return{blob:new Blob(),dispose:async()=>{}}},abort:async()=>{aborted=true}});
 files.set('part-'+done.id+'-0001.bin',new Blob(['tampered']));
 await assert.rejects(()=>exportLargeResult(store,done,{device:mobile,sinkFactory:factory}),/bị thiếu hoặc hỏng/);
 assert.equal(aborted,true);assert.equal(finished,false);assert.ok(bytes>0);
 const c=new AbortController();aborted=false;await assert.rejects(()=>exportLargeResult(store,done,{device:mobile,signal:c.signal,sinkFactory:factory,onProgress:()=>c.abort()}),{name:'AbortError'});assert.equal(aborted,true);assert.equal(finished,false);
});
test('reject malformed image stage names, duplicate external paths',async()=>{
 const {store,done}=await produce('pdf-images',1,1,async()=>new Blob([new Uint8Array(zipSync({'../bad.jpg':new Uint8Array([1])},{level:0}))],{type:'application/zip'}));
 await assert.rejects(()=>exportLargeResult(store,done,{device:mobile}),/không hợp lệ/);
});

test('complete export uses one authoritative storage transaction, verifies every part and rejects stale identity before creating sink',async()=>{
 const {store,files,done}=await produce('native-txt',350,5,async pages=>new Blob([pages.map(p=>'FIXTURE-'+p).join('\n\n')],{type:'text/plain;charset=utf-8'}));
 let transactions=0,manifestReads=0,partReads=0;
 const counted={...store,transaction:<T>(fn:(b:JobBackend)=>Promise<T>)=>{transactions++;return store.transaction(b=>fn({...b,read:async key=>{if(key==='manifest.json')manifestReads++;else partReads++;return b.read(key)}}))}};
 const result=await exportLargeResult(counted,done,{device:mobile});assert.equal(transactions,1);assert.equal(manifestReads,1);assert.equal(partReads,70);assert.equal((await result.blob.text()).split('\n\n').length,350);await result.dispose();
 let sinkOpened=false;const bad={...done,createdAt:done.createdAt+1};
 await assert.rejects(exportLargeResult(counted,bad,{device:mobile,sinkFactory:async()=>{sinkOpened=true;throw Error('unexpected sink')}}),/thay đổi/);assert.equal(sinkOpened,false);
 const victim='part-'+done.id+'-0069.bin';const old=files.get(victim);assert(old);files.set(victim,new Blob(['X'.repeat(old.size)],{type:old.type}));
 await assert.rejects(exportLargeResult(counted,done,{device:mobile}),/bị thiếu hoặc hỏng/);
});

test('concurrent discard cannot interleave with assembled result; output remains exact and lock releases',async()=>{
 const files=new Map<string,Blob>(),backend:JobBackend={kind:'test',read:async k=>files.get(k)??null,write:async(k,v)=>{files.set(k,v)},remove:async k=>{files.delete(k)},clear:async()=>{files.clear()}};
 let queue=Promise.resolve();const lock=<T>(fn:()=>Promise<T>)=>{const task=queue.then(fn);queue=task.then(()=>{},()=>{});return task};
 const store=createJobStore(backend,lock),identity={kind:'native-txt',source:await fingerprintSource(new Blob(['FIXTURE SOURCE'])),params:await fingerprintValue({kind:'native-txt'}),units:[[0],[1],[2]]};
 const job=await createLocalJob(store,identity),done=await runLocalJob(store,job,identity,async p=>new Blob([p.join()],{type:'text/plain'}));
 let discard:Promise<void>|undefined,deleted=false;
 const result=await exportLargeResult(store,done,{device:mobile,onProgress:n=>{if(n===1){discard=store.discard(done).then(()=>{deleted=true});assert.equal(deleted,false)}if(n===2)assert.equal(deleted,false)}});
 assert.equal(await result.blob.text(),'0\n\n1\n\n2');await discard;assert(deleted);assert.equal(await store.read(),null);await result.dispose();
});

test('bounded file-backed writes preserve exact text and flattened ZIP while reducing write calls',async()=>{
 let tinyWrites=0,blobWrites=0,maxWrite=0;const makeSink=()=>{const parts:BlobPart[]=[];return{write:async (b:Uint8Array<ArrayBuffer>)=>{tinyWrites++;parts.push(b.slice())},writeSmallBlob:async (b:Blob)=>{blobWrites++;maxWrite=Math.max(maxWrite,b.size);parts.push(b)},finish:async(type:string)=>({blob:new Blob(parts,{type}),dispose:async()=>{}}),abort:async()=>{parts.length=0}}};
 const txt=await produce('native-txt',350,10,async p=>new Blob([p.map(i=>'FIXTURE-'+i).join('\n\n')],{type:'text/plain'}));
 const t=await exportLargeResult(txt.store,txt.done,{device:mobile,sinkFactory:async()=>makeSink()});assert.equal((await t.blob.text()).split('\n\n').length,350);assert.equal(blobWrites,35);assert.equal(tinyWrites,0);await t.dispose();
 blobWrites=0;tinyWrites=0;maxWrite=0;
 const jpg=await produce('pdf-images',500,5,async p=>new Blob([new Uint8Array(zipSync(Object.fromEntries(p.map(i=>['trang-'+String(i+1).padStart(4,'0')+'.jpg',new TextEncoder().encode('FIXTURE-'+i+'-'+ 'x'.repeat(2500))])),{level:0}))],{type:'application/zip'}));
 const z=await exportLargeResult(jpg.store,jpg.done,{device:mobile,sinkFactory:async()=>makeSink()});const files=unzipSync(new Uint8Array(await z.blob.arrayBuffer()));assert.equal(Object.keys(files).length,500);for(let i=0;i<500;i++)assert.equal(new TextDecoder().decode(files['trang-'+String(i+1).padStart(4,'0')+'.jpg']),'FIXTURE-'+i+'-'+'x'.repeat(2500));
 assert(blobWrites<30);assert(maxWrite<=4*1024*1024);await z.dispose();
});
