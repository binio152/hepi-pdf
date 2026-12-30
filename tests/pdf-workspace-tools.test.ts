import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceExtraGroups,workspaceExtraAction,workspaceOutputModes,isWorkspaceOutputMode,isImageInput,workspaceEntryPlan,canAddWorkspacePages,canReuseRawDraftPages,withoutPendingCropError,type WorkspaceEntryMode} from '../src/pdf-workspace-tools.ts';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {imageToPdf,assemblePdf,inspectPdf,extractPages,applyOverlays} from '../src/pdf-engine.ts';
import {imageForPdf} from '../src/pdf-photo.ts';
const normal={busy:false,cropPending:false,secureJob:false};
test('every desktop toolbar group maps to the existing output tool or explicit append action',()=>{
 const ids=workspaceExtraGroups.flatMap(group=>group.items.map(item=>item.id));assert.equal(new Set(ids).size,ids.length);
 assert.deepEqual(workspaceExtraAction('merge',normal),{kind:'appendPdf'});assert.deepEqual(workspaceExtraAction('images',normal),{kind:'appendImages'});
 for(const id of workspaceOutputModes){assert(ids.includes(id));assert.deepEqual(workspaceExtraAction(id,normal),{kind:'showTool',mode:id});assert(isWorkspaceOutputMode(id));}
 assert(!isWorkspaceOutputMode('edit'));assert(!isWorkspaceOutputMode('images'));assert.deepEqual(workspaceExtraAction('',normal),{kind:'none'});assert.deepEqual(workspaceExtraAction('unknown',normal),{kind:'none'});
});
test('busy/unapplied crop and secure stages guard transitions; generic append remains PDF-only even in image tool',()=>{
 for(const id of workspaceExtraGroups.flatMap(g=>g.items.map(x=>x.id))){assert.equal(workspaceExtraAction(id,{...normal,busy:true}).kind,'none');assert.equal(workspaceExtraAction(id,{...normal,cropPending:true}).kind,'error');}
 assert.equal(workspaceExtraAction('images',{...normal,secureJob:true}).kind,'error');
 assert.equal(isImageInput('images',false,false),true);assert.equal(isImageInput('images',true,false),false);assert.equal(isImageInput('edit',true,true),true);assert.equal(isImageInput('edit',false,false),false);
});
test('existing image conversion + page assembly and split preserve edited source and page count',async()=>{
 const original=await PDFDocument.create();const font=await original.embedFont(StandardFonts.Helvetica);
 original.addPage([240,330]).drawText('synthetic document',{x:20,y:300,font});original.addPage([240,330]);const originalBytes=await original.save();const baseline=originalBytes.slice();
 const annotated=await applyOverlays(originalBytes,[{kind:'text',page:0,x:.1,y:.3,text:'QA',size:10,color:'#222222'}]);
 const before=annotated.slice();const canvas=createCanvas(12,12);canvas.getContext('2d').fillRect(0,0,12,12);
 const prepared=await imageForPdf(canvas.toBuffer('image/png'),'image/png');const images=await imageToPdf([prepared]);
 const current=await assemblePdf([{bytes:annotated,pageIndex:0},{bytes:annotated,pageIndex:1},{bytes:images,pageIndex:0}]);
 assert.equal((await inspectPdf(current)).length,3);assert.equal((await inspectPdf(images)).length,1);
 const split=await extractPages(current,[1,2]);assert.equal((await inspectPdf(split)).length,2);
 assert.deepEqual(annotated,before);assert.deepEqual(originalBytes,baseline);
});

test('every home tool targets the same full workspace before file selection',()=>{
 const modes:WorkspaceEntryMode[]=['edit','merge','organize','split','images','toimage','textout','compress','numbers','watermark','ocr','phone','crop','search','workflow'];
 for(const mode of modes){
  const plan=workspaceEntryPlan(mode);
  assert.equal(plan.workspace,true);assert.equal(plan.mode,mode);assert.equal(plan.openTools,true);
  assert.equal(plan.multiple,mode==='merge'||mode==='images');
  assert.equal(plan.accept,mode==='images'?'image/png,image/jpeg':'application/pdf,.pdf');
 }
 assert.deepEqual(workspaceEntryPlan('edit',true),{mode:'edit',workspace:true,accept:'application/pdf,.pdf',multiple:true,openTools:false,utility:null});
 assert.equal(workspaceEntryPlan('organize',false,'pages').utility,'pages');
 assert.equal(workspaceEntryPlan('workflow',false,'documents').utility,'documents');
});


test('single and bulk insertion cannot exceed the absolute workspace page limit',()=>{
 assert(canAddWorkspacePages(1499));
 assert(!canAddWorkspacePages(1500));
 assert(canAddWorkspacePages(1498,2));
 assert(!canAddWorkspacePages(1499,2));
 assert(!canAddWorkspacePages(1500,1));
 assert(!canAddWorkspacePages(1,0));
 assert(!canAddWorkspacePages(1,-1));
 assert(!canAddWorkspacePages(1,1.5));
});


test('staged OCR or raster reuses raw source only when logical page order is strict and unique',()=>{
 const source={};
 const pages=(indices:number[])=>indices.map(index=>({source,index,rotation:0,overlays:[]}));
 assert(canReuseRawDraftPages(pages([0,2,4])));
 assert(canReuseRawDraftPages(pages([0])));
 assert(!canReuseRawDraftPages(pages([4,1,4,0])));
 assert(!canReuseRawDraftPages(pages([0,0])));
 assert(!canReuseRawDraftPages(pages([2,0])));
 assert(!canReuseRawDraftPages([]));
 assert(!canReuseRawDraftPages([{...pages([0])[0],rotation:90}]));
 assert(!canReuseRawDraftPages([{...pages([0])[0],crop:{left:.1}}]));
 assert(!canReuseRawDraftPages([{...pages([0])[0],overlays:[{}]}]));
 assert(!canReuseRawDraftPages([...pages([0]),{...pages([1])[0],source:{}}]));
 assert(!canReuseRawDraftPages([{...pages([0])[0],source:undefined}]));
});

test('materializing a duplicate/reordered scan plan retains all logical pages for sequential scan',async()=>{
 const original=await PDFDocument.create();
 for(let i=0;i<6;i++)original.addPage([200+i,300]);
 const bytes=await original.save(),source={bytes},indices=[4,1,4,0];
 const selected=indices.map(index=>({source,index,rotation:0,overlays:[]}));
 assert(!canReuseRawDraftPages(selected));
 const materialized=await assemblePdf(selected.map(p=>({bytes:p.source.bytes,pageIndex:p.index})));
 assert.deepEqual((await inspectPdf(materialized)).map(p=>p.width),[204,201,204,200]);
});


test('resolving a pending crop clears its guard message but preserves unrelated errors',()=>{
 assert.equal(withoutPendingCropError('Lề đang xem trước chưa được áp dụng. Áp dụng hoặc đặt lại lề trước khi đổi công cụ.'),'');
 assert.equal(withoutPendingCropError('Áp dụng hoặc đặt lại khung cắt đang xem trước khi xoay.'),'');
 assert.equal(withoutPendingCropError('Khung cắt chưa áp dụng. Áp dụng cắt lề trước khi xuất PDF an toàn.'),'');
 assert.equal(withoutPendingCropError('Không thể tải PDF.'),'Không thể tải PDF.');
 assert.equal(withoutPendingCropError('Nhập lề cần cắt.'),'Nhập lề cần cắt.');
});
