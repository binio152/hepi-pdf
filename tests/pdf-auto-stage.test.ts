import test from 'node:test';
import assert from 'node:assert/strict';
import {automaticStageKind,automaticSecureStage} from '../src/pdf-auto-stage.ts';
import {savedLargeJobPresentation} from '../src/pdf-large-view-state.ts';
import type {JobManifest} from '../src/pdf-local-jobs.ts';
const base={mode:'ocr',format:'txt',pages:350,bytes:12*1024*1024,device:{mobile:true,memory:6}};
test('large eligible operations select staged processing, small and whole-document tasks remain direct',()=>{
 assert.equal(automaticStageKind(base),'ocr-txt');
 assert.equal(automaticStageKind({...base,pages:10} ),null);
 assert.equal(automaticStageKind({...base,mode:'textout'}),'native-txt');
 assert.equal(automaticStageKind({...base,mode:'compress',compression:'high'}),'raster-pdf');
 assert.equal(automaticStageKind({...base,mode:'compress',compression:'scan'}),'raster-pdf');
 assert.equal(automaticStageKind({...base,mode:'images',compression:'scan'}),'raster-pdf');
 assert.equal(automaticStageKind({...base,mode:'split',splitMode:'chunks',pristineNative:true}),'native-split');
 assert.equal(automaticStageKind({...base,mode:'toimage',pages:1}),'pdf-images');
 for(const r of [{mode:'ocr',format:'searchable'},{mode:'textout',format:'docx'},{mode:'compress',compression:'structure'},{mode:'workflow'},{mode:'merge'}])assert.equal(automaticStageKind({...base,...r}),null);
});
test('large security jobs choose automatic review plan by device, never bypass review',()=>{
 assert(automaticSecureStage(base.bytes,350,base.device));
 assert(!automaticSecureStage(1*1024*1024,5,base.device));
 assert(automaticSecureStage(base.bytes,5,base.device)); // dense PDF even with few pages.
 assert(automaticSecureStage(50*1024*1024,10,base.device));
 assert(automaticSecureStage(50*1024*1024,10,{mobile:false,memory:8})); // high bytes/page, even on PC.
 assert(!automaticSecureStage(5*1024*1024,10,{mobile:false,memory:8}));
 assert(automaticSecureStage(8*1024*1024,11,{mobile:true,memory:4}));
});
test('automatic draft job flags previous option or operation without treating it as current',()=>{
 const hash='a'.repeat(64),job:JobManifest={version:1,id:'00000000-0000-4000-8000-000000000001',createdAt:1,kind:'ocr-txt',source:hash,params:hash,units:[[0],[1]],parts:[]};
 const draft={kind:'ocr-txt' as const,count:2,range:'1-2',format:'jpeg' as const,options:{language:'vie',enhance:'contrast'}};
 assert(!savedLargeJobPresentation(job,hash,'ocr-txt',draft,'jpeg',{language:'vie',enhance:'contrast'}).oldResult);
 assert(savedLargeJobPresentation(job,hash,'ocr-txt',draft,'jpeg',{language:'eng',enhance:'contrast'}).oldResult);
 assert(savedLargeJobPresentation({...job,kind:'native-txt'},hash,'ocr-txt',draft).mismatched);
});

test('explicit split-all works for small and edited drafts and respects memory/page caps',()=>{
 for(const mobile of [true,false])for(const pristineNative of [true,false]){
  const r={...base,mode:'split',splitMode:'chunks',device:{mobile,memory:6},pristineNative};
  assert.equal(automaticStageKind({...r,pages:3}),'native-split');
  assert.equal(automaticStageKind(r),'native-split');
  assert.equal(automaticStageKind({...r,splitMode:'range'}),null);
  assert.equal(automaticStageKind({...r,bytes:101*1024*1024}),null);
  assert.equal(automaticStageKind({...r,pages:1501}),null);
 }
 assert.equal(automaticStageKind({...base,mode:'split',splitMode:'chunks',pages:501}),null);
});
