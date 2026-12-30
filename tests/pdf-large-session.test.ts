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
