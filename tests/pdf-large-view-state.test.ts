import test from 'node:test';
import assert from 'node:assert/strict';
import {assertExpectedLargeJob,savedLargeJobPresentation,hasDraftRestartConflict} from '../src/pdf-large-view-state.ts';
import {createJobStore,createLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobBackend} from '../src/pdf-local-jobs.ts';
import {securePlanIdentity,type SecureIdentityPage} from '../src/pdf-secure-job-identity.ts';
import type {JobManifest} from '../src/pdf-local-jobs.ts';
const hash=(s:string)=>s.repeat(64);
const original:JobManifest={version:1,id:'00000000-0000-4000-8000-000000000001',createdAt:1,kind:'pdf-images',source:hash('a'),params:hash('b'),units:[[0],[1]],parts:[{size:1,sha256:hash('c'),type:'application/zip'}]};
const copy=()=>structuredClone(original);
test('only the exact job displayed may be resumed; a same-source replacement is not adopted',()=>{
 assert.doesNotThrow(()=>assertExpectedLargeJob(null,null));assert.doesNotThrow(()=>assertExpectedLargeJob(original,copy()));
 assert.throws(()=>assertExpectedLargeJob(null,copy()),/tab khác/);
 assert.throws(()=>assertExpectedLargeJob(original,null),/tab khác/);
 for(const change of [
  {id:'00000000-0000-4000-8000-000000000002'},{kind:'native-txt'},{source:hash('d')},{params:hash('d')},{units:[[1],[0]]},
  {parts:[...original.parts,{size:1,sha256:hash('d'),type:'application/zip'}]},{parts:[{size:2,sha256:hash('c'),type:'application/zip'}]},
  {parts:[{size:1,sha256:hash('d'),type:'application/zip'}]},{createdAt:2},
 ])assert.throws(()=>assertExpectedLargeJob(original,{...copy(),...change}),/tab khác/)
});
test('complete old job is explicitly separated from changed or unverified source',()=>{
 const completed={...copy(),parts:[...original.parts,{size:1,sha256:hash('d'),type:'application/zip'}]};
 assert.deepEqual(savedLargeJobPresentation(completed,null,'pdf-images'),{matched:false,mismatched:false,requestedConflict:false,oldResult:true});
 assert.deepEqual(savedLargeJobPresentation(completed,hash('f'),'pdf-images'),{matched:false,mismatched:true,requestedConflict:false,oldResult:true});
 assert.deepEqual(savedLargeJobPresentation(completed,original.source,'pdf-images'),{matched:true,mismatched:false,requestedConflict:false,oldResult:false});
 assert.equal(savedLargeJobPresentation(completed,original.source,'ocr-txt').oldResult,true);
 assert.equal(savedLargeJobPresentation(null,null).oldResult,false)
});
test('restored format/range differs from newly requested draft and stays labelled saved',()=>{
 const draft={count:2,range:'1-2',format:'png' as const};
 assert.equal(savedLargeJobPresentation(original,original.source,'pdf-images',draft,'png').oldResult,false);
 assert.equal(savedLargeJobPresentation(original,original.source,'pdf-images',{...draft,format:'jpeg'},'png').requestedConflict,true);
 assert.equal(savedLargeJobPresentation(original,original.source,'pdf-images',{...draft,range:'2'},'png').requestedConflict,true);
 assert.equal(savedLargeJobPresentation(original,original.source,'pdf-images',{...draft,count:1,range:''},'png').requestedConflict,true);
 assert.equal(savedLargeJobPresentation({...original,kind:'ocr-txt'},null,'pdf-images',draft).mismatched,true)
});
test('workspace plan fingerprint binds source, page order, rotation, crop and overlays; raw PDF hash cannot replace it',async()=>{
 const bytes=new Uint8Array([1,2,3]),pages:SecureIdentityPage[]=[
  {source:{bytes},index:0,width:300,height:400,rotation:0,overlays:[]},
  {source:{bytes},index:1,width:300,height:400,rotation:0,overlays:[]}
 ];
 const id=async(p:SecureIdentityPage[])=>fingerprintValue(['workspace-image-plan-v1',await securePlanIdentity(p,{start:0,end:p.length})]);
 const value=await id(pages);
 assert.equal(await id(structuredClone(pages)),value);
 assert.notEqual(await id([...pages].reverse()),value);
 assert.notEqual(await id([{...pages[0],rotation:90},pages[1]]),value);
 assert.notEqual(await id([{...pages[0],crop:{left:.1,right:0,top:0,bottom:0}},pages[1]]),value);
 assert.notEqual(await id([{...pages[0],overlays:[{kind:'text',page:0,x:.1,y:.2,size:12,text:'synthetic'}]},pages[1]]),value);
 assert.notEqual(await id([{...pages[0],source:{bytes:new Uint8Array([1,2,4])}},pages[1]]),value);
 assert.notEqual(await fingerprintSource(new Blob([bytes])),value);
 assert.equal(savedLargeJobPresentation({...original,source:value},await id([...pages].reverse()),'pdf-images').mismatched,true)
});

 test('stale resume after another tab replaces the job cannot touch the new checkpoint',async()=>{
  const data=new Map<string,Blob>();
  const backend:JobBackend={kind:'test',async read(n){return data.get(n)??null},async write(n,b){data.set(n,b)},async remove(n){data.delete(n)},async clear(){data.clear()}};
  const store=createJobStore(backend,async fn=>fn());
  const id={kind:'pdf-images',source:hash('a'),params:hash('b'),units:[[0],[1]]};
  const stale=await createLocalJob(store,id);
  await store.discard(stale);
  const replacement=await createLocalJob(store,{...id,kind:'native-txt',params:hash('c')});
  let processCalls=0;
  const resumeDisplayed=async(expected:JobManifest|null)=>{
   const current=await store.read();assertExpectedLargeJob(expected,current);
   return runLocalJob(store,current!,current!,async p=>{processCalls++;return new Blob([p.join(',')],{type:'text/plain'})})
  };
  await assert.rejects(()=>resumeDisplayed(stale),/tab khác/);
  await assert.rejects(()=>resumeDisplayed(null),/tab khác/);
  assert.equal(processCalls,0);assert.deepEqual(await store.read(),replacement);
  const done=await resumeDisplayed(replacement);assert.equal(processCalls,2);assert.equal(done.parts.length,2);
  assert.equal(await (await store.getPart(done,0)).text(),'0');
  assert.equal(await (await store.getPart(done,1)).text(),'1');
 });

