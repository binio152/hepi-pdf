import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument,StandardFonts,PDFString} from 'pdf-lib';
import {secureStageSize,secureMergeBudget,secureOrderIdentity,securePlanIdentity,secureResumeAction,hashSecureBytes,type SecureIdentityPage} from '../src/pdf-secure-job-identity.ts';
import {createSecureStageStore} from '../src/pdf-secure-job-store.ts';
import {stageRanges,mergeReviewedChunks} from '../src/pdf-redact-stages.ts';
import type {JobBackend} from '../src/pdf-local-jobs.ts';
function memoryStore(){
 const values=new Map<string,Blob>();let failManifest=false,damageRead=false;
 const backend:JobBackend={kind:'test',async read(k){const value=values.get(k);if(damageRead&&k.startsWith('part-')&&value)return new Blob(['x']);return value??null},async write(k,v){if(failManifest&&k==='manifest.json')throw new DOMException('quota','QuotaExceededError');values.set(k,v)},async remove(k){values.delete(k)},async clear(){values.clear()}};
 return {values,backend,make:()=>createSecureStageStore({kind:'test',transaction:fn=>fn(backend)}),failManifest:(v:boolean)=>{failManifest=v},damageRead:(v:boolean)=>{damageRead=v}}
}
async function imagePages(count:number){
 const canvas=createCanvas(32,32),ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,32,32);ctx.fillStyle='black';ctx.fillRect(0,0,16,16);
 const pdf=await PDFDocument.create({updateMetadata:false}),image=await pdf.embedJpg(canvas.toBuffer('image/jpeg',94));
 for(let i=0;i<count;i++)pdf.addPage([100,100]).drawImage(image,{x:0,y:0,width:100,height:100});
 return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'})
}
const page=(text:string):SecureIdentityPage=>({source:{bytes:new TextEncoder().encode('source')},index:0,rotation:0,width:100,height:100,overlays:[{kind:'text',id:'first',page:0,x:.1,y:.2,size:12,text},{kind:'cover',page:0,x:.2,y:.2,width:.4,height:.2,color:'#000000'}]});
const r={start:0,end:1};
test('adaptive conservative staging and merge budget, landscape touch passed as mobile',()=>{
 assert.equal(secureStageSize(40*1024**2,500,6,true),10);assert.equal(secureStageSize(100*1024**2,500,6,true),5);
 assert.equal(secureStageSize(40*1024**2,1000,8,false),25);assert.equal(secureMergeBudget(6,true),30*1024**2);
});
test('exact source/order/mask/crop/annotation identity independent of ephemeral IDs',async()=>{
 const a=page('SENSITIVE TEXT'),b=page('SENSITIVE TEXT');b.overlays=b.overlays.map(o=>({...o,id:'new-id',page:8}));
 const plan=await securePlanIdentity([a],r),order=await secureOrderIdentity([a]);
 assert.equal(plan,await securePlanIdentity([b],r));assert.equal(order,await secureOrderIdentity([b]));
 assert.notEqual(plan,await securePlanIdentity([page('changed')],r));
 assert.notEqual(plan,await securePlanIdentity([{...a,rotation:90}],r));
 assert.notEqual(plan,await securePlanIdentity([{...a,crop:{left:.1,right:0,top:0,bottom:0}}],r));
 assert.notEqual(plan,await securePlanIdentity([{...a,overlays:a.overlays.slice(0,1)}],r));
 assert.notEqual(order,await secureOrderIdentity([{...a,index:1}]));
 assert.notEqual(order,await secureOrderIdentity([{...a,source:{bytes:new TextEncoder().encode('wrong')}}]));
 const aborted=new AbortController();aborted.abort();await assert.rejects(hashSecureBytes(a.source!.bytes,aborted.signal),{name:'AbortError'});
});
test('persistent stage rejects source PDF, blocks mask loss, demands explicit matching plan and replacement confirmation',async()=>{
 const m=memoryStore(),store=m.make(),order=await secureOrderIdentity([page('private')]),plan=await securePlanIdentity([page('private')],r);
 let manifest=await store.create(order,1,5);
 const original=await PDFDocument.create({updateMetadata:false}),font=await original.embedFont(StandardFonts.Helvetica);original.addPage([100,100]).drawText('secret',{font});
 const raw=new Blob([new Uint8Array(await original.save())],{type:'application/pdf'});
 await assert.rejects(store.savePart(manifest,r,plan,raw,true),/đối tượng ngoài ảnh/);assert.equal((await store.read())?.parts.length,0);
 const blob=await imagePages(1),first=await store.savePart(manifest,r,plan,blob,true);manifest=first.manifest;
 const other=await securePlanIdentity([page('changed')],r);
 assert.equal(secureResumeAction(first.part,plan,true),'reuse');assert.equal(secureResumeAction(first.part,other,false),'block');assert.equal(secureResumeAction(first.part,other,true),'confirm-replace');
 await assert.rejects(store.savePart(manifest,r,other,blob,false,undefined,true),/bỏ hết vùng che/);
 await assert.rejects(store.savePart(manifest,r,other,blob,true),/xác nhận riêng/);
 await assert.rejects(store.getPart(manifest,first.part,other),/không khớp/);
 const fresh=m.make();assert.equal((await fresh.read())?.id,manifest.id);assert.equal(await (await fresh.getPart(manifest,first.part,plan)).arrayBuffer().then(x=>x.byteLength),blob.size);
 const json=await m.values.get('manifest.json')!.text();assert(!json.includes('private'));assert(!json.includes('secret'));assert(!json.includes('source'));
 const replacement=await fresh.savePart(manifest,r,other,blob,true,undefined,true);assert.equal(m.values.size,2);
 await assert.rejects(store.savePart(manifest,r,plan,blob,true,undefined,true),/tab khác/);
 await assert.rejects(store.getPart(manifest,first.part,plan),/không khớp/);assert.equal(replacement.manifest.parts[0].plan,other);
});
test('quota, interrupted/invalid writes, eviction and corruption preserve or reject checkpoint',async()=>{
 const m=memoryStore(),store=m.make(),order='a'.repeat(64),plan='b'.repeat(64),manifest=await store.create(order,6,5),r1={start:0,end:5},r2={start:5,end:6};
 const first=await store.savePart(manifest,r1,plan,await imagePages(5),true);
 m.failManifest(true);await assert.rejects(store.savePart(first.manifest,r2,plan,await imagePages(1),false),{name:'QuotaExceededError'});m.failManifest(false);
 assert.equal((await store.read())?.parts.length,1);assert.equal(m.values.size,2);
 m.damageRead(true);await assert.rejects(store.savePart(first.manifest,r2,plan,await imagePages(1),false),/không khớp/);m.damageRead(false);
 assert.equal((await store.read())?.parts.length,1);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(store.savePart(first.manifest,r2,plan,await imagePages(1),false,cancelled.signal),{name:'AbortError'});
 const key=[...m.values.keys()].find(k=>k.startsWith('part-'))!;m.values.set(key,new Blob(['corrupt']));
 await assert.rejects(store.getPart(first.manifest,first.part,plan),/không khớp/);m.values.delete(key);
 await assert.rejects(store.getPart(first.manifest,first.part,plan),/không khớp/);await store.discard(first.manifest);assert.equal(m.values.size,0)
});
test('250 real lightweight raster pages persisted in 25 segments and merged from refs, budget rejects before reading',async()=>{
 const m=memoryStore(),store=m.make(),plan='c'.repeat(64),ranges=stageRanges(250,10),manifest=await store.create('d'.repeat(64),250,10);let current=manifest;
 const ten=await imagePages(10);
 for(const range of ranges)current=(await store.savePart(current,range,plan,ten,true)).manifest;
 assert.equal(current.parts.length,25);let reads=0;
 const refs=current.parts.map(part=>({range:part.range,pages:Array.from({length:10},(_,i)=>part.range.start+i),size:part.bytes,readBlob:async()=>{reads++;return store.getPart(current,part,plan)}}));
 await assert.rejects(mergeReviewedChunks(refs,250,{maxBytes:100}),/giới hạn/);assert.equal(reads,0);
 const bytes=await mergeReviewedChunks(refs,250,{maxBytes:30*1024**2});assert.equal(reads,25);assert.equal((await PDFDocument.load(bytes)).getPageCount(),250);
});

