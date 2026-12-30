import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {ScanEnhanceMode} from './pdf-scan-enhance';
import type {LargeKind,DeviceBudget} from './pdf-large-plan';
import {checkAbort} from './pdf-render-math';
export class LargePartBudgetError extends Error{constructor(message:string){super(message);this.name='LargePartBudgetError'}}
export const isLargePartBudgetError=(e:unknown)=>e instanceof LargePartBudgetError;
export type LargeSettings={
 kind:LargeKind;
 language:'eng'|'vie'|'eng+vie';
 enhance:ScanEnhanceMode;
 quality:'low'|'medium'|'high'|'scan';
 format:'jpeg'|'png';
 maxPixels:number;
 maxPartBytes:number;
};
export function parameters(s:LargeSettings){
 const budget={version:1,maxPixels:s.maxPixels,maxPartBytes:s.maxPartBytes};
 return s.kind==='ocr-txt'?{...budget,kind:s.kind,language:s.language,enhance:s.enhance}:
 s.kind==='raster-pdf'?{...budget,kind:s.kind,quality:s.quality,enhance:s.enhance}:
 s.kind==='pdf-images'?{...budget,kind:s.kind,format:s.format}:{...budget,kind:s.kind};
}
export async function inspectLargePdf(doc:PDFDocumentProxy){
 const {info}=await doc.getMetadata(),flags=info as Record<string,unknown>;
 // Do not let the dedicated workflow bypass the editor's signature,
 // encryption or dynamic XFA restrictions. Unknown/malformed data is refused.
 if(flags.EncryptFilterName)throw Error('PDF được mã hóa. Hãy mở khóa hợp pháp trước khi xử lý.');
 if(flags.IsSignaturesPresent||flags.IsXFAPresent||doc.isPureXfa)throw Error('Không xử lý PDF ký số hoặc biểu mẫu XFA.');
 const permissions=await doc.getPermissions();
 if(permissions!==null)throw Error('PDF có giới hạn quyền sử dụng. Không xử lý theo đoạn.');
}
export async function processLargePart(doc:PDFDocumentProxy,indices:number[],s:LargeSettings,signal?:AbortSignal,progress?:(done:number,total:number)=>void,onStatus?:(status:string)=>void,logicalImageIndices:readonly number[]=indices):Promise<Blob>{
 checkAbort(signal);
 if(s.kind==='native-split')throw Error('Cần phiên tách PDF gốc chuyên dụng.');
 if(!indices.length||indices.some(i=>i<0||i>=doc.numPages))throw Error('Trang không còn hợp lệ với tệp gốc.');
 const render=await import('./pdf-render');
 let out:Blob;
 if(s.kind==='ocr-txt'){
  const {ocrPdfText}=await import('./pdf-ocr');
  // OCR worker and canvases are released after each persisted stage.
  let lastStatus='',lastAt=0;
  const text=await ocrPdfText(doc,{pages:indices,language:s.language,enhance:s.enhance,maxPixels:s.maxPixels,signal,onProgress:progress,prepareLocalAssets:true,onStatus:(status,fraction)=>{
   const label=status.startsWith('Đang')?status:(/recogniz/i.test(status)?'Đang nhận dạng OCR':'Đang chuẩn bị mô hình OCR');
   if(label!==lastStatus||performance.now()-lastAt>1000){lastAt=performance.now();lastStatus=label;onStatus?.(label+(fraction>0&&fraction<1?' · '+Math.round(fraction*100)+'%':''))}
  }});
  out=new Blob([text],{type:'text/plain;charset=utf-8'});
 }else if(s.kind==='native-txt'){
  out=new Blob([await render.extractPdfText(doc,{pages:indices,signal,onProgress:progress})],{type:'text/plain;charset=utf-8'});
 }else if(s.kind==='raster-pdf'){
  const q=s.quality==='scan'?{scale:2.25,quality:.95}:s.quality==='high'?{scale:1,quality:.55}:s.quality==='low'?{scale:1.6,quality:.82}:{scale:1.25,quality:.72};
  try{const bytes=await render.rasterPdfPages(doc,indices,{...q,enhance:s.enhance,maxPixels:s.maxPixels,maxBytes:s.maxPartBytes,signal,onProgress:progress});
   out=new Blob([new Uint8Array(bytes)],{type:'application/pdf'})
  }catch(e){if(e instanceof Error&&(/^Đoạn ảnh vượt giới hạn bộ nhớ\.|^Bản xuất dạng ảnh vượt giới hạn đoạn\./).test(e.message))throw new LargePartBudgetError(e.message);throw e}
 }else{
  // One ZIP per small stage. Never collect all document images in RAM.
  if(logicalImageIndices.length!==indices.length||new Set(logicalImageIndices).size!==indices.length||logicalImageIndices.some(i=>!Number.isSafeInteger(i)||i<0||i>=1500))throw Error('Số trang kết quả không hợp lệ.');
  const entries:Record<string,Uint8Array>={};let bytes=0;
  for(const [i,index] of indices.entries()){
   checkAbort(signal);
   const blob=await render.exportPdfPageImage(doc,index,{format:s.format,maxPixels:s.maxPixels,maxWidth:4096,maxHeight:4096,signal});
   bytes+=blob.size;if(bytes>s.maxPartBytes*.95)throw new LargePartBudgetError('Đoạn ảnh quá lớn. Tự chia nhỏ nếu còn nhiều trang; với một trang lớn hãy chọn JPG.');
   entries['trang-'+String(logicalImageIndices[i]+1).padStart(4,'0')+'.'+(s.format==='png'?'png':'jpg')]=new Uint8Array(await blob.arrayBuffer());
   progress?.(i+1,indices.length)
  }
  const {zipSync}=await import('fflate');
  out=new Blob([new Uint8Array(zipSync(entries,{level:0}))],{type:'application/zip'});
 }
 checkAbort(signal);
 if(out.size>s.maxPartBytes)throw new LargePartBudgetError('Đoạn vượt ngân sách bộ nhớ. Tự chia nhỏ nếu còn nhiều trang.');
 return out
}

