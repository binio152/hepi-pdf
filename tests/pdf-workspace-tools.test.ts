import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceExtraGroups,workspaceExtraAction,workspaceOutputModes,isWorkspaceOutputMode,isImageInput,workspaceEntryPlan,type WorkspaceEntryMode} from '../src/pdf-workspace-tools.ts';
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
