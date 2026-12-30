import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {unzipSync} from 'fflate';
import {openNativeSplit} from '../src/pdf-native-split.ts';
import {largeProfile,makeLargeUnits,partFilename} from '../src/pdf-large-plan.ts';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend} from '../src/pdf-local-jobs.ts';
import {exportLargeResult} from '../src/pdf-large-export.ts';
import {withLargeSession} from '../src/pdf-large-session.ts';

// Synthetic pages only. Device profiles simulate chunk budgets, NOT physical RAM.
for(const {count,device} of [{count:350,device:{mobile:true,memory:6}},{count:650,device:{mobile:false,memory:16}}])test(`native ${count}-page checkpoint, restart and verified ZIP across tool chain`,async()=>{
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<count;i++)doc.addPage([300+i/10,400]).drawText('FIXTURE PAGE '+(i+1),{x:25,y:210,font,size:12});
 const bytes=new Uint8Array(await doc.save()),source=new Blob([bytes],{type:'application/pdf'}),profile=largeProfile(bytes.length,count,'native-split',device);
 const units=makeLargeUnits(Array.from({length:count},(_,i)=>i),profile.batchSize);
 const entries=new Map<string,Blob>(),backend:JobBackend={kind:'test',read:async key=>entries.get(key)??null,write:async(key,blob)=>{entries.set(key,blob)},remove:async key=>{entries.delete(key)},clear:async()=>{entries.clear()}};
 const store=createJobStore(backend,async fn=>fn()),identity={kind:'native-split',source:await fingerprintSource(source),params:await fingerprintValue({kind:'native-split',max:profile.maxPartBytes}),units};
 const saved=await createLocalJob(store,identity),controller=new AbortController();let opens=0,closes=0;
 const create=async()=>{opens++;const donor=await openNativeSplit(source,profile.constrained);return {process:async(indices:number[])=>new Blob([new Uint8Array(await donor.part(indices,profile.maxPartBytes))],{type:'application/pdf'}),close:async()=>{closes++}}};
 await assert.rejects(withLargeSession(create,async session=>runLocalJob(store,saved,identity,p=>session!.process(p),{signal:controller.signal,onProgress:m=>{if(m.parts.length===3)controller.abort()}})),{name:'AbortError'});
 const checkpoint=(await store.read())!;assert.equal(checkpoint.parts.length,3);assert.equal(opens,1);assert.equal(closes,1);
 const prior=await Promise.all(checkpoint.parts.map((_,i)=>store.getPart(checkpoint,i).then(p=>p.arrayBuffer()))),processed:number[]=[];
 const done=await withLargeSession(create,async session=>runLocalJob(store,checkpoint,identity,indices=>{processed.push(...indices);return session!.process(indices)}));
 assert.deepEqual(processed,units.slice(3).flat());assert.equal(opens,2);assert.equal(closes,2);
 for(let i=0;i<3;i++)assert.deepEqual(await (await store.getPart(done,i)).arrayBuffer(),prior[i]);
 const result=await exportLargeResult(store,done,{device});assert.equal(result.format,'zip');
 try{const zip=unzipSync(new Uint8Array(await result.blob.arrayBuffer()));assert.deepEqual(Object.keys(zip),units.map((_,i)=>partFilename('native-split',units,i)));let n=0;
  for(const [i,key] of Object.keys(zip).entries()){const pdf=await PDFDocument.load(zip[key]);assert.equal(pdf.getPageCount(),units[i].length);for(const page of pdf.getPages()){assert(Math.abs(page.getWidth()-(300+n/10))<1e-6);assert.ok(page.node.Contents());n++}}
  assert.equal(n,count);assert.deepEqual(new Uint8Array(await source.arrayBuffer()),bytes);
 }finally{await result.dispose()}
});
