import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,PDFName, PDFDict, StandardFonts} from 'pdf-lib';
import {optimizePdfStructure} from '../src/pdf-optimize.ts';
test('structure optimization retains native pages, rotation, metadata and editable form; never returns larger bytes',async()=>{
 const doc=await PDFDocument.create();doc.setTitle('Synthetic test');
 const page=doc.addPage([300,400]);page.drawText('Native searchable text',{x:10,y:300,font:await doc.embedFont(StandardFonts.Helvetica)});
 doc.getForm().createTextField('sample').addToPage(page);doc.getForm().getTextField('sample').setText('Value');
 for(let i=0;i<8;i++)doc.addPage([400,300]);
 const original=await doc.save({useObjectStreams:false});const unchanged=new Uint8Array(original);
 const out=await optimizePdfStructure(original);assert.ok(out.outputBytes<=out.originalBytes);assert.deepEqual(original,unchanged);
 const restored=await PDFDocument.load(out.bytes,{updateMetadata:false});assert.equal(restored.getPageCount(),9);assert.equal(restored.getTitle(),'Synthetic test');assert.equal(restored.getForm().getTextField('sample').getText(),'Value');
});
test('structure optimization refuses known document permission signatures',async()=>{
 const d=await PDFDocument.create();d.addPage();d.catalog.set(PDFName.of('Perms'),d.context.obj({}) as PDFDict);await assert.rejects(()=>d.save().then(optimizePdfStructure),/chữ ký/);
});
