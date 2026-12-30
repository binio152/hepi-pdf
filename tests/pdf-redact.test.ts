import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFDict,PDFArray,PDFRawStream,StandardFonts,degrees,rgb} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {getDocument,AnnotationMode,type PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createRedactedImagePdf,MAX_REDACTION_PAGES,type RedactionMask} from '../src/pdf-redact.ts';
const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
// Synthetic render-only test; no contact numbers or personal information.
const PHONE='TEST-ALPHA',PRIVATE='TEST-METADATA-FIXTURE';
async function source(){
 const doc=await PDFDocument.create();doc.setTitle(PRIVATE);doc.setAuthor(PHONE);doc.setSubject(PRIVATE);
 const font=await doc.embedFont(StandardFonts.Helvetica);
 const page=doc.addPage([300,400]);page.setCropBox(20,30,260,330);page.setRotation(degrees(90));
 page.drawText(PHONE,{x:80,y:90,size:20,font,rotate:degrees(90)});
 page.drawRectangle({x:190,y:250,width:30,height:30,color:rgb(1,0,0)});
 const second=doc.addPage([300,400]);second.drawText(PHONE,{x:55,y:300,size:20,font});
 second.drawText('PUBLIC VISIBLE TEXT',{x:30,y:100,size:18,font});
 const field=doc.getForm().createTextField('test field');field.setText(PHONE);field.addToPage(second,{x:20,y:30,width:140,height:20});
 await doc.attach(new TextEncoder().encode(PRIVATE+' '+PHONE),'fixture.txt',{mimeType:'text/plain',description:PRIVATE});
 return doc.save();
}
async function open(bytes:Uint8Array){
 return getDocument({data:new Uint8Array(bytes),standardFontDataUrl,useSystemFonts:true}).promise;
}
async function rendered(doc:PDFDocumentProxy,index:number,scale:number){
 const page=await doc.getPage(index+1),viewport=page.getViewport({scale}),base=page.getViewport({scale:1});
 const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
 const ctx=canvas.getContext('2d');
 await page.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport,background:'#ffffff',annotationMode:AnnotationMode.ENABLE}).promise;
 return {canvas,ctx,base,page};
}
async function adapter(bytes:Uint8Array){
 const doc=await open(bytes);let released=0,closed=false;
 return {numPages:doc.numPages,
  get released(){return released},get closed(){return closed},
  async render(index:number,scale:number){
   const {canvas,base,page}=await rendered(doc,index,scale);
   return {canvas,pageWidth:base.width,pageHeight:base.height,async encodeJpeg(){return canvas.toBuffer('image/jpeg',94)},release(){released++;canvas.width=canvas.height=1;page.cleanup()}};
  },
  async close(){closed=true;await doc.destroy()}
 };
}
test('secure masked export has only fresh raster pages, hidden source data absent and reviewed pixels opaque on rotated page',async()=>{
 const bytes=await source(),original=new Uint8Array(bytes),initialDoc=await open(bytes);
 const initialText=await (await initialDoc.getPage(1)).getTextContent();
 assert(initialText.items.some(i=>'str'in i&&i.str.includes(PHONE)));
 assert(await initialDoc.getAttachments());
 await initialDoc.destroy();
 const masks:RedactionMask[]=[
  {page:0,x:40/330,y:30/260,width:170/330,height:60/260,color:'#000000'},
  {page:1,x:40/300,y:72/400,width:180/300,height:50/400,color:'#ffffff'},
  {page:1,x:10/300,y:340/400,width:160/300,height:50/400,color:'#ffffff'}
 ];
 const raster=await adapter(bytes),progress:number[]=[];
 const output=await createRedactedImagePdf(raster,masks,{scale:2,onProgress:(done)=>progress.push(done)});
 assert.deepEqual(bytes,original);assert.deepEqual(progress,[1,2]);assert.equal(raster.released,2);assert(raster.closed);
 const final=await PDFDocument.load(output,{updateMetadata:false});
 assert.equal(final.getPageCount(),2);assert.deepEqual(final.getPage(0).getSize(),{width:330,height:260});
 assert.notEqual(final.getTitle(),PRIVATE);assert.notEqual(final.getAuthor(),PHONE);
 for(const key of ['AcroForm','Names','Metadata','OpenAction','Outlines'])assert.equal(final.catalog.get(PDFName.of(key)),undefined,key);
 for(const page of final.getPages()){
  const annots=page.node.lookupMaybe(PDFName.of('Annots'),PDFArray);assert.equal(annots?.size()??0,0);
  const resources=page.node.Resources()!;
  assert.equal(resources.get(PDFName.of('Font')) instanceof PDFDict && resources.lookup(PDFName.of('Font'),PDFDict).keys().length>0,false);
  const xObjects=resources.lookup(PDFName.of('XObject'),PDFDict);assert.equal(xObjects.keys().length,1);
  const image=xObjects.lookup(xObjects.keys()[0]);assert(image instanceof PDFRawStream);assert.equal(image.dict.get(PDFName.of('Subtype'))?.toString(),'/Image');
 }
 const raw=Buffer.from(output).toString('latin1');assert(!raw.includes(PHONE));assert(!raw.includes(PRIVATE));
 const pdf=await open(output);
 try{
  assert.equal(await pdf.getAttachments(),null);
  for(let i=1;i<=pdf.numPages;i++){const p=await pdf.getPage(i);assert.equal((await p.getTextContent()).items.length,0);assert.equal((await p.getAnnotations()).length,0)}
  const r=await rendered(pdf,0,2);
  const pixel=(x:number,y:number)=>[...r.ctx.getImageData(Math.round(x*r.canvas.width),Math.round(y*r.canvas.height),1,1).data].slice(0,3);
  const black=pixel(100/330,60/260);assert(black.every(v=>v<12),'opaque rotated mask '+black);
  const red=pixel(235/330,185/260);assert(red[0]>220&&red[1]<35&&red[2]<35,'visible content retained '+red);
  const s=await rendered(pdf,1,2),white=[...s.ctx.getImageData(200,194,1,1).data].slice(0,3);
  assert(white.every(v=>v>245),'white opaque mask '+white);
 }finally{await pdf.destroy()}
});
test('invalid mask and oversized input fail closed; abort discards output and releases document',async()=>{
 let renders=0,closed=false;
 const fake={numPages:MAX_REDACTION_PAGES+1,async render(){renders++;throw Error('unexpected render')},async close(){closed=true}};
 await assert.rejects(createRedactedImagePdf(fake,[{page:0,x:0,y:0,width:.1,height:.1}]),/tối đa/);assert(closed);assert.equal(renders,0);
 closed=false;await assert.rejects(createRedactedImagePdf({...fake,numPages:1},[{page:0,x:.9,y:0,width:.2,height:.1}]),/không hợp lệ/);assert(closed);
 closed=false;await assert.rejects(createRedactedImagePdf({...fake,numPages:1},[]),/ít nhất/);assert(closed);
 const bytes=await source(),raster=await adapter(bytes),controller=new AbortController();
 await assert.rejects(createRedactedImagePdf(raster,[{page:0,x:.1,y:.1,width:.4,height:.3}],{signal:controller.signal,onProgress:()=>controller.abort()}),{name:'AbortError'});
 assert.equal(raster.released,1);assert(raster.closed);
});
