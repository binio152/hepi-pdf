/** Secure *image-only export* of reviewed visual masks.
 * Repaint opaque masks on the final rendered pixels before encoding, then
 * build a fresh PDF from those pixels alone. Never copy source page objects,
 * text, forms, metadata, annotations, attachments, or hidden content.
 * This is not automatic sensitive-data detection: unmasked visible regions
 * remain readable and users must review every location before sharing.
 */
import {PDFDocument} from 'pdf-lib';
import {checkAbort} from './pdf-render-math.ts';
import {validatePdfBudget,type PdfBytes} from './pdf-engine.ts';
export type RedactionMask={page:number;x:number;y:number;width:number;height:number;color?:'#000000'|'#ffffff'};
export type RedactionOptions={signal?:AbortSignal;onProgress?:(done:number,total:number)=>void;scale?:number;password?:string;maxPixels?:number;maxBytes?:number};
export const MAX_REDACTION_PAGES=250;
export const MAX_REDACTION_BYTES=150*1024*1024;
export const MAX_REDACTION_PIXELS=8_000_000;
const MAX_MASKS=20_000;
const byteBudget=(o:RedactionOptions)=>Number.isFinite(o.maxBytes)?Math.max(1_000_000,Math.min(MAX_REDACTION_BYTES,o.maxBytes!)):MAX_REDACTION_BYTES;
const pixelBudget=(o:RedactionOptions)=>Number.isFinite(o.maxPixels)?Math.max(1_000_000,Math.min(MAX_REDACTION_PIXELS,o.maxPixels!)):MAX_REDACTION_PIXELS;
type MaskContext={save():void;restore():void;globalAlpha:number;globalCompositeOperation:string;fillStyle:unknown;fillRect(x:number,y:number,width:number,height:number):void};
type MaskCanvas={width:number;height:number;getContext(kind:'2d'):MaskContext|null};
type RasterPage={canvas:MaskCanvas;pageWidth:number;pageHeight:number;encodeJpeg():Promise<Uint8Array>;release():void};
type RasterDocument={numPages:number;render(index:number,scale:number,signal?:AbortSignal):Promise<RasterPage>;close():Promise<void>};
/** Validate all masks before doing any raster work. No silent clamping of
 * out-of-page regions; round only tiny floating-point endpoint variance. */
function groupMasks(masks:readonly RedactionMask[],numPages:number,allowEmpty=false){
 if((!masks.length&&!allowEmpty)||masks.length>MAX_MASKS)throw Error('Cần ít nhất một vùng che hợp lệ (tối đa 20.000).');
 const grouped=new Map<number,RedactionMask[]>();
 for(const mask of masks){
  if(!Number.isInteger(mask.page)||mask.page<0||mask.page>=numPages||
     ![mask.x,mask.y,mask.width,mask.height].every(Number.isFinite)||
     mask.x<0||mask.y<0||mask.width<=0||mask.height<=0||mask.x+mask.width>1+1e-6||mask.y+mask.height>1+1e-6||
     (mask.color!==undefined&&mask.color!=='#000000'&&mask.color!=='#ffffff'))throw Error('Có vùng che không hợp lệ hoặc nằm ngoài trang.');
  const page=grouped.get(mask.page)??[];
  page.push({...mask,color:mask.color??'#000000'});grouped.set(mask.page,page);
 }
 return grouped;
}
function applyMasks(canvas:MaskCanvas,masks:readonly RedactionMask[]){
 if(!masks.length)return;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể tạo lớp che trên trang PDF.');
 // Render helper guarantees a white canvas on a new canvas object. Masking
 // uses opaque source-over with outward rounding + 1 pixel for antialias
 // edges. The encoded image cannot contain pixels originally behind masks.
 ctx.save();
 try{
  ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  for(const mask of masks){
   const left=Math.max(0,Math.floor(mask.x*canvas.width)-1),top=Math.max(0,Math.floor(mask.y*canvas.height)-1);
   const right=Math.min(canvas.width,Math.ceil((mask.x+mask.width)*canvas.width)+1),bottom=Math.min(canvas.height,Math.ceil((mask.y+mask.height)*canvas.height)+1);
   ctx.fillStyle=mask.color??'#000000';ctx.fillRect(left,top,right-left,bottom-top);
  }
 }finally{ctx.restore()}
}
/** Internal engine seam for synthetic Node pixel tests. Browser production
 * uses PDF.js through exportRedactedPdf, not an arbitrary external renderer. */
