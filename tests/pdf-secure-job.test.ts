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
