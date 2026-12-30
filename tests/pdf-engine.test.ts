import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFNumber,degrees,rgb,StandardFonts} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {inspectPdf,assemblePdf,mergePdfs,extractPages,applyOverlays,imageToPdf,addPageNumbers,addWatermark,validatePdfBudget,PDF_MAX_INPUT_BYTES,PDF_MOBILE_WARNING_BYTES,PDF_MAX_PAGES,type Overlay} from '../src/pdf-engine.ts';
const fontBytes=await readFile(new URL('../src/assets/NotoSans-Regular.ttf',import.meta.url));
const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const canvasType=(value:unknown)=>value as HTMLCanvasElement;
const ctxType=(value:unknown)=>value as CanvasRenderingContext2D;
async function sourcePdf(){
 const doc=await PDFDocument.create();doc.setTitle('Original metadata');
 const font=await doc.embedFont(StandardFonts.Helvetica);
 for(const [i,rotation] of [0,90,180,270].entries()){
  const p=doc.addPage([240,330]);p.setCropBox(20,40,180,260);p.setRotation(degrees(rotation));
  p.drawRectangle({x:22,y:42,width:10,height:10,color:rgb(.4,.4,.4)});
  p.drawText('source '+i,{x:45,y:70,font,size:10});
 }
 return doc.save();
}
async function open(bytes:Uint8Array){return getDocument({data:new Uint8Array(bytes),standardFontDataUrl,disableFontFace:false,useSystemFonts:true}).promise;}
async function getText(bytes:Uint8Array){
 const pdf=await open(bytes);
 try{const texts=[];for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i),content=await page.getTextContent();texts.push(content.items.map(item=>'str'in item?item.str:'').join(' '));}return texts;}finally{await pdf.destroy();}
}
test('inspect exact rotated crop boxes; reorder, duplicate, extract, merge, blank and no-op metadata',async()=>{
 const bytes=await sourcePdf(),original=new Uint8Array(bytes),infos=await inspectPdf(bytes);
 assert.deepEqual(infos.map(p=>[p.width,p.height,p.rotation]),[[180,260,0],[260,180,90],[180,260,180],[260,180,270]]);
 for(const p of infos)assert.deepEqual(p.crop,{x:20,y:40,width:180,height:260});
 const noop=await assemblePdf(infos.map(p=>({bytes,pageIndex:p.index})));assert.deepEqual(noop,original);
 const simpleRotation=await assemblePdf(infos.map(p=>({bytes,pageIndex:p.index,rotation:p.index===1?90:0})));
 assert.equal((await PDFDocument.load(simpleRotation)).getTitle(),'Original metadata');
 assert.deepEqual((await inspectPdf(simpleRotation)).map(p=>p.rotation),[0,180,180,270]);
 const mixed=await assemblePdf([{bytes,pageIndex:2,rotation:90},{bytes,pageIndex:0},{bytes,pageIndex:2,rotation:180},{blank:{width:300,height:400},rotation:90}]);
 assert.deepEqual((await inspectPdf(mixed)).map(p=>[p.width,p.height,p.rotation]),[[260,180,270],[180,260,0],[180,260,0],[400,300,90]]);
 const extracted=await extractPages(bytes,[3,0,3]);assert.deepEqual((await inspectPdf(extracted)).map(p=>p.rotation),[270,0,270]);
 const merged=await mergePdfs([bytes,extracted]);assert.equal((await inspectPdf(merged)).length,7);assert.deepEqual(bytes,original);
 await assert.rejects(assemblePdf([]),{code:'page_limit'});await assert.rejects(extractPages(bytes,[4]),{code:'invalid_input'});
 await assert.rejects(inspectPdf(new Uint8Array([1,2,3])),{code:'invalid_pdf'});
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));
 await assert.rejects(inspectPdf(encrypted),{code:'encrypted_pdf'});
});
test('export overlays obey visible rotated/cropped geometry, real rendered pixel colors, Vietnamese text; source unchanged',async()=>{
 const bytes=await sourcePdf(),before=new Uint8Array(bytes);
 const img=createCanvas(12,12),ctx=img.getContext('2d');ctx.fillStyle='#00ff00';ctx.fillRect(0,0,6,12);ctx.fillStyle='#0000ff';ctx.fillRect(6,0,6,12);
 const png=img.toBuffer('image/png');
 const overlays:Overlay[]=[];
 for(let page=0;page<4;page++)overlays.push(
  {kind:'rect',page,x:.1,y:.15,width:.2,height:.12,color:'#ff0000'},
  {kind:'highlight',page,x:.4,y:.15,width:.18,height:.12,color:'#ffff00',opacity:.5},
  {kind:'image',page,x:.6,y:.35,width:.3,height:.2,data:png,mime:'image/png'},
  {kind:'text',page,x:.08,y:.55,text:'Việt Nam – Bình',size:13,color:'#222222'},
  {kind:'signature',page,points:[{x:.1,y:.85},{x:.25,y:.9}],color:'#aa00aa',width:3}
 );
 const output=await applyOverlays(bytes,overlays,{fontBytes});assert.deepEqual(bytes,before);
 assert.deepEqual(await inspectPdf(output),await inspectPdf(bytes));
 const text=await getText(output);for(const value of text)assert.match(value,/Việt Nam.*Bình/);
 const pdf=await open(output);
 try{for(let i=1;i<=4;i++){
  const page=await pdf.getPage(i),viewport=page.getViewport({scale:2});
  const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));const c=canvas.getContext('2d');
  await page.render({canvas:canvasType(canvas),canvasContext:ctxType(c),viewport}).promise;
  const pixel=(x:number,y:number)=>[...c.getImageData(Math.round(x*viewport.width),Math.round(y*viewport.height),1,1).data].slice(0,3);
  const red=pixel(.2,.21);assert(red[0]>230&&red[1]<30&&red[2]<30,'rotation '+page.rotate+' red '+red);
  const hi=pixel(.49,.21);assert(hi[0]>230&&hi[1]>230&&hi[2]>100&&hi[2]<180,'rotation '+page.rotate+' highlight '+hi);
  const green=pixel(.66,.45),blue=pixel(.84,.45);
  assert(green[1]>220&&green[0]<40&&green[2]<40,'rotation '+page.rotate+' green '+green);
  assert(blue[2]>220&&blue[0]<40&&blue[1]<40,'rotation '+page.rotate+' blue '+blue);
 }}finally{await pdf.destroy()}
});
test('duplicate page independent overlays, page numbers, watermark, image fit and cover is not redaction',async()=>{
 const bytes=await sourcePdf(),dupe=await extractPages(bytes,[0,0]);
 const result=await applyOverlays(dupe,[{kind:'text',page:0,x:.2,y:.35,size:15,text:'Only first'},{kind:'cover',page:0,x:.05,y:.7,width:.9,height:.25,color:'#fff'}]);
 const text=await getText(result);assert.match(text[0],/Only first/);assert.doesNotMatch(text[1],/Only first/);
 // Cover is only visual: underlying source text is still extractable.
 assert.match(text[0],/source 0/);assert.match(text[1],/source 0/);
 const numbered=await addPageNumbers(dupe,{prefix:'Trang ',start:5,size:11,fontBytes});
 assert.match((await getText(numbered))[0],/Trang 5/);assert.match((await getText(numbered))[1],/Trang 6/);
 const stamped=await addWatermark(numbered,{text:'Bản thử',fontBytes,size:24,opacity:.4});
 for(const t of await getText(stamped))assert.match(t,/Bản thử/);
 const canvas=createCanvas(80,40);canvas.getContext('2d').fillRect(0,0,80,40);
 const png=canvas.toBuffer('image/png'),jpg=canvas.toBuffer('image/jpeg');
 const imageDoc=await imageToPdf([{bytes:png,mime:'image/png'},{bytes:jpg,mime:'image/jpeg'}],{pageSize:'a4',orientation:'landscape',margin:20});
 const geometry=await inspectPdf(imageDoc);assert.equal(geometry.length,2);assert(geometry.every(g=>g.width>g.height));
 const original=await imageToPdf([{bytes:png,mime:'image/png'}],{pageSize:'original',margin:0});assert.deepEqual((await inspectPdf(original)).map(g=>[g.width,g.height]),[[80,40]]);
 await assert.rejects(imageToPdf([{bytes:Uint8Array.of(1,2,3),mime:'image/png'}]),{code:'invalid_image'});
 await assert.rejects(applyOverlays(bytes,[{kind:'rect',page:0,x:.8,y:.8,width:.5,height:.5}]),{code:'invalid_input'});
});
test('visible crop intersects media, UserUnit scales coordinates, oversized image header rejected before decode',async()=>{
 const doc=await PDFDocument.create(),page=doc.addPage([200,300]);
 page.setCropBox(-20,50,250,280);page.setRotation(degrees(90));page.node.set(PDFName.of('UserUnit'),PDFNumber.of(2));
 const bytes=await doc.save(),[info]=await inspectPdf(bytes);
 assert.deepEqual(info.crop,{x:0,y:50,width:200,height:250});
 assert.deepEqual([info.width,info.height,info.userUnit],[500,400,2]);
 const out=await applyOverlays(bytes,[{kind:'rect',page:0,x:.2,y:.15,width:.3,height:.2,color:'#ff0000'}]);
 const pdf=await open(out);
 try{const p=await pdf.getPage(1),viewport=p.getViewport({scale:1});assert.deepEqual([viewport.width,viewport.height],[500,400]);
  const canvas=createCanvas(viewport.width,viewport.height),ctx=canvas.getContext('2d');
  await p.render({canvas:canvasType(canvas),canvasContext:ctxType(ctx),viewport}).promise;
  assert.deepEqual([...ctx.getImageData(175,100,1,1).data].slice(0,3),[255,0,0]);
 }finally{await pdf.destroy()}
 const huge=Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,255,255,0,0,255,255);
 await assert.rejects(imageToPdf([{bytes:huge,mime:'image/png'}]),{code:'image_limit'});
});

