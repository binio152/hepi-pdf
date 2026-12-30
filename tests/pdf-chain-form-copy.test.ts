import assert from 'node:assert/strict';
import test from 'node:test';
import {PDFDocument,StandardFonts,PDFName,PDFString,PDFDict,PDFArray} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {assemblePdf,mergePdfs,extractPages,inspectPdf,addPageNumbers,addWatermark} from '../src/pdf-engine.ts';
import {runPdfWorkflow} from '../src/pdf-workflow.ts';
async function fixture(form:boolean){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<2;i++)doc.addPage([300,400]).drawText('SOURCE PAGE '+(i+1),{x:30,y:310,font,size:16});
 if(form){const field=doc.getForm().createTextField('customer');field.setText('SYNTHETIC VALUE');field.addToPage(doc.getPage(0),{x:30,y:200,width:200,height:30})}
 return doc.save();
}
test('editable PDF form page-copy operations reject rather than silently lose AcroForm fields',async()=>{
 const bytes=await fixture(true),raw=bytes.slice(),plain=await fixture(false);
 for(const indices of [[1,0],[0,0,1],[0]])await assert.rejects(assemblePdf(indices.map(pageIndex=>({bytes,pageIndex}))),{code:'form_copy_unsupported'});
 await assert.rejects(extractPages(bytes,[0]),{code:'form_copy_unsupported'});
 await assert.rejects(mergePdfs([plain,bytes]),{code:'form_copy_unsupported'});
 await assert.rejects(assemblePdf([{bytes:plain,pageIndex:0},{bytes,pageIndex:0}]),{code:'form_copy_unsupported'});
 assert.deepEqual(bytes,raw);
 const unchanged=await assemblePdf([{bytes,pageIndex:0},{bytes,pageIndex:1}]);
 assert.deepEqual(unchanged,bytes);
 const rotated=await assemblePdf([{bytes,pageIndex:0,rotation:90},{bytes,pageIndex:1}]);
 assert.equal((await PDFDocument.load(rotated)).getForm().getTextField('customer').getText(),'SYNTHETIC VALUE');
 assert.equal((await inspectPdf(rotated))[0].rotation,90);
 const edited=await runPdfWorkflow(bytes,{rotate:{angle:90,pages:[1]},crop:{left:.05,right:.05,top:.05,bottom:.05,pages:'all'},watermark:{text:'QA'},numbers:{start:10},optimize:true});
 assert.equal((await PDFDocument.load(edited.bytes)).getForm().getTextField('customer').getText(),'SYNTHETIC VALUE');
 const flat=await PDFDocument.load(bytes);flat.getForm().flatten();const flattened=await flat.save();
 const reordered=await assemblePdf([{bytes:flattened,pageIndex:1},{bytes:flattened,pageIndex:0}]);assert.equal((await inspectPdf(reordered)).length,2)
});
test('plain PDFs reorder, duplicate, merge and roundtrip through native workflow without regression',async()=>{
 const bytes=await fixture(false),raw=bytes.slice(),second=await fixture(false);
 const combined=await assemblePdf([{bytes,pageIndex:1},{bytes,pageIndex:0},{bytes,pageIndex:0,rotation:90},{bytes:second,pageIndex:1}]);
 assert.deepEqual((await inspectPdf(combined)).map(p=>p.rotation),[0,0,90,0]);
 const wm=await addWatermark(combined,{text:'SYNTHETIC'});
 const output=await runPdfWorkflow(wm,{crop:{left:.05,right:.05,top:.05,bottom:.05,pages:[0,2]},numbers:{start:48,margin:10},optimize:true});
 assert.deepEqual((await inspectPdf(output.bytes)).map(p=>[p.width,p.height]),[[270,360],[300,400],[360,270],[300,400]]);
 const rendered=await getDocument({data:output.bytes.slice(),useSystemFonts:true}).promise;
 try{
  const labels=['SOURCE PAGE 2','SOURCE PAGE 1','SOURCE PAGE 1','SOURCE PAGE 2'];
  for(let n=0;n<labels.length;n++){
   const page=await rendered.getPage(n+1);
   const body=(await page.getTextContent()).items.map(item=>'str'in item?item.str:'').join(' ');
   assert.match(body,new RegExp(labels[n]));assert.match(body,/SYNTHETIC/);assert.match(body,new RegExp(String(48+n)));
  }
 }finally{await rendered.destroy()}
 assert.equal((await inspectPdf(await mergePdfs([bytes,output.bytes]))).length,6);
 assert.deepEqual(bytes,raw)
});

