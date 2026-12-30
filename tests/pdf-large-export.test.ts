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
