import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,PDFName,PDFString} from 'pdf-lib';
import {assemblePdf,applyOverlays,addPageNumbers,addWatermark,mergePdfs,inspectPdf} from '../src/pdf-engine.ts';
import {optimizePdfStructure} from '../src/pdf-optimize.ts';
for(const kind of ['signed','xfa'] as const)test('document edits reject '+kind+' but allow inspection and unchanged PDF',async()=>{
 const d=await PDFDocument.create();d.addPage();d.addPage();
 if(kind==='signed')d.context.register(d.context.obj({Type:'Sig',ByteRange:[0,10,20,30],Contents:PDFString.of('synthetic')}));
 else {const form=d.getForm();form.createTextField('field').addToPage(d.getPage(0));d.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'),PDFString.of('synthetic'));}
 const bytes=await d.save({updateFieldAppearances:false}),original=bytes.slice();
 assert.equal((await inspectPdf(bytes)).length,2);
 assert.deepEqual(await assemblePdf([{bytes,pageIndex:0},{bytes,pageIndex:1}]),original);
 const pattern=kind==='signed'?/chữ ký/:/XFA/;
 const attempts=[()=>assemblePdf([{bytes,pageIndex:0,rotation:90},{bytes,pageIndex:1}]),()=>assemblePdf([{bytes,pageIndex:1},{bytes,pageIndex:0}]),()=>mergePdfs([bytes]),()=>applyOverlays(bytes,[{kind:'cover',page:0,x:.1,y:.1,width:.2,height:.2}]),()=>addWatermark(bytes,{text:'Sample'}),()=>addPageNumbers(bytes),()=>optimizePdfStructure(bytes)];
 for(const action of attempts)await assert.rejects(action,pattern);
 assert.deepEqual(bytes,original);
});