export async function createRedactedImagePdf(raster:RasterDocument,masks:readonly RedactionMask[],options:RedactionOptions={}):Promise<Uint8Array>{
 return createReviewedRasterPdf(raster,masks,options,false);
}
/** Empty masks allowed only for explicitly reviewed stages inside a larger
 * sanitization workflow, never the original redaction entry point. */
async function createReviewedRasterPdf(raster:RasterDocument,masks:readonly RedactionMask[],options:RedactionOptions={},allowEmpty=false):Promise<Uint8Array>{
 try{
  checkAbort(options.signal);
  const count=raster.numPages;
  if(!Number.isInteger(count)||count<1||count>MAX_REDACTION_PAGES)throw Error('Xuất che bảo mật hỗ trợ tối đa '+MAX_REDACTION_PAGES+' trang mỗi lần. Hãy tách PDF trước.');
  const grouped=groupMasks(masks,count,allowEmpty),scale=Number.isFinite(options.scale)?Math.max(.75,Math.min(3,options.scale!)):2.25;
  const result=await PDFDocument.create({updateMetadata:false});let encodedBytes=0;
  for(let i=0;i<count;i++){
   checkAbort(options.signal);
   let rendered:RasterPage|undefined;
   try{
    rendered=await raster.render(i,scale,options.signal);checkAbort(options.signal);
    const {canvas,pageWidth,pageHeight}=rendered;
    if(!Number.isFinite(pageWidth)||!Number.isFinite(pageHeight)||pageWidth<=0||pageHeight<=0||
       !Number.isInteger(canvas.width)||!Number.isInteger(canvas.height)||canvas.width<1||canvas.height<1||canvas.width*canvas.height>pixelBudget(options))throw Error('Kích thước trang ảnh không hợp lệ hoặc vượt giới hạn bộ nhớ.');
    applyMasks(canvas,grouped.get(i)??[]);
    const jpeg=await rendered.encodeJpeg();checkAbort(options.signal);
    encodedBytes+=jpeg.byteLength;
    if(encodedBytes>byteBudget(options))throw Error('Bản che bảo mật vượt ngân sách bộ nhớ. Hãy chia PDF thành nhiều tệp nhỏ.');
    // Only the post-mask canvas JPEG enters the new document. No source PDF
    // loader, copyPages, original bytes, or metadata touches result.
    const image=await result.embedJpg(jpeg);
    const page=result.addPage([pageWidth,pageHeight]);page.drawImage(image,{x:0,y:0,width:pageWidth,height:pageHeight});
    await image.embed(); // release the retained encoder state after each page
    options.onProgress?.(i+1,count);
   }finally{rendered?.release()}
  }
  checkAbort(options.signal);
  const output=await result.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
  checkAbort(options.signal);
  if(output.byteLength>byteBudget(options))throw Error('Bản che bảo mật vượt ngân sách bộ nhớ. Hãy chia PDF thành nhiều tệp nhỏ.');
  return output;
 }finally{await raster.close()}
}
export async function exportRedactedPdf(bytes:PdfBytes,masks:readonly RedactionMask[],options:RedactionOptions={}):Promise<Uint8Array>{
 checkAbort(options.signal);validatePdfBudget(bytes.byteLength);
 if(!masks.length)throw Error('Hãy đánh dấu vùng cần che bảo mật trước khi xuất.');
 return rasterizePdfBytes(bytes,masks,options,false);
}
/** Explicitly reviewed document subset. No original page object is copied. */
export async function exportReviewedStagePdf(bytes:PdfBytes,masks:readonly RedactionMask[],options:RedactionOptions={}):Promise<Uint8Array>{
 checkAbort(options.signal);validatePdfBudget(bytes.byteLength);
 return rasterizePdfBytes(bytes,masks,options,true);
}
function rasterPage(canvas:HTMLCanvasElement,pageWidth:number,pageHeight:number,signal?:AbortSignal):RasterPage{
 return {canvas,pageWidth,pageHeight,async encodeJpeg(){
   checkAbort(signal);
   const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Không thể tạo ảnh đã che.')),'image/jpeg',.94));
   if(blob.type!=='image/jpeg')throw Error('Trình duyệt không hỗ trợ xuất ảnh JPEG.');
   checkAbort(signal);return new Uint8Array(await blob.arrayBuffer());
  },release(){canvas.width=canvas.height=1}};
}
async function rasterizePdfBytes(bytes:PdfBytes,masks:readonly RedactionMask[],options:RedactionOptions,allowEmpty:boolean){
 const {openPdf,renderPageCanvas}=await import('./pdf-render.ts');checkAbort(options.signal);
 const doc=await openPdf(bytes,{signal:options.signal,password:options.password});
 return createReviewedRasterPdf({
  numPages:doc.numPages,
  async render(index,scale,signal){
   const {canvas,info}=await renderPageCanvas(doc,index,{scale,maxPixels:pixelBudget(options),signal});
   return rasterPage(canvas,info.pageWidth,info.pageHeight,signal);
  },
  close:()=>doc.destroy()
 },masks,options,allowEmpty);
}
export type ReviewedStagePage={doc:import('pdfjs-dist').PDFDocumentProxy;index:number;rotation:number}|{blank:{width:number;height:number}};
/** Directly render reviewed source pages, without cloning/assembling the
 * original PDF per stage. Caller MUST preserve signed/XFA checks and use
 * conventional stage assembly for non-cover annotations. The source docs
 * stay open in the editor and are NOT destroyed here. */