/** Bounded PDF.js worker reuse for large jobs. Page render/text helpers already
 * release page resources; cleanup after every stage and destroy/reopen the
 * document at a strict page window. On any error discard the worker before
 * retrying a stage, rather than keeping uncertain partial state. */
export function createLargeDocumentSession(file:Blob,settings:LargeSettings,device:DeviceBudget){
 const constrained=device.mobile||((device.memory??8)<=4);
 if(settings.kind==='native-split'){
  let session:typeof import('./pdf-native-split-client')|undefined;
  let native:ReturnType<(typeof import('./pdf-native-split-client'))['createNativeSplitSession']>|undefined,closed=false;
  async function getNative(signal?:AbortSignal){
   if(closed)throw Error('Phiên xử lý đã đóng.');checkAbort(signal);
   session??=await import('./pdf-native-split-client');checkAbort(signal);if(closed)throw Error('Phiên xử lý đã đóng.');
   return native??=session.createNativeSplitSession(file,constrained,settings.maxPartBytes);
  }
  return {
   async preflight(signal?:AbortSignal){await (await getNative(signal)).validate(signal);checkAbort(signal)},
   async process(indices:number[],signal?:AbortSignal,progress?:(done:number,total:number)=>void,onStatus?:(status:string)=>void){
    const active=await getNative(signal);onStatus?.('Đang tách trang PDF gốc…');
    try{const blob=await active.part(indices,signal);checkAbort(signal);progress?.(indices.length,indices.length);return blob}
    catch(e){if(e instanceof Error&&e.name==='NativeSplitPartBudgetError')throw new LargePartBudgetError(e.message);throw e}
   },
   async close(){closed=true;native?.close();native=undefined}
  }
 }

 // PDF.js can cache source ranges internally; keep large scans on short
 // windows and never hold multiple document workers simultaneously.
 const pageWindow=(file.size>180*1024*1024||settings.kind==="ocr-txt")?(constrained?10:25):(constrained?20:80);
 let doc:PDFDocumentProxy|undefined,pagesRead=0,closed=false;
 const release=async()=>{const old=doc;doc=undefined;pagesRead=0;if(old)await old.destroy().catch(()=>{})};
 return {
  async process(indices:number[],signal?:AbortSignal,progress?:(done:number,total:number)=>void,onStatus?:(status:string)=>void){
   if(closed)throw Error("Phiên xử lý đã đóng.");checkAbort(signal);
   try{
    if(doc&&pagesRead+indices.length>pageWindow)await release();
    if(!doc){onStatus?.("Đang chuẩn bị trình đọc PDF…");const render=await import("./pdf-render");doc=await render.openLargePdfFile(file,{signal});await inspectLargePdf(doc)}
    const output=await processLargePart(doc,indices,settings,signal,progress,onStatus);pagesRead+=indices.length;
    // Some documents retain reusable font resources until cleanup. If
    // cleanup is unsupported/interrupted, recycle the whole worker.
    try{await doc.cleanup()}catch{await release()}
    if(pagesRead>=pageWindow)await release();
    return output
   }catch(e){await release();throw e}
  },
  async close(){closed=true;await release()}
 }
}
