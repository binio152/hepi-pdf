import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {Worker as OcrWorker} from 'tesseract.js';
import {checkAbort} from './pdf-render-math.ts';
import {OCR_PAGE_LIMIT,localScanProfile,orderedScanPages,scanSequential,type ScanBatch} from './pdf-scan-batches.ts';
import {renderPageCanvas,type ProgressCallback} from './pdf-render.ts';
import {enhanceOcrCanvas,type ScanEnhanceMode} from './pdf-scan-enhance.ts';

export type OcrLanguage='eng'|'vie'|'eng+vie';
export const MAX_OCR_PAGES=OCR_PAGE_LIMIT;
export type OcrOptions={
 language?:OcrLanguage;enhance?:ScanEnhanceMode;signal?:AbortSignal;onProgress?:ProgressCallback;
 /** Status and fraction (0..1) from local OCR engine; model may take a while. */
 prepareLocalAssets?:boolean;onStatus?:(status:string,progress:number)=>void;onBatch?:(batch:ScanBatch)=>void;batchSize?:number;maxPixels?:number;
};
export type PdfOcrOptions=OcrOptions&{pages?:readonly number[];rotationByPage?:Readonly<Record<number,number>>;onPage?:(pageIndex:number,text:string)=>void};
const languageFor=(language:OcrLanguage|undefined)=>language==='eng'||language==='vie'?language:['vie','eng'];
const assetBase=()=>new URL('vendor/ocr/',new URL(import.meta.env.BASE_URL,window.location.href)).href;
let active=false,unsafeBootstrap=false;
function abortError(){return new DOMException('Đã hủy nhận dạng.','AbortError')}
/** Single local OCR worker per operation; PDF page pixels never leave the
 * browser. The library downloads only same-origin model/core assets on the
 * first run and may cache those models (not documents) in IndexedDB. */