test('unexpected metadata and unreachable hidden objects are rejected before persistence',async()=>{
 const m=memoryStore(),store=m.make(),manifest=await store.create('e'.repeat(64),1,5);
 const clean=await imagePages(1),withMetadata=await PDFDocument.load(await clean.arrayBuffer(),{updateMetadata:false});withMetadata.setSubject('hidden subject');
 const metadata=new Blob([new Uint8Array(await withMetadata.save({updateFieldAppearances:false}))],{type:'application/pdf'});
 await assert.rejects(store.savePart(manifest,r,'f'.repeat(64),metadata,true),/không phải bản ảnh/);
 const withOrphan=await PDFDocument.load(await clean.arrayBuffer(),{updateMetadata:false});withOrphan.context.register(PDFString.of('hidden raw content'));
 const orphan=new Blob([new Uint8Array(await withOrphan.save({updateFieldAppearances:false}))],{type:'application/pdf'});
 await assert.rejects(store.savePart(manifest,r,'f'.repeat(64),orphan,true),/đối tượng ẩn/);
 assert.equal((await store.read())?.parts.length,0);
});

test('stale secure discard cannot erase a newer verified segment in the same job',async()=>{
 const m=memoryStore(),firstTab=m.make(),secondTab=m.make(),plan='c'.repeat(64),manifest=await firstTab.create('d'.repeat(64),6,5);
 const first=await firstTab.savePart(manifest,{start:0,end:5},plan,await imagePages(5),true);
 const final=await secondTab.savePart(first.manifest,{start:5,end:6},plan,await imagePages(1),false);
 await assert.rejects(firstTab.discard(first.manifest),/tab khác/);
 assert.deepEqual(await secondTab.read(),final.manifest);
 const retained=await secondTab.getPart(final.manifest,final.part,plan);
 assert.equal((await PDFDocument.load(await retained.arrayBuffer())).getPageCount(),1);
 await secondTab.discard(final.manifest);assert.equal(m.values.size,0)
});

