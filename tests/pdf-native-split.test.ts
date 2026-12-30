import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PDFDocument,PDFName,PDFArray,PDFDict,degrees,StandardFonts} from 'pdf-lib';
import {unzipSync} from 'fflate';
import {openNativeSplit} from '../src/pdf-native-split.ts';
import {nativeSplitSourceLimit} from '../src/pdf-native-split-policy.ts';
import {largeProfile,partFilename} from '../src/pdf-large-plan.ts';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend} from '../src/pdf-local-jobs.ts';
import {exportLargeResult} from '../src/pdf-large-export.ts';
const device={mobile:false,memory:16};
async function source(count=8){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<count;i++){const page=doc.addPage([300+i,400]);page.setRotation(degrees(i%4*90));page.setCropBox(10,20,250+i,350);page.drawText('SYNTHETIC '+i,{x:30,y:50,font,size:12})}
 return doc
}
const blob=async(doc:PDFDocument)=>new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
test('native split preserves exact selected page order, visible geometry, and text streams; durable checkpoints and ZIP',async()=>{
 const pdf=await source(),input=await blob(pdf),session=await openNativeSplit(input,false),original=await input.arrayBuffer();
 const backendFiles=new Map<string,Blob>();
 const backend:JobBackend={kind:'test',read:async k=>backendFiles.get(k)??null,write:async(k,v)=>{backendFiles.set(k,v)},remove:async k=>{backendFiles.delete(k)},clear:async()=>{backendFiles.clear()}};
 const store=createJobStore(backend,async f=>f());
 const identity={kind:'native-split',source:await fingerprintSource(input),params:await fingerprintValue({kind:'native-split'}),units:[[6,1],[3,0],[5]]};
 const start=await createLocalJob(store,identity),signal=new AbortController();
 await assert.rejects(()=>runLocalJob(store,start,identity,async pages=>new Blob([new Uint8Array(await session.part(pages,24*1024**2))],{type:'application/pdf'}),{signal:signal.signal,onProgress:m=>{if(m.parts.length===1)signal.abort()}}),{name:'AbortError'});
 const saved=await store.read();assert.equal(saved?.parts.length,1);
 const reloaded=await openNativeSplit(input,false),calls:number[][]=[];
 const done=await runLocalJob(store,saved!,identity,async pages=>{calls.push(pages);return new Blob([new Uint8Array(await reloaded.part(pages,24*1024**2))],{type:'application/pdf'})});
 assert.deepEqual(calls,[[3,0],[5]]);
 const result=await exportLargeResult(store,done,{device});assert.equal(result.format,'zip');assert.equal(result.name,'hepi-pdf-tach.zip');
 const archive=unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
 assert.deepEqual(Object.keys(archive),done.units.map((_,i)=>partFilename('native-split',done.units,i)));
 for(const [i,name] of Object.keys(archive).entries()){
  const part=await PDFDocument.load(archive[name]);assert.equal(part.getPageCount(),done.units[i].length);
  for(const [j,index] of done.units[i].entries()){
   const page=part.getPage(j),before=pdf.getPage(index);
   assert.deepEqual(page.getMediaBox(),before.getMediaBox());assert.deepEqual(page.getCropBox(),before.getCropBox());assert.equal(page.getRotation().angle,before.getRotation().angle);assert.ok(page.node.Contents());
  }
 }
 assert.deepEqual(await input.arrayBuffer(),original);assert.equal(backendFiles.size,4);await result.dispose();
});
test('native split refuses signature, forms, outlines, annotation, encrypted input, invalid pages; cap fails before reading',async()=>{
 const make=()=>source(1),n=(s:string)=>PDFName.of(s);
 let pdf=await make();pdf.getForm().createTextField('example').addToPage(pdf.getPage(0));await assert.rejects(()=>blob(pdf).then(b=>openNativeSplit(b,false)),/biểu mẫu/);
 pdf=await make();pdf.catalog.set(n('Perms'),pdf.context.obj({}));await assert.rejects(()=>blob(pdf).then(b=>openNativeSplit(b,false)),/ký số/);
 pdf=await make();pdf.catalog.set(n('Outlines'),pdf.context.obj({}));await assert.rejects(()=>blob(pdf).then(b=>openNativeSplit(b,false)),/dấu trang/);
 pdf=await make();pdf.getPage(0).node.set(n('Annots'),pdf.context.obj([pdf.context.obj({Type:'Annot',Subtype:'Link',Rect:[0,0,10,10]})]));await assert.rejects(()=>blob(pdf).then(b=>openNativeSplit(b,false)),/chú thích/);
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));await assert.rejects(()=>openNativeSplit(new Blob([new Uint8Array(encrypted)]),false),/mã hóa/);
 const session=await openNativeSplit(await blob(await make()),false);await assert.rejects(()=>session.part([0,0],100000));await assert.rejects(()=>session.part([1],100000));await assert.rejects(()=>session.part([0],1),{name:'NativeSplitPartBudgetError'});
 class Huge extends Blob{override get size(){return nativeSplitSourceLimit(true)+1}override async arrayBuffer():Promise<ArrayBuffer>{throw Error('unexpected read')}}
 await assert.rejects(()=>openNativeSplit(new Huge(['x']),true),/tối đa 40 MiB/);
 assert.throws(()=>largeProfile(nativeSplitSourceLimit(true)+1,1,'native-split',{mobile:true,memory:6}),/40 MiB/);assert.throws(()=>largeProfile(nativeSplitSourceLimit(false)+1,1,'native-split',device),/100 MiB/);
});