async function withWorker<T>(options:OcrOptions,run:(worker:OcrWorker,race:<V>(job:Promise<V>)=>Promise<V>)=>Promise<T>):Promise<T>{
 checkAbort(options.signal);
 if(active)throw Error(unsafeBootstrap?'Không thể xác nhận OCR cũ đã đóng. Hãy tải lại trang trước khi tiếp tục; các đoạn đã lưu vẫn còn.':'OCR đang chạy. Hãy đợi hoặc hủy thao tác hiện tại.');
 active=true;unsafeBootstrap=false;
 let worker:OcrWorker|undefined,initializing:Promise<OcrWorker>|undefined,aborted=false;
 let rejectAbort:(reason:unknown)=>void=()=>{},rejectInit:(reason:unknown)=>void=()=>{};
 let initTimer:ReturnType<typeof setTimeout>|undefined;
 const abortPromise=new Promise<never>((_,reject)=>{rejectAbort=reject});
 const initFailure=new Promise<never>((_,reject)=>{rejectInit=reject});
 void abortPromise.catch(()=>{});void initFailure.catch(()=>{});
 const abort=()=>{aborted=true;rejectAbort(abortError());if(worker)void worker.terminate().catch(()=>{})};
 const race=<V>(job:Promise<V>):Promise<V>=>Promise.race([job,abortPromise]);
 options.signal?.addEventListener("abort",abort,{once:true});
 try{
  options.onStatus?.("Đang chuẩn bị OCR",0);
  // Only the explicitly opted-in large-document path prepares same-origin
  // static models before creating a worker. It can retry safely here.
  if(options.prepareLocalAssets){
   const {prepareLargeOcrAssets}=await race(import("./pdf-large-assets"));
   await race(prepareLargeOcrAssets(options.language??"eng+vie",options.signal,(done,total)=>options.onStatus?.("Đang chuẩn bị thành phần OCR",done/total)))
  }
  const {createWorker,OEM,PSM}=await race(import("tesseract.js"));checkAbort(options.signal);
  const base=assetBase();
  // Tesseract v7 rejects its public worker promise on load errors but
  // language/initialization failures may only reach errorHandler. Reject a
  // separate initialization race and never start another worker whose prior
  // handle is inaccessible. The user can reload and resume verified parts.
  initializing=createWorker(languageFor(options.language),OEM.LSTM_ONLY,{
   workerPath:base+"worker.min.js",corePath:base+"core",langPath:base+"lang",
   cachePath:"hepi-pdf-ocr-lstm-v1",gzip:true,workerBlobURL:false,legacyCore:false,legacyLang:false,
   logger:entry=>{if(!aborted)options.onStatus?.(entry.status,Math.min(1,Math.max(0,entry.progress||0)))},
   errorHandler:reason=>{if(!worker)rejectInit(reason)}
  });
  initTimer=setTimeout(()=>rejectInit(new DOMException("OCR initialization timeout","TimeoutError")),120_000);
  try{worker=await race(Promise.race([initializing,initFailure]));checkAbort(options.signal)}
  catch(error){
   aborted=true;unsafeBootstrap=true;
   checkAbort(options.signal);
   throw Error("Không thể hoàn tất khởi tạo OCR. Hãy tải lại trang rồi tiếp tục công việc đã lưu; không tạo thêm phiên OCR khi phiên trước chưa xác nhận đã đóng.")
  }finally{if(initTimer!==undefined)clearTimeout(initTimer)}
  await race(worker.setParameters({tessedit_pageseg_mode:PSM.AUTO}));
  return await run(worker,race);
 }catch(error){checkAbort(options.signal);throw error instanceof Error?error:Error(String(error))}
 finally{
  if(initTimer!==undefined)clearTimeout(initTimer);
  options.signal?.removeEventListener("abort",abort);
  if(worker){await worker.terminate().catch(()=>{});active=false;unsafeBootstrap=false}
  else if(initializing){
   // If an aborted/timed-out initializer eventually exposes its worker, we
   // terminate it. A rejection without a handle is not evidence it closed;
   // keep the exclusive gate closed until reload, not a leak-amplifying retry.
   unsafeBootstrap=true;
   void initializing.then(async w=>{await w.terminate().catch(()=>{});active=false;unsafeBootstrap=false},()=>{})
  }else{active=false;unsafeBootstrap=false}
 }
}
export async function ocrPdfText(doc:PDFDocumentProxy,options:PdfOcrOptions={}):Promise<string>{
 checkAbort(options.signal);
 const pages=orderedScanPages(options.pages??Array.from({length:doc.numPages},(_,index)=>index),doc.numPages,MAX_OCR_PAGES);const profile=localScanProfile();
 return withWorker(options,async(worker,race)=>{
  const chunks:string[]=[];
  await scanSequential(pages,async(page,index)=>{
   checkAbort(options.signal);options.onStatus?.('Đang dựng trang '+(page+1),0);
   const {canvas}=await renderPageCanvas(doc,page,{scale:3,maxPixels:Math.min(7_000_000,options.maxPixels??profile.maxPixels),rotation:options.rotationByPage?.[page],signal:options.signal});
   try{
    checkAbort(options.signal);enhanceOcrCanvas(canvas,options.enhance);checkAbort(options.signal);const result=await race(worker.recognize(canvas,{}, {text:true}));
    checkAbort(options.signal);const text=(result.data.text??'').trim();chunks.push(text);options.onPage?.(page,text);options.onProgress?.(index+1,pages.length)
   }finally{canvas.width=canvas.height=1}
  },{signal:options.signal,batchSize:options.batchSize,onBatch:options.onBatch});
  return chunks.join('\n\n')
 })
}
/** Optional local image OCR. For Blob input enforce an image raster type
 * and bound decoded canvas size before worker recognition. */
export async function ocrLocalImage(input:Blob|HTMLCanvasElement,options:OcrOptions={}):Promise<string>{
 checkAbort(options.signal);
 let canvas:HTMLCanvasElement= input instanceof HTMLCanvasElement?input:document.createElement('canvas');
 let owned=canvas!==input;
 try{
  if(owned){
   const blob=input as Blob;
   if(!/^image\/(png|jpeg|webp|gif|bmp|tiff)$/i.test(blob.type)||blob.size>40*1024*1024)throw Error('Ảnh OCR phải là tệp ảnh raster dưới 40 MB.');
   const bitmap=await createImageBitmap(blob);
   try{
    checkAbort(options.signal);
    const ratio=Math.min(1,Math.sqrt(7_000_000/(bitmap.width*bitmap.height)),4096/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.floor(bitmap.width*ratio));canvas.height=Math.max(1,Math.floor(bitmap.height*ratio));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Trình duyệt không hỗ trợ dựng ảnh.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
   }finally{bitmap.close()}
  }else if(canvas.width*canvas.height>7_000_000)throw Error('Ảnh OCR quá lớn; hãy giảm độ phân giải.');
  if(!owned&&options.enhance&&options.enhance!=='none'){
   const original=canvas;canvas=document.createElement('canvas');owned=true;
   canvas.width=original.width;canvas.height=original.height;
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể dựng ảnh OCR.');
   ctx.drawImage(original,0,0);
  }
  enhanceOcrCanvas(canvas,options.enhance);checkAbort(options.signal);
  return await withWorker(options,async(worker,race)=>{
   const result=await race(worker.recognize(canvas,{}, {text:true}));checkAbort(options.signal);
   options.onProgress?.(1,1);return (result.data.text??'').trim()
  })
 }finally{if(owned)canvas.width=canvas.height=1}
}