test('500 MiB absolute limit and 250 MiB mobile warning without giant allocation',()=>{
 assert.equal(PDF_MAX_INPUT_BYTES,500*1024*1024);assert.equal(PDF_MOBILE_WARNING_BYTES,250*1024*1024);assert.equal(PDF_MAX_PAGES,1500);
 assert.deepEqual(validatePdfBudget(PDF_MOBILE_WARNING_BYTES,500),{mobileWarning:false});
 assert.deepEqual(validatePdfBudget(PDF_MOBILE_WARNING_BYTES+1,500),{mobileWarning:true});
 assert.deepEqual(validatePdfBudget(PDF_MAX_INPUT_BYTES,1500),{mobileWarning:true});
 assert.throws(()=>validatePdfBudget(PDF_MAX_INPUT_BYTES+1,500),{code:'file_limit'});assert.throws(()=>validatePdfBudget(1,1501),{code:'page_limit'});
});


test('copying pages refuses material catalog data loss while intact rotation preserves source structures',async()=>{
 const doc=await PDFDocument.create();doc.addPage([300,400]);doc.addPage([310,410]);
 await doc.attach(new TextEncoder().encode('SYNTHETIC supplemental file'),'supplement.txt',{mimeType:'text/plain'});
 doc.catalog.set(PDFName.of('OCProperties'),doc.context.obj({OCGs:[],D:{}}));
 doc.catalog.set(PDFName.of('PageLabels'),doc.context.obj({Nums:[0,{P:'Synthetic-',S:PDFName.of('D')}]}));
 const bytes=await doc.save(),original=bytes.slice();
 const inputs=[{bytes,pageIndex:0},{bytes,pageIndex:1}];
 const unchanged=await assemblePdf(inputs);assert.deepEqual(unchanged,bytes);
 const intact=await PDFDocument.load(await assemblePdf([{...inputs[0],rotation:90},inputs[1]]));
 assert.equal(intact.getPage(0).getRotation().angle,90);
 for(const key of ['Names','OCProperties','PageLabels'])assert(intact.catalog.has(PDFName.of(key)),key);
 await assert.rejects(()=>extractPages(bytes,[0]),{code:'catalog_copy_unsupported'});
 await assert.rejects(()=>mergePdfs([bytes,bytes]),{code:'catalog_copy_unsupported'});
 await assert.rejects(()=>assemblePdf([...inputs].reverse()),{code:'catalog_copy_unsupported'});
 assert.deepEqual(bytes,original);
});