test('native split adaptive backoff preserves committed part and stable order across reload',async()=>{
 const input=await blob(await source(6)),engine=await openNativeSplit(input,false),max=48*1024**2;
 const order=[4,2,5,0,3],singles=await Promise.all(order.map(page=>engine.part([page],max)));
 const cap=Math.max(...singles.map(x=>x.byteLength));
 assert.ok((await engine.part(order.slice(1),max)).byteLength>cap);
 const files=new Map<string,Blob>(),backend:JobBackend={kind:'test',read:async k=>files.get(k)??null,write:async(k,v)=>{files.set(k,v)},remove:async k=>{files.delete(k)},clear:async()=>{files.clear()}};
 const store=createJobStore(backend,async f=>f()),identity={kind:'native-split',source:await fingerprintSource(input),params:await fingerprintValue({kind:'native-split',cap}),units:[[4],[2,5,0,3]]};
 const start=await createLocalJob(store,identity),signal=new AbortController();
 const process=async(pages:number[])=>new Blob([new Uint8Array(await engine.part(pages,cap))],{type:'application/pdf'});
 await assert.rejects(()=>runLocalJob(store,start,identity,process,{signal:signal.signal,splitOversized:e=>e instanceof Error&&e.name==='NativeSplitPartBudgetError',onSplit:(m,index)=>{assert.equal(index,1);assert.equal(m.parts.length,1);signal.abort()}}),{name:'AbortError'});
 const saved=(await store.read())!;assert.deepEqual(saved.units,[[4],[2,5],[0,3]]);const verified=await store.getPart(saved,0);
 const reloaded=await openNativeSplit(input,false),done=await runLocalJob(store,saved,saved,async pages=>new Blob([new Uint8Array(await reloaded.part(pages,cap))],{type:'application/pdf'}),{splitOversized:e=>e instanceof Error&&e.name==='NativeSplitPartBudgetError'});
 assert.deepEqual(done.units.flat(),order);assert.deepEqual(await (await store.getPart(done,0)).arrayBuffer(),await verified.arrayBuffer());
 const actual:number[]=[];
 for(let i=0;i<done.parts.length;i++){const part=await store.getPart(done,i);assert.ok(part.size<=cap);const doc=await PDFDocument.load(await part.arrayBuffer());actual.push(...doc.getPages().map(p=>p.getWidth()-300))}
 assert.deepEqual(actual,order)
});
