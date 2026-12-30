import {getDocument,GlobalWorkerOptions,AnnotationMode,PDFDataRangeTransport,type PDFDocumentProxy,type RenderTask} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {calculateRenderSize,checkAbort,normalizeRotation,PdfTextAssembler,type RenderBounds} from './pdf-render-math.ts';

export type {PDFDocumentProxy} from 'pdfjs-dist';
export type PdfRenderDocument=PDFDocumentProxy;
export type ProgressCallback=(done:number,total:number)=>void;
// Use the official matched legacy main + worker: PDF.js 5.7 depends on
// Uint8Array.toHex and other newer APIs absent on older Android Chromium.
// Legacy bundles the upstream compatibility support in both contexts.
GlobalWorkerOptions.workerSrc=workerUrl;
const localAssets=(folder:string)=>new URL('vendor/'+folder+'/',new URL(import.meta.env.BASE_URL,window.location.href)).href;
export type OpenPdfOptions={password?:string;signal?:AbortSignal};
/** PDF.js transfers its Uint8Array to its worker. Copy first so the editor's
 * original document bytes remain available for non-destructive operations. */
export async function openPdf(bytes:Uint8Array|ArrayBuffer,options:OpenPdfOptions={}):Promise<PDFDocumentProxy>{
 checkAbort(options.signal);
 const data=bytes instanceof Uint8Array?new Uint8Array(bytes):new Uint8Array(bytes.slice(0));
 if(!data.length)throw Error('Tệp PDF rỗng.');
 const base=localAssets('pdfjs');
 const documentOptions={data,password:options.password,cMapUrl:base+'cmaps/',cMapPacked:true,
  standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',
  isEvalSupported:false,enableXfa:false,useWorkerFetch:true,canvasMaxAreaInBytes:64*1024*1024,stopAtErrors:false};
 const task=getDocument(documentOptions);
 const abort=()=>void task.destroy().catch(()=>{});
 options.signal?.addEventListener('abort',abort,{once:true});
 try{const doc=await task.promise;if(options.signal?.aborted){await doc.destroy();checkAbort(options.signal)}return doc}
 catch(error){await task.destroy().catch(()=>{});checkAbort(options.signal);throw error}
 finally{options.signal?.removeEventListener('abort',abort)}
}
/** Read only the PDF.js requested file ranges. No full original ArrayBuffer
 * is retained in the editor or transferred from the main thread. PDF.js may
 * still cache/request large ranges internally, so this is not a RAM guarantee. */