test('automatic download requires complete foreground job and active non-aborted controller',async()=>{
 const {shouldAutoDownload}=await import('../src/pdf-large-view-state.ts');const completed={...original,parts:[...original.parts,{size:1,sha256:hash('d'),type:'application/zip'}]};const ctrl=new AbortController();
 assert(shouldAutoDownload(completed,ctrl.signal,true,'visible'));assert(!shouldAutoDownload(original,ctrl.signal,true,'visible'));assert(!shouldAutoDownload(completed,ctrl.signal,true,'hidden'));assert(!shouldAutoDownload(completed,ctrl.signal,false,'visible'));ctrl.abort();assert(!shouldAutoDownload(completed,ctrl.signal,true,'visible'));
});


test('workspace OCR and edited native split plan revisions prevent old unsafe checkpoints from being adopted',async()=>{
 const {workspaceLargePlanTag}=await import('../src/pdf-large-plan.ts');
 assert.equal(workspaceLargePlanTag('ocr-txt',false),'workspace-ocr-txt-plan-v2');
 assert.equal(workspaceLargePlanTag('ocr-txt',true),'workspace-ocr-txt-plan-v2');
 assert.equal(workspaceLargePlanTag('native-split',false),'workspace-native-split-plan-v2');
 assert.equal(workspaceLargePlanTag('native-split',true),'workspace-native-split-plan-v1');
 assert.equal(workspaceLargePlanTag('pdf-images',false),'workspace-image-plan-v1');
 assert.equal(workspaceLargePlanTag('raster-pdf',false),'workspace-raster-pdf-plan-v1');
 assert.equal(workspaceLargePlanTag('native-txt',false),'workspace-native-txt-plan-v1');
 const old=await fingerprintValue(['workspace-ocr-txt-plan-v1','same-draft']);
 const revised=await fingerprintValue([workspaceLargePlanTag('ocr-txt',false),'same-draft']);
 assert.notEqual(old,revised);
 assert(savedLargeJobPresentation({...original,kind:'ocr-txt',source:old},revised,'ocr-txt').mismatched);
});


test('paused and completed edited draft both show explicit restart, matched plan does not',()=>{
 for(const job of [original,{...original,parts:[...original.parts,{size:1,sha256:hash('d'),type:'application/zip'}]}]){
  assert(hasDraftRestartConflict(job,true,false,true));
  assert(!hasDraftRestartConflict(job,true,false,false));
  assert(!hasDraftRestartConflict(job,false,false,true));
  assert(!hasDraftRestartConflict(job,true,true,true));
 }
 assert(!hasDraftRestartConflict(null,true,false,true));
});