test('corrupt middle source does not mutate earlier/later native workflow results; cancel and retry same source',async()=>{
 const a=await fixture(false),b=await fixture(false),broken=new TextEncoder().encode('%PDF-1.7\nNot a document');
 const originalA=a.slice(),originalB=b.slice();
 const recipe={watermark:{text:'RETRY'},numbers:{start:17},optimize:true} as const;
 const results=await Promise.allSettled([a,broken,b].map(input=>runPdfWorkflow(input,recipe)));
 assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected','fulfilled']);
 const rejected=results[1];assert.ok(rejected.status==='rejected');assert.equal(rejected.reason.code,'invalid_pdf');assert.match(rejected.reason.message,/Không thể đọc PDF/);
 for(const index of [0,2]){
  const result=results[index];
  assert.ok(result.status==='fulfilled');assert.equal(result.value.pageCount,2);
 }
 const controller=new AbortController(),progress:string[]=[];
 await assert.rejects(runPdfWorkflow(a,recipe,{signal:controller.signal,onProgress:(_,__,step)=>{progress.push(step);controller.abort()}}),{name:'AbortError'});
 assert.deepEqual(progress,['watermark']);assert.deepEqual(a,originalA);assert.deepEqual(b,originalB);
 const retry=await runPdfWorkflow(a,recipe);
 assert.deepEqual(retry.steps,['watermark','numbers','optimize']);assert.equal(retry.pageCount,2);
 const reopened=await getDocument({data:retry.bytes.slice(),useSystemFonts:true}).promise;
 try{for(let i=1;i<=2;i++){const text=(await (await reopened.getPage(i)).getTextContent()).items.map(t=>'str' in t?t.str:'').join(' ');assert.match(text,/RETRY/);assert.match(text,new RegExp(String(16+i)));}}finally{await reopened.destroy()}
});

test('copy guards bookmarks, named/direct internal destinations and GoTo links, permits URI and visual annotation',async()=>{
 for(const kind of ['outline','named','direct','goto','uri','visual']){
  const doc=await PDFDocument.create(),a=doc.addPage([300,400]),b=doc.addPage([300,400]),c=doc.context,n=(s:string)=>PDFName.of(s);
  const dest=c.obj([b.ref,'Fit']);
  if(kind==='outline'){
   const root=c.obj({Type:'Outlines',Count:1}),r=c.register(root),item=c.register(c.obj({Title:PDFString.of('Page 2'),Parent:r,Dest:dest}));
   root.set(n('First'),item);root.set(n('Last'),item);doc.catalog.set(n('Outlines'),r)
  }else if(kind==='named')doc.catalog.set(n('Names'),c.obj({Dests:{Names:[PDFString.of('second'),dest]}}));
  else{
   const properties=kind==='direct'?{Dest:dest}:kind==='goto'?{A:{S:'GoTo',D:dest}}:kind==='uri'?{A:{S:'URI',URI:PDFString.of('https://example.invalid')}}:{Contents:PDFString.of('Synthetic note')};
   a.node.addAnnot(c.register(c.obj({Type:'Annot',Subtype:kind==='visual'?'Text':'Link',Rect:[10,10,90,30],...properties})))
  }
  const bytes=await doc.save(),original=bytes.slice();
  const order=[{bytes,pageIndex:1},{bytes,pageIndex:0}];
  if(['outline','named','direct','goto'].includes(kind)){
   await assert.rejects(assemblePdf(order),{code:'navigation_copy_unsupported'});
   await assert.rejects(mergePdfs([bytes,bytes]),{code:'navigation_copy_unsupported'});
   const unchanged=await assemblePdf([{bytes,pageIndex:0},{bytes,pageIndex:1}]);assert.deepEqual(unchanged,bytes);
   const rotated=await PDFDocument.load(await assemblePdf([{bytes,pageIndex:0,rotation:90},{bytes,pageIndex:1}]));
   if(kind==='outline')assert.ok(rotated.catalog.get(n('Outlines')));
   else if(kind==='named')assert.ok(rotated.catalog.get(n('Names')));
   else{
    const link=rotated.getPage(0).node.Annots()!.lookup(0,PDFDict);
    const d=kind==='direct'?link.lookup(n('Dest'),PDFArray):link.lookup(n('A'),PDFDict).lookup(n('D'),PDFArray);
    assert.equal(d.get(0).toString(),rotated.getPage(1).ref.toString())
   }
  }else{
   const copied=await PDFDocument.load(await assemblePdf(order)),annot=copied.getPage(1).node.Annots()!.lookup(0,PDFDict);
   if(kind==='uri')assert.equal(annot.lookup(n('A'),PDFDict).get(n('URI'))?.toString(),'(https://example.invalid)');
   else assert.equal(annot.get(n('Contents'))?.toString(),'(Synthetic note)');
  }
  assert.deepEqual(bytes,original)
 }
});