export async function openPdfFile(file:Blob,options:OpenPdfOptions={}):Promise<PDFDocumentProxy>{
 checkAbort(options.signal);
 if(!file.size)throw Error('Tệp PDF rỗng.');
 const base=localAssets('pdfjs'),initial=new Uint8Array(await file.slice(0,Math.min(file.size,65536)).arrayBuffer());
 checkAbort(options.signal);
 let failed:(reason:unknown)=>void=()=>{},closed=false;
 const failure=new Promise<never>((_,reject)=>{failed=reject});
 void failure.catch(()=>{});
 class FileRange extends PDFDataRangeTransport{
  requestDataRange(begin:number,end:number){
   if(closed)return;
   if(!Number.isInteger(begin)||!Number.isInteger(end)||begin<0||end<=begin||end>file.size){failed(Error('Phạm vi dữ liệu PDF không hợp lệ.'));return}
   void file.slice(begin,end).arrayBuffer().then(buffer=>{
    if(closed)return;
    if(buffer.byteLength!==end-begin)throw Error('Không thể đọc đủ dữ liệu PDF.');
    this.onDataRange(begin,new Uint8Array(buffer))
   }).catch(failed)
  }
  abort(){closed=true}
 }
 const range=new FileRange(file.size,initial,true);
 const documentOptions={range,length:file.size,rangeChunkSize:65536,disableStream:true,disableAutoFetch:true,password:options.password,
  cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',wasmUrl:base+'wasm/',iccUrl:base+'iccs/',
  isEvalSupported:false,enableXfa:false,useWorkerFetch:true,canvasMaxAreaInBytes:64*1024*1024,stopAtErrors:true};
 const task=getDocument(documentOptions);
 // Subsequent range failures also destroy the live document, causing the
 // active rendering/recognition promise to reject rather than hang.
 void failure.catch(()=>{range.abort();void task.destroy().catch(()=>{})});
 const abort=()=>{range.abort();void task.destroy().catch(()=>{})};
 options.signal?.addEventListener('abort',abort,{once:true});
 try{const doc=await Promise.race([task.promise,failure]);checkAbort(options.signal);return doc}
 catch(error){await task.destroy().catch(()=>{});checkAbort(options.signal);throw error}
 finally{options.signal?.removeEventListener('abort',abort)}
}
// PDF.js permanently disables its real worker after the first script-load
// error and caches a failed fake-worker import for this page lifetime. Large
// local jobs preflight the exact same-origin worker asset before touching this
// state. A successful warm-up keeps subsequent bounded document opens cheap.
let largeWorkerWarmed=false;
async function prepareLargePdfWorker(signal?:AbortSignal){
 checkAbort(signal);if(largeWorkerWarmed)return;
 const url=new URL(workerUrl,window.location.href);if(url.origin!==window.location.origin)throw Error('Trình đọc PDF phải được tải cùng nguồn ứng dụng.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25_000);
 const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
 try{
  const response=await fetch(url.href,{signal:controller.signal,cache:'force-cache',credentials:'same-origin',redirect:'error'});
  if(!response.ok)throw new DOMException('Network error loading local PDF worker ('+response.status+')','NetworkError');
  if(!/javascript|ecmascript/i.test(response.headers.get('content-type')??''))throw Error('Thành phần đọc PDF không đúng định dạng. Hãy tải lại ứng dụng.');
  // Consume the response to warm HTTP/SW cache, without collecting the entire
  // worker in RAM or trusting arbitrary assets. The shipped bundle is ~1.3MiB.
  let bytes=0;const reader=response.body?.getReader();
  if(!reader)throw Error('Trình duyệt không hỗ trợ tải thành phần đọc PDF theo luồng.');
  try{while(true){const {done,value}=await reader.read();checkAbort(signal);if(done)break;bytes+=value.byteLength;if(bytes>8*1024*1024){await reader.cancel();throw Error('Thành phần đọc PDF vượt giới hạn an toàn.')}}}
  finally{reader.releaseLock()}
  if(!bytes)throw new DOMException('Network error loading empty local PDF worker','NetworkError');
  largeWorkerWarmed=true
 }catch(e){checkAbort(signal);if(controller.signal.aborted)throw new DOMException('Hết thời gian tải thành phần đọc PDF.','TimeoutError');throw e}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
}
/** Non-secure large workflow only. Existing editor/redaction opens unchanged. */
export async function openLargePdfFile(file:Blob,options:OpenPdfOptions={}):Promise<PDFDocumentProxy>{
 await prepareLargePdfWorker(options.signal);
 try{return await openPdfFile(file,options)}
 catch(e){
  // A rare failure AFTER preflight (e.g. asset evicted between fetch and
  // Worker startup) leaves the PDF.js module's fake-worker promise poisoned.
  // Don't repeatedly call into it or discard a job. Reload explicitly.
  if(e instanceof Error&&/setting up fake worker failed/i.test(e.message))throw Error('Trình đọc PDF chưa khởi động được. Khi có mạng, tải lại trang rồi chọn đúng PDF gốc để tiếp tục; các đoạn đã lưu vẫn còn.');
  throw e
 }
}
function pageNumber(doc:PDFDocumentProxy,index:number){
 if(!Number.isInteger(index)||index<0||index>=doc.numPages)throw Error('Trang PDF không hợp lệ.');
 return index+1;
}
export type RenderPageOptions=RenderBounds&{rotation?:number;signal?:AbortSignal};
export type RenderResult={width:number;height:number;pageWidth:number;pageHeight:number;scale:number};
type Slot={controller:AbortController;task?:RenderTask;done?:Promise<RenderResult>};
const slots=new WeakMap<HTMLCanvasElement,Slot>();
/** One render per canvas. Superseded tasks are cancelled and drained before
 * canvas dimensions are changed. Separate visible thumbnails may render in
 * parallel but each canvas stays isolated. No annotation JS/links executed. */
export async function renderPdfPage(doc:PDFDocumentProxy,index:number,canvas:HTMLCanvasElement,options:RenderPageOptions={}):Promise<RenderResult>{
 checkAbort(options.signal);const number=pageNumber(doc,index),rotation=normalizeRotation(options.rotation);
 const previous=slots.get(canvas);previous?.controller.abort();previous?.task?.cancel();
 const slot:Slot={controller:new AbortController()};slots.set(canvas,slot);
 const canceled=()=>{checkAbort(options.signal);checkAbort(slot.controller.signal)};
 const abort=()=>{slot.controller.abort();slot.task?.cancel()};
 options.signal?.addEventListener('abort',abort,{once:true});
 const run=async()=>{
  if(previous?.done)await previous.done.catch(()=>{});
  canceled();
  const page=await doc.getPage(number);
  try{
   canceled();const effectiveRotation=normalizeRotation(page.rotate+rotation);
   const base=page.getViewport({scale:1,rotation:effectiveRotation});
   const result=calculateRenderSize(base.width,base.height,options);
   const viewport=page.getViewport({scale:result.scale,rotation:effectiveRotation});
   canvas.width=result.width;canvas.height=result.height;
   canceled();
   const task=page.render({canvas,viewport,background:'#ffffff',annotationMode:AnnotationMode.ENABLE});
   slot.task=task;
   try{await task.promise;canceled();return result}
   catch(error){canceled();throw error}
   finally{slot.task=undefined}
  }finally{page.cleanup()}
 };
 slot.done=run();
 try{return await slot.done}
 finally{options.signal?.removeEventListener('abort',abort);if(slots.get(canvas)===slot)slots.delete(canvas)}
}
export async function renderPageCanvas(doc:PDFDocumentProxy,index:number,options:RenderPageOptions={}){
 const canvas=document.createElement('canvas');
 try{const info=await renderPdfPage(doc,index,canvas,options);return {canvas,info}}
 catch(error){canvas.width=canvas.height=1;throw error}
}
export type TextOptions={signal?:AbortSignal;onProgress?:ProgressCallback;pages?:readonly number[]};
export async function extractPdfText(doc:PDFDocumentProxy,options:TextOptions={}):Promise<string>{
 const chunks:string[]=[];const pages=options.pages??Array.from({length:doc.numPages},(_,i)=>i),total=pages.length;
 for(let n=0;n<total;n++){
  const index=pages[n];pageNumber(doc,index);
  checkAbort(options.signal);
  const page=await doc.getPage(index+1),assembler=new PdfTextAssembler();
  const reader=page.streamTextContent({includeMarkedContent:false}).getReader();
  const abort=()=>void reader.cancel().catch(()=>{});
  options.signal?.addEventListener('abort',abort,{once:true});
  try{
   checkAbort(options.signal);
   while(true){
    const {done,value}=await reader.read();checkAbort(options.signal);if(done)break;
    for(const item of value?.items??[]){
     if(!('str' in item))continue;
     assembler.push(item);
    }
   }
   chunks.push(assembler.finish());options.onProgress?.(n+1,total);
  }finally{options.signal?.removeEventListener('abort',abort);reader.releaseLock();page.cleanup()}
 }
 checkAbort(options.signal);return chunks.join('\n\n');
}
export type ImageExportOptions=RenderPageOptions&{format:'png'|'jpeg'|'jpg';quality?:number};
function quality(value:number|undefined,fallback=.82){return typeof value==='number'&&Number.isFinite(value)?Math.max(.15,Math.min(1,value)):fallback}
function canvasBlob(canvas:HTMLCanvasElement,mime:string,q?:number):Promise<Blob>{
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Không thể tạo ảnh từ trang PDF.')),mime,q));
}
export async function exportPdfPageImage(doc:PDFDocumentProxy,index:number,options:ImageExportOptions):Promise<Blob>{
 const {canvas}=await renderPageCanvas(doc,index,{...options,scale:options.scale??2});
 try{checkAbort(options.signal);const type=options.format==='png'?'image/png':'image/jpeg';
  const blob=await canvasBlob(canvas,type,quality(options.quality));checkAbort(options.signal);
  if(blob.type!==type)throw Error('Trình duyệt không hỗ trợ định dạng ảnh này.');return blob
 }finally{canvas.width=canvas.height=1}
}
export const MAX_RASTER_PAGES=250;
export type RasterOptions={scale?:number;quality?:number;enhance?:import('./pdf-scan-enhance.ts').ScanEnhanceMode;signal?:AbortSignal;onProgress?:ProgressCallback;password?:string;maxPixels?:number;maxBytes?:number};
export type RasterCompression={bytes:Uint8Array;originalBytes:number;outputBytes:number;smaller:boolean;imageOnly:true};
/** Lossy, explicitly raster-only compression. Text selection, forms,
 * annotations, links, layers, signatures and encryption are not preserved.
 * Returns input/output byte counts rather than promising a smaller file. */
export async function compressPdfRaster(bytes:Uint8Array|ArrayBuffer,options:RasterOptions={}):Promise<RasterCompression>{
 checkAbort(options.signal);const inputSize=bytes.byteLength,doc=await openPdf(bytes,{signal:options.signal,password:options.password});
 try{
  if(doc.numPages>MAX_RASTER_PAGES)throw Error('Nén dạng ảnh hỗ trợ tối đa '+MAX_RASTER_PAGES+' trang mỗi lần. Hãy tách PDF trước.');
  const output=await rasterPdfPages(doc,Array.from({length:doc.numPages},(_,i)=>i),options);
  return {bytes:output,originalBytes:inputSize,outputBytes:output.byteLength,smaller:output.byteLength<inputSize,imageOnly:true}
 }finally{await doc.destroy()}
}
/** Render a bounded set of pages directly from an open document. Caller owns
 * the document and may close/reopen it between stages to release caches. */
export async function rasterPdfPages(doc:PDFDocumentProxy,pages:readonly number[],options:RasterOptions={}):Promise<Uint8Array>{
 const total=pages.length;
 if(!total||total>MAX_RASTER_PAGES||new Set(pages).size!==total)throw Error('Danh sách trang nén không hợp lệ.');
 const maxBytes=Math.min(150*1024*1024,options.maxBytes??150*1024*1024),maxPixels=Math.min(8_000_000,options.maxPixels??8_000_000);
 const {PDFDocument}=await import('pdf-lib');checkAbort(options.signal);const enhance=options.enhance&&options.enhance!=='none'?await import('./pdf-scan-enhance.ts'):null;
 const result=await PDFDocument.create();let encodedBytes=0;
 for(let n=0;n<total;n++){
  const index=pages[n];pageNumber(doc,index);checkAbort(options.signal);
  const {canvas,info}=await renderPageCanvas(doc,index,{scale:options.scale??1.35,maxPixels:Math.min(maxPixels,enhance?enhance.MAX_ENHANCE_PIXELS:8_000_000),maxWidth:8192,maxHeight:8192,signal:options.signal});
  try{
   if(enhance)enhance.enhanceOcrCanvas(canvas,options.enhance);checkAbort(options.signal);
   const blob=await canvasBlob(canvas,'image/jpeg',quality(options.quality,.72));checkAbort(options.signal);
   if(blob.type!=='image/jpeg')throw Error('Trình duyệt không hỗ trợ JPEG.');
   encodedBytes+=blob.size;if(encodedBytes>maxBytes)throw Error('Đoạn ảnh vượt giới hạn bộ nhớ. Hãy dùng chất lượng thấp hơn hoặc phạm vi nhỏ hơn.');
   const image=await result.embedJpg(new Uint8Array(await blob.arrayBuffer()));
   const page=result.addPage([info.pageWidth,info.pageHeight]);
   page.drawImage(image,{x:0,y:0,width:info.pageWidth,height:info.pageHeight});await image.embed();
   options.onProgress?.(n+1,total)
  }finally{canvas.width=canvas.height=1}
 }
 checkAbort(options.signal);
 const output=await result.save({useObjectStreams:true,addDefaultPage:false});
 checkAbort(options.signal);if(output.byteLength>maxBytes)throw Error('Bản xuất dạng ảnh vượt giới hạn đoạn.');
 return output
}