export async function renderReviewedStagePages(pages:readonly ReviewedStagePage[],masks:readonly RedactionMask[],options:RedactionOptions={}):Promise<Uint8Array>{
 const [{renderPageCanvas},{calculateRenderSize}]=await Promise.all([import('./pdf-render.ts'),import('./pdf-render-math.ts')]);
 return createReviewedRasterPdf({numPages:pages.length,async render(index,scale,signal){
  const p=pages[index];checkAbort(signal);
  if('blank'in p){
   const info=calculateRenderSize(p.blank.width,p.blank.height,{scale,maxPixels:pixelBudget(options)});
   const canvas=document.createElement('canvas');canvas.width=info.width;canvas.height=info.height;
   const context=canvas.getContext('2d');if(!context)throw Error('Không tạo được trang trắng.');
   context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);
   return rasterPage(canvas,p.blank.width,p.blank.height,signal);
  }
  const {canvas,info}=await renderPageCanvas(p.doc,p.index,{rotation:p.rotation,scale,maxPixels:pixelBudget(options),signal});
  return rasterPage(canvas,info.pageWidth,info.pageHeight,signal)
 },close:async()=>{}},masks,options,true);
}

/** Current-page temporary sanitized pixels only; shares the final export's
 * opaque mask raster routine. Never alters the source document. */
export async function renderSecurePreviewCanvas(page:{doc?:import('pdfjs-dist').PDFDocumentProxy;index:number;rotation:number;width:number;height:number;crop?:import('./pdf-workspace-math').DraftCrop},masks:readonly RedactionMask[],signal?:AbortSignal){
 const grouped=groupMasks(masks,1);checkAbort(signal);
 const [{renderPageCanvas},{calculateRenderSize}]=await Promise.all([import('./pdf-render.ts'),import('./pdf-render-math.ts')]);
 let canvas:HTMLCanvasElement;
 if(page.doc){
  const {canvas:full}=await renderPageCanvas(page.doc,page.index,{rotation:page.rotation,scale:1.5,maxWidth:1300,maxHeight:1600,maxPixels:1_500_000,signal});
  if(page.crop){
   try{
    checkAbort(signal);const c=page.crop,sw=full.width*(1-c.left-c.right),sh=full.height*(1-c.top-c.bottom);
    canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(sw));canvas.height=Math.max(1,Math.round(sh));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể xem trang đã che.');ctx.drawImage(full,full.width*c.left,full.height*c.top,sw,sh,0,0,canvas.width,canvas.height)
   }finally{full.width=full.height=1}
  }else canvas=full;
 }else{
  const size=calculateRenderSize(page.width,page.height,{scale:1.5,maxPixels:1_500_000,maxWidth:1300,maxHeight:1600});canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể xem trang trắng.');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
 }
 try{checkAbort(signal);applyMasks(canvas,grouped.get(0)??[]);return canvas}catch(e){canvas.width=canvas.height=1;throw e}
}