test('unreadable-only secure recovery cannot erase a new readable manifest',async()=>{
 const m=memoryStore(),store=m.make(),other=m.make();
 m.values.set('manifest.json',new Blob(['{broken']));
 await assert.rejects(store.read());
 await store.discardUnreadable();assert.equal(m.values.size,0);
 const created=await other.create('a'.repeat(64),1,5);
 await assert.rejects(store.discardUnreadable(),/đã đọc được/);
 assert.deepEqual(await other.read(),created);
 await other.discard(created);assert.equal(m.values.size,0)
});

test('single reviewed plan automatically commits sequential stages, stops on cancel, restores exact source and merges verified output',async()=>{
 const {preflightAutomaticSecure,runAutomaticSecure}=await import('../src/pdf-secure-auto.ts');
 const m=memoryStore(),store=m.make(),source=page('synthetic QA').source!;
 const pages=Array.from({length:12},(_,index)=>({...page('synthetic QA'),source,index}));
 const ranges=stageRanges(pages.length,5),hashes=new Map<Uint8Array,string>();
 let manifest=await store.create(await secureOrderIdentity(pages,hashes),pages.length,5);
 const aborted=new AbortController(),calls:number[]=[];
 async function commit(current:typeof manifest,range:typeof r,signal?:AbortSignal){
  calls.push(range.start);
  const selected=pages.slice(range.start,range.end),plan=await securePlanIdentity(selected,range,hashes,signal);
  const previous=current.parts.find(p=>p.range.start===range.start);
  if(previous){assert.equal(previous.plan,plan);await store.getPart(current,previous,plan,signal);return current}
  return (await store.savePart(current,range,plan,await imagePages(selected.length),true,signal)).manifest;
 }
 await preflightAutomaticSecure(pages,ranges,{saved:manifest,hashes});
 await assert.rejects(runAutomaticSecure(manifest,ranges,async(current,range)=>{
  const next=await commit(current,range,aborted.signal);if(range.start===0)aborted.abort();return next;
 },aborted.signal),{name:'AbortError'});
 assert.deepEqual(calls,[0]);manifest=(await store.read())!;assert.equal(manifest.parts.length,1);
 const restored=pages.map(p=>({...p,source:{bytes:p.source!.bytes.slice()},overlays:p.overlays.map(o=>({...o,id:'fresh'}))}));
 const freshHashes=new Map<Uint8Array,string>();
 await preflightAutomaticSecure(restored,ranges,{saved:manifest,hashes:freshHashes});
 const final=await runAutomaticSecure(manifest,ranges,(current,range)=>commit(current,range));
 assert.deepEqual(calls,[0,0,5,10]);assert.equal(final.parts.length,3);
 const refs=final.parts.map(part=>({range:part.range,pages:restored.slice(part.range.start,part.range.end),size:part.bytes,readBlob:()=>store.getPart(final,part,part.plan)}));
 const result=await mergeReviewedChunks(refs,12,{maxBytes:30*1024**2});
 const pdf=await PDFDocument.load(result,{updateMetadata:false});assert.equal(pdf.getPageCount(),12);
 assert(!Buffer.from(result).toString('latin1').includes('synthetic QA'));
 assert.deepEqual(pages[0].source!.bytes,source.bytes);
 const json=await m.values.get('manifest.json')!.text();assert(!json.includes('synthetic QA'));assert(!json.includes('source'));
 await assert.rejects(mergeReviewedChunks(refs.slice(0,2),12),/Chưa xử lý đủ/);
});
test('automatic preflight refuses changed later mask, lost mask, incorrect source/order or incomplete ranges without rewriting prior checkpoint',async()=>{
 const {preflightAutomaticSecure,runAutomaticSecure}=await import('../src/pdf-secure-auto.ts');
 const m=memoryStore(),store=m.make(),source=page('synthetic').source!;
 const pages=Array.from({length:11},(_,index)=>({...page('synthetic'),source,index}));
 const ranges=stageRanges(11,5);
 let manifest=await store.create(await secureOrderIdentity(pages),11,5);
 const last=ranges[2],plan=await securePlanIdentity(pages.slice(last.start,last.end),last);
 manifest=(await store.savePart(manifest,last,plan,await imagePages(1),true)).manifest;
 const changed=pages.map((p,i)=>i===10?{...p,overlays:p.overlays.map(a=>a.kind==='cover'?{...a,x:.3}:a)}:p);
 const removed=pages.map((p,i)=>i===10?{...p,overlays:p.overlays.filter(a=>a.kind!=='cover')}:p);
 const wrongSource=pages.map(p=>({...p,source:{bytes:new TextEncoder().encode('different synthetic source')}}));
 let calls=0;
 async function attempt(current:typeof pages,selected=ranges){
  await preflightAutomaticSecure(current,selected,{saved:manifest});
  await runAutomaticSecure(manifest,selected,async m=>{calls++;return m});
 }
 await assert.rejects(attempt(changed),/không khớp/);
 await assert.rejects(attempt(removed),/không khớp/);
 await assert.rejects(attempt(wrongSource),/Tài liệu gốc/);
 await assert.rejects(attempt([...pages].reverse()),/thứ tự/);
 await assert.rejects(attempt(pages,ranges.slice(0,2)),/chưa đủ trang/);
 assert.equal(calls,0);assert.deepEqual(await store.read(),manifest);
 assert.equal((await store.getPart(manifest,manifest.parts[0],plan)).size,manifest.parts[0].bytes);
 const aborted=new AbortController();aborted.abort();
 await assert.rejects(preflightAutomaticSecure(pages,ranges,{saved:manifest,signal:aborted.signal}),{name:'AbortError'});
 const memory={range:last,pages:pages.slice(last.start,last.end),blob:await imagePages(1)};
 await assert.rejects(preflightAutomaticSecure(changed,ranges,{chunks:[memory]}),/đã đổi/);
});


test('paused secure confirmation can be reused only when page and scan contexts remain exact',async()=>{
 const {sameReviewContext}=await import('../src/pdf-secure-auto.ts');const pages=[{id:'fixture'}],hits=[{id:'fixture-hit'}],scanned={fixture:true},fields=['custom'];const initial=[pages,hits,scanned,fields,'TEST',false];
 assert(sameReviewContext(initial,[pages,hits,scanned,fields,'TEST',false]));
 for(const changed of [[pages,[...hits],scanned,fields,'TEST',false],[pages,hits,{...scanned},fields,'TEST',false],[[...pages],hits,scanned,fields,'TEST',false],[pages,hits,scanned,fields,'OTHER',false],[pages,hits,scanned,fields,'TEST',true]])assert(!sameReviewContext(initial,changed));assert(!sameReviewContext(null,initial));
});