export const MAX_PHONE_OCR_PAGES=OCR_PAGE_LIMIT;
export type OcrWordBox={text:string;x:number;y:number;width:number;height:number};
export type OcrWordLine=OcrWordBox[];
export type OcrWordOptions=OcrOptions&{
 pages:readonly number[];regionsByPage?:Readonly<Record<number,readonly {x:number;y:number;width:number;height:number}[]>>;rotationByPage?:Readonly<Record<number,number>>;
 onPage:(pageIndex:number,lines:OcrWordLine[])=>void;
};
/** One-page-at-a-time OCR geometry for redaction. Word text is delivered only
 * to the local caller, not retained across pages, logged, or persisted. */
export async function ocrPdfWordLines(doc:PDFDocumentProxy,options:OcrWordOptions):Promise<{processed:number[];failed:number[]}>{
 checkAbort(options.signal);if(!options.pages.length)return {processed:[],failed:[]};
 const pages=orderedScanPages(options.pages,doc.numPages,MAX_PHONE_OCR_PAGES),profile=localScanProfile();
 return withWorker(options,async(worker,race)=>{
  const processed:number[]=[],failed:number[]=[];
  await scanSequential(pages,async(index)=>{
   checkAbort(options.signal);
   let canvas:HTMLCanvasElement|undefined;
   try{
    const rendered=await renderPageCanvas(doc,index,{scale:3,maxPixels:profile.maxPixels,rotation:options.rotationByPage?.[index],signal:options.signal});canvas=rendered.canvas;
    checkAbort(options.signal);enhanceOcrCanvas(canvas,options.enhance);checkAbort(options.signal);
    const lines:OcrWordLine[]=[];
    const regions=options.regionsByPage?.[index]??[{x:0,y:0,width:1,height:1}];
    for(const region of regions){
     checkAbort(options.signal);let crop:HTMLCanvasElement|undefined;
     const x=Math.max(0,Math.floor(region.x*canvas.width)),y=Math.max(0,Math.floor(region.y*canvas.height)),w=Math.min(canvas.width-x,Math.ceil(region.width*canvas.width)),h=Math.min(canvas.height-y,Math.ceil(region.height*canvas.height));
     if(w<=0||h<=0)throw Error('Vùng ảnh OCR không hợp lệ.');
     try{
      let target=canvas;if(x||y||w!==canvas.width||h!==canvas.height){crop=document.createElement('canvas');crop.width=w;crop.height=h;const ctx=crop.getContext('2d');if(!ctx)throw Error('Không thể dựng vùng ảnh OCR.');ctx.drawImage(canvas,x,y,w,h,0,0,w,h);target=crop}
      const {data}=await race(worker.recognize(target,{}, {text:true,blocks:true}));checkAbort(options.signal);
      for(const block of data.blocks??[])for(const paragraph of block.paragraphs??[])for(const line of paragraph.lines??[]){
       const words:OcrWordBox[]=[];
       for(const word of line.words??[]){const b=word.bbox;
        if(!word.text||!b||![b.x0,b.x1,b.y0,b.y1].every(Number.isFinite)||b.x1<=b.x0||b.y1<=b.y0)continue;
        words.push({text:word.text,x:Math.max(0,(x+b.x0)/canvas.width),y:Math.max(0,(y+b.y0)/canvas.height),width:Math.min(1,(b.x1-b.x0)/canvas.width),height:Math.min(1,(b.y1-b.y0)/canvas.height)});
       }
       if(words.length)lines.push(words);
      }
     }finally{if(crop)crop.width=crop.height=1}
    }
    options.onPage(index,lines);processed.push(index);
   }catch(error){checkAbort(options.signal);failed.push(index)}
   finally{if(canvas)canvas.width=canvas.height=1}
   options.onProgress?.(processed.length+failed.length,pages.length);
  },{signal:options.signal,batchSize:options.batchSize,onBatch:options.onBatch});
  return {processed,failed}
 })
}
