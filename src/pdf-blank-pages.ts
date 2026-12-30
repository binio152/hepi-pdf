import type {PdfRenderDocument,ProgressCallback} from './pdf-render.ts';
import {renderPdfPage} from './pdf-render.ts';
import {checkAbort} from './pdf-render-math.ts';
import {inspectBlankPixels} from './pdf-blank-math.ts';

export const MAX_BLANK_SCAN_PAGES=500;
export type BlankScanOptions={pages?:readonly number[];signal?:AbortSignal;onProgress?:ProgressCallback;rotationByPage?:Record<number,number>};
export type BlankCandidate={pageIndex:number;reason:string;score:number};
export type BlankScanResult={candidates:BlankCandidate[];checkedPages:number;unreadablePages:number[];warnings:string[]};
async function hasNativeText(doc:PdfRenderDocument,index:number,signal?:AbortSignal){
 const page=await doc.getPage(index+1);
 checkAbort(signal);
 const reader=page.streamTextContent({includeMarkedContent:false}).getReader();
 let found=false;
 try{
  // Drain the small per-page stream even after finding text. Early cancel
  // can race the PDF.js worker's close message and throw an unhandled
  // ReadableStream exception. Abort is checked before/after each page;
  // after cancellation the current text stream is only drained, not read
  // for content or followed by any render.
  while(true){
   const {done,value}=await reader.read();
   if(done){checkAbort(signal);return found}
   if(!found&&!signal?.aborted&&value?.items.some((item:unknown)=>!!item&&typeof item==='object'&&'str' in item&&typeof item.str==='string'&&!!item.str.trim()))found=true;
  }
 }finally{reader.releaseLock();page.cleanup()}
}
/** Inspect the displayed crop sequentially with one bounded canvas. Native
 * text-bearing pages are never proposed. Faint, textured or coloured pages
 * are deliberately left alone, even when a human might call them blank. */
export async function detectBlankPages(doc:PdfRenderDocument,options:BlankScanOptions={}):Promise<BlankScanResult>{
 checkAbort(options.signal);
 const pages=options.pages===undefined?Array.from({length:doc.numPages},(_,i)=>i):[...new Set(options.pages)];
 if(pages.some(i=>!Number.isInteger(i)||i<0||i>=doc.numPages))throw Error('Trang PDF không hợp lệ.');
 if(pages.length>MAX_BLANK_SCAN_PAGES)throw Error('Kiểm tra tối đa 500 trang mỗi lần. Hãy chọn một phạm vi nhỏ hơn.');
 const candidates:BlankCandidate[]=[],unreadablePages:number[]=[];
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
 if(!ctx)throw Error('Không thể kiểm tra ảnh trang PDF.');
 let checkedPages=0;
 try{
  for(let i=0;i<pages.length;i++){
   const pageIndex=pages[i];checkAbort(options.signal);
   try{
    const text=await hasNativeText(doc,pageIndex,options.signal);
    if(!text){
     await renderPdfPage(doc,pageIndex,canvas,{scale:2,maxWidth:1440,maxHeight:1440,maxPixels:1_200_000,rotation:options.rotationByPage?.[pageIndex],signal:options.signal});
     checkAbort(options.signal);
     // Very narrow/tiny unusual pages cannot be confidently sampled.
     if(canvas.width<64||canvas.height<64)throw Error('Trang quá nhỏ.');
     const stats=inspectBlankPixels(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
     if(stats.likelyBlank)candidates.push({pageIndex,reason:stats.subtlePixels?'Gần như trắng, không thấy chữ hoặc nét rõ':'Trắng, không tìm thấy chữ',score:stats.score});
    }
    checkedPages++;
   }catch(error){checkAbort(options.signal);if(error instanceof DOMException&&error.name==='AbortError')throw error;unreadablePages.push(pageIndex)}
   // Drop canvas backing store immediately between pages; PDF.js page
   // resources cleaned by renderPdfPage. No page image or text retained.
   canvas.width=canvas.height=1;
   options.onProgress?.(i+1,pages.length);
  }
  checkAbort(options.signal);
  const warnings=['Đây chỉ là gợi ý dựa trên ảnh thu nhỏ; dấu rất mờ hoặc nội dung ẩn có thể bị bỏ sót. Hãy xem lại từng trang trước khi xoá.'];
  if(unreadablePages.length)warnings.push(`Không kiểm tra được ${unreadablePages.length} trang; các trang này không được chọn.`);
  return {candidates,checkedPages,unreadablePages,warnings};
 }finally{canvas.width=canvas.height=1}
}
