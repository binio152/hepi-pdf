import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFString,StandardFonts,degrees} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {inspectPdf} from '../src/pdf-engine.ts';
import {runPdfWorkflow,WORKFLOW_ORDER,type PdfWorkflowRecipe,type WorkflowStep} from '../src/pdf-workflow.ts';
const fontBytes=await readFile(new URL('../src/assets/NotoSans-Regular.ttf',import.meta.url));
const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
async function source(){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);doc.setTitle('Synthetic workflow source');
 for(let i=0;i<3;i++){const page=doc.addPage([300,400]);page.setCropBox(20,40,260,330);page.setRotation(degrees([0,90,180][i]));page.drawText('Source page '+(i+1),{x:100,y:160,font,size:10})}
 const field=doc.getForm().createTextField('existing-form');field.setText('Retained');field.addToPage(doc.getPage(1),{x:60,y:200,width:140,height:25});
 return doc;
}
test('confirmed workflow performs fixed order, selected rotations/crops, Vietnamese watermark and page numbers, structural rewrite with source untouched',async()=>{
 const doc=await source(),bytes=await doc.save({useObjectStreams:false}),original=new Uint8Array(bytes);
 const recipe:PdfWorkflowRecipe={
  numbers:{start:7,position:'bottom-center',prefix:'Trang ',size:11},
  optimize:true,
  crop:{pages:[0,2],left:.1,top:.2,right:.15,bottom:.25},
  watermark:{text:'Bản mẫu',size:24,opacity:.3,angle:25},
  rotate:{pages:[0,1],angle:90}
 };
 const progress:{done:number,total:number,step:WorkflowStep}[]=[];
 const result=await runPdfWorkflow(bytes,recipe,{fontBytes,onProgress:(done,total,step)=>progress.push({done,total,step})});
 assert.deepEqual(result.steps,WORKFLOW_ORDER);assert.deepEqual(progress,WORKFLOW_ORDER.map((step,i)=>({done:i+1,total:5,step})));
 assert.equal(result.originalBytes,bytes.byteLength);assert.equal(result.outputBytes,result.bytes.byteLength);assert.deepEqual(bytes,original);
 const pages=await inspectPdf(result.bytes),near=(actual:number,expected:number)=>assert(Math.abs(actual-expected)<1e-6,actual+' != '+expected);
 assert.deepEqual(pages.map(p=>p.rotation),[90,180,180]);
 // Crop uses rotated view AFTER rotate; otherwise p0 result differs.
 for(const [i,expected] of [[0,{x:72,y:73,width:143,height:247.5}],[2,{x:59,y:106,width:195,height:181.5}]] as const)
  for(const key of ['x','y','width','height'] as const)near(pages[i].crop[key],expected[key]);
 assert.deepEqual(pages[1].crop,{x:20,y:40,width:260,height:330});
 const reloaded=await PDFDocument.load(result.bytes,{updateMetadata:false});assert.equal(reloaded.getTitle(),'Synthetic workflow source');assert.equal(reloaded.getForm().getTextField('existing-form').getText(),'Retained');
 assert.match(Buffer.from(result.bytes).toString('latin1'),/\/ObjStm/);
 const pdf=await getDocument({data:new Uint8Array(result.bytes),standardFontDataUrl,useSystemFonts:true}).promise;
 try{assert.equal(pdf.numPages,3);for(let i=1;i<=3;i++){const page=await pdf.getPage(i),text=(await page.getTextContent()).items.map(item=>'str'in item?item.str:'').join(' ');assert.match(text,/Bản mẫu/);assert.match(text,new RegExp('Trang '+(i+6)));}}finally{await pdf.destroy()}
});
test('workflow all scope, simple optimize, no-op crop, validation and cancellation fail closed',async()=>{
 const sourceDoc=await source(),bytes=await sourceDoc.save({useObjectStreams:false}),original=new Uint8Array(bytes);
 const opt=await runPdfWorkflow(bytes,{optimize:true});assert.deepEqual(opt.steps,['optimize']);assert.ok(opt.bytes.byteLength<=bytes.byteLength);assert.equal((await inspectPdf(opt.bytes)).length,3);assert.match(Buffer.from(opt.bytes).toString('latin1'),/\/ObjStm/);
 const rotated=await runPdfWorkflow(bytes,{rotate:{angle:270,pages:'all'}});assert.deepEqual((await inspectPdf(rotated.bytes)).map(p=>p.rotation),[270,0,90]);
 const noChange=await runPdfWorkflow(bytes,{crop:{pages:'all',left:0,top:0,right:0,bottom:0}});assert.deepEqual(noChange.bytes,bytes);
 for(const invalid of [{},{rotate:{angle:45,pages:'all'}},{rotate:{angle:90,pages:[0,0]}},{rotate:{angle:90,pages:[3]}},{crop:{left:.6,right:.5,top:0,bottom:0,pages:'all'}},{numbers:{position:'middle'}},{watermark:{text:'  '}},{optimize:'yes'},{redaction:true},{rotate:{angle:90,pages:'all',hidden:true}}])
  await assert.rejects(runPdfWorkflow(bytes,invalid as PdfWorkflowRecipe),{code:'invalid_workflow'});
 const controller=new AbortController(),steps:WorkflowStep[]=[];
 await assert.rejects(runPdfWorkflow(bytes,{rotate:{angle:90,pages:'all'},watermark:{text:'Sample'},optimize:true},{signal:controller.signal,onProgress:(_done,_total,step)=>{steps.push(step);controller.abort()}}),{name:'AbortError'});
 assert.deepEqual(steps,['rotate']);assert.deepEqual(bytes,original);
 const pre=new AbortController();pre.abort();await assert.rejects(runPdfWorkflow(bytes,{optimize:true},{signal:pre.signal}),{name:'AbortError'});
 const xfa=await source();xfa.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'),PDFString.of('Synthetic XFA'));const xb=await xfa.save({updateFieldAppearances:false});
 await assert.rejects(runPdfWorkflow(xb,{optimize:true}),{code:'xfa_unsupported'});
 const signed=await source();const sign=signed.context.register(signed.context.obj({Type:PDFName.of('Sig'),ByteRange:[0,100,200,100],Contents:PDFString.of('Synthetic signature')}));signed.catalog.set(PDFName.of('Perms'),signed.context.obj({DocMDP:sign}));
 await assert.rejects(runPdfWorkflow(await signed.save({updateFieldAppearances:false}),{rotate:{angle:90,pages:'all'}}),{code:'signed_pdf'});
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));await assert.rejects(runPdfWorkflow(encrypted,{optimize:true}),{code:'encrypted_pdf'});
});
