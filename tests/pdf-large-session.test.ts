import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {withLargeSession} from '../src/pdf-large-session.ts';
import {openNativeSplit} from '../src/pdf-native-split.ts';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend} from '../src/pdf-local-jobs.ts';

test('native draft stage lifecycle opens once per attempt, closes on pause; resume verifies source and order',async()=>{
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<4;i++)doc.addPage([300+i,400]).drawText('Synthetic '+i,{x:20,y:40,font});
 const source=new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 const files=new Map<string,Blob>(),backend:JobBackend={kind:'test',read:async k=>files.get(k)??null,write:async(k,v)=>{files.set(k,v)},remove:async k=>{files.delete(k)},clear:async()=>{files.clear()}};
 const store=createJobStore(backend,async f=>f()),identity={kind:'native-split',source:await fingerprintSource(source),params:await fingerprintValue({kind:'native-split'}),units:[[0],[1],[2],[3]]};
 let creates=0,closes=0;
 const create=async()=>{creates++;const donor=await openNativeSplit(source,false);return {process:async(p:number[])=>new Blob([new Uint8Array(await donor.part(p,24*1024**2))],{type:'application/pdf'}),close:async()=>{closes++}}};
 const start=await createLocalJob(store,identity),ctrl=new AbortController();
 await assert.rejects(()=>withLargeSession(create,async session=>{assert(session);return runLocalJob(store,start,identity,p=>session.process(p),{signal:ctrl.signal,onProgress:m=>{if(m.parts.length===2)ctrl.abort()}})}),{name:'AbortError'});
 assert.equal(creates,1);assert.equal(closes,1);const saved=(await store.read())!;assert.equal(saved.parts.length,2);
 const attempted:string[]=[];
 await assert.rejects(()=>withLargeSession(create,async session=>{assert(session);return runLocalJob(store,saved,{...identity,source:'a'.repeat(64)},async p=>{attempted.push(p.join());return session.process(p)})}));
 assert.equal(attempted.length,0);assert.equal(creates,2);assert.equal(closes,2);
 const done=await withLargeSession(create,async session=>{assert(session);return runLocalJob(store,saved,identity,async p=>{attempted.push(p.join());return session.process(p)})});
 assert.equal(creates,3);assert.equal(closes,3);assert.deepEqual(attempted,['2','3']);
 const widths:number[]=[];for(let i=0;i<done.parts.length;i++){const part=await store.getPart(done,i),pdf=await PDFDocument.load(await part.arrayBuffer());widths.push(pdf.getPage(0).getWidth())}
 assert.deepEqual(widths,[300,301,302,303])
});


test('strict native preflight rejects an attachment before a new manifest; existing verified progress is preserved',async()=>{
 const doc=await PDFDocument.create();doc.addPage([300,400]);doc.addPage([310,400]);
 await doc.attach(new TextEncoder().encode('SYNTHETIC data'),'supplement.txt',{mimeType:'text/plain'});
 const attached=new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
 const files=new Map<string,Blob>(),backend:JobBackend={kind:'test',read:async k=>files.get(k)??null,write:async(k,v)=>{files.set(k,v)},remove:async k=>{files.delete(k)},clear:async()=>{files.clear()}};
 const store=createJobStore(backend,async f=>f()),identity={kind:'native-split',source:await fingerprintSource(attached),params:await fingerprintValue({kind:'native-split'}),units:[[0],[1]]};
 let creates=0,closes=0,workCalls=0;
 const attempt=()=>withLargeSession(async()=>{
  creates++;
  return {preflight:async()=>{await openNativeSplit(attached,false)},close:async()=>{closes++}};
 },async()=>{workCalls++;return createLocalJob(store,identity)},async session=>{await session!.preflight()});
 await assert.rejects(attempt,/cấu trúc hoặc dữ liệu tương tác/);
 assert.equal(workCalls,0);assert.equal(creates,1);assert.equal(closes,1);assert.equal(await store.read(),null);
 const existing=await createLocalJob(store,{...identity,kind:'native-txt',source:'a'.repeat(64)});
 const partial=await runLocalJob(store,existing,existing,async indices=>new Blob([String(indices[0])],{type:'text/plain'}),{});
 await assert.rejects(attempt,/cấu trúc hoặc dữ liệu tương tác/);
 assert.equal(workCalls,0);assert.equal(creates,2);assert.equal(closes,2);assert.deepEqual(await store.read(),partial);
});

test('strict preflight and ordinary edited split preserve order, rotation, crop, overlay content and blank pages',async()=>{
 const {assemblePdf,applyOverlays,inspectPdf}=await import('../src/pdf-engine.ts');
 const {cropPdfPages}=await import('../src/pdf-common.ts');
 const doc=await PDFDocument.create();doc.addPage([300,400]);doc.addPage([310,410]);const bytes=await doc.save();
 let validated=false,closed=false;
 const source=new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
 const result=await withLargeSession(async()=>({preflight:async()=>{await openNativeSplit(source,false);validated=true},close:async()=>{closed=true}}),async()=>{
  assert(validated);
  const assembled=await assemblePdf([{bytes,pageIndex:1,rotation:90},{blank:{width:500,height:600}},{bytes,pageIndex:0}]);
  const cropped=await cropPdfPages(assembled,[{page:0,left:.1,top:0,right:0,bottom:0}]);
  return applyOverlays(cropped,[{kind:'text',page:0,x:.1,y:.1,text:'SYNTHETIC EDIT',size:12}]);
 },async session=>{await session!.preflight()});
 assert(closed);
 const infos=await inspectPdf(result);
 assert.equal(infos.length,3);assert.equal(infos[0].rotation,90);
 assert.deepEqual([infos[1].width,infos[1].height,infos[2].width,infos[2].height],[500,600,300,400]);
 assert(infos[0].width<410,'crop should reduce visible width');
 const resultDoc=await PDFDocument.load(result);
 assert(resultDoc.getPage(0).node.Contents());
});
