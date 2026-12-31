import type {PDFDocumentProxy} from 'pdfjs-dist';
import {planImageOcr} from './pdf-ocr-regions.ts';
import type {OcrWordLine} from './pdf-ocr.ts';
import {OCR_PAGE_LIMIT,NATIVE_SCAN_LIMIT,orderedScanPages,scanSequential,type ScanBatch} from './pdf-scan-batches.ts';
import {checkAbort,normalizeRotation} from './pdf-render-math.ts';
import {findSensitiveMatches,type SensitiveField,type SensitiveSelection} from './pdf-sensitive-patterns.ts';
import {groupTextRuns,textRangeRect,union,normalizeRect,isTextRun,type TextRun,type TextStyle,type Rect,type Viewport} from './pdf-text-geometry.ts';

export type PhoneCandidate={pageIndex:number;x:number;y:number;width:number;height:number;label:string;field:SensitiveField;source:'text'|'ocr'};
export type PhoneDetection={
 candidates:PhoneCandidate[];
 /** Native text inspection successfully completed (zero-based). */
 textPages:number[];
 /** Pages actually examined by OCR (zero-based). */
 scannedPages:number[];
 /** Likely scan pages not OCR'd or whose OCR failed. */
 skippedScanPages:number[];
 warnings:string[];
};
export type PhoneDetectOptions={
 pages?:readonly number[];scanImages?:boolean;signal?:AbortSignal;
 onProgress?:(done:number,total:number)=>void;
 onStatus?:(status:string,progress:number)=>void;
 /** Publish a fully inspected page (native, or native + OCR as requested). */
 onPageComplete?:(pageIndex:number,candidates:PhoneCandidate[])=>void;onBatch?:(batch:ScanBatch)=>void;batchSize?:number;
 /** Additional clockwise rotation, as shown in the editor. */
 rotationByPage?:Readonly<Record<number,number>>;
 /** When enabled, OCR every selected page (including mixed text + images). */
 ocrAllSelected?:boolean;
 /** Detect raster image placements even when native text is plentiful. */
 autoImageRegions?:boolean;
 selection?:SensitiveSelection;
};
const MAX_PHONE_OCR=OCR_PAGE_LIMIT;
function nativeCandidates(pageIndex:number,runs:TextRun[],styles:Record<string,TextStyle>,viewport:Viewport,selection:SensitiveSelection):PhoneCandidate[]{
 const result:PhoneCandidate[]=[];
 for(const line of groupTextRuns(runs))for(const match of findSensitiveMatches(line.text,selection)){
  const rect=textRangeRect(line,match.start,match.end,styles,viewport);if(rect)result.push({pageIndex,...rect,label:match.label,field:match.field,source:'text'});
 }
 return result;
}
function ocrCandidates(pageIndex:number,lines:OcrWordLine[],selection:SensitiveSelection):PhoneCandidate[]{
 const result:PhoneCandidate[]=[];
 for(const line of lines){
  // Tesseract may put adjacent columns on one line. Break on a large
  // horizontal gap instead of making a phone across unrelated fields.
  const groups:OcrWordLine[]=[];let words:OcrWordLine=[];
  for(const word of line){
   const last=words[words.length-1];if(last&&(word.x-(last.x+last.width)>Math.max(word.height,last.height)*1.65)){groups.push(words);words=[]}
   words.push(word);
  }
  if(words.length)groups.push(words);
  for(const group of groups){
   let text='';const segments:{start:number;end:number;word:OcrWordLine[number]}[]=[];
   for(const word of group){if(text)text+=' ';const start=text.length;text+=word.text;segments.push({start,end:text.length,word})}
   for(const match of findSensitiveMatches(text,selection)){
    // OCR returns word boxes. Cover each matched word completely; no
    // substring interpolation on uncertain OCR characters.
    const rect=union(segments.filter(s=>s.start<match.end&&s.end>match.start).map(s=>s.word));
    if(rect){const bounded=normalizeRect(rect,{width:1,height:1,convertToViewportPoint:(x,y)=>[x,y]},.003);if(bounded)result.push({pageIndex,...bounded,label:match.label,field:match.field,source:'ocr'})}
   }
  }
 }
 return result;
}
function overlapFraction(a:Rect,b:Rect){const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));return width*height/Math.max(1e-12,Math.min(a.width*a.height,b.width*b.height))}
export async function detectSensitiveFields(doc:PDFDocumentProxy,options:PhoneDetectOptions={}):Promise<PhoneDetection>{
 const selection=options.selection??{fields:['phone']};
 checkAbort(options.signal);
 const pages=orderedScanPages(options.pages??Array.from({length:doc.numPages},(_,index)=>index),doc.numPages,options.scanImages?MAX_PHONE_OCR:NATIVE_SCAN_LIMIT);
 const result:PhoneDetection={candidates:[],textPages:[],scannedPages:[],skippedScanPages:[],warnings:[]};
 const likelyScan:number[]=[],regionsByPage:Record<number,Rect[]>={};let done=0;const ops=options.autoImageRegions?(await import('pdfjs-dist/legacy/build/pdf.mjs')).OPS:undefined;const fullProgress=pages.length*(options.scanImages&&options.ocrAllSelected?2:1);
 await scanSequential(pages,async(pageIndex)=>{
  checkAbort(options.signal);
  let page:Awaited<ReturnType<PDFDocumentProxy['getPage']>>|undefined;
  try{
   page=await doc.getPage(pageIndex+1);checkAbort(options.signal);
   const rotation=normalizeRotation(page.rotate+(options.rotationByPage?.[pageIndex]??0));
   const viewport=page.getViewport({scale:1,rotation});
   const content=await page.getTextContent({includeMarkedContent:false});checkAbort(options.signal);
   const runs:TextRun[]=content.items.flatMap(item=>isTextRun(item)?[item]:[]);
   const letters=runs.reduce((count,r)=>count+(r.str.match(/[\p{L}\p{N}]/gu)?.length??0),0);
   const matches=nativeCandidates(pageIndex,runs,content.styles,viewport,selection);
   result.candidates.push(...matches);result.textPages.push(pageIndex);
   // Sparse text layers may be overlaid on an image even when one native
   // phone is found. Optional OCR can find more; overlap dedup prefers
   // the actual text layer if they describe the same physical area.
   if(options.scanImages&&options.autoImageRegions&&ops){
    let plan:ReturnType<typeof planImageOcr>;
    try{const list=await page.getOperatorList();checkAbort(options.signal);plan=planImageOcr(letters,list.fnArray,list.argsArray,ops,viewport)}catch(error){checkAbort(options.signal);plan={kind:'full',regions:[]}}
    if(plan.kind!=='none'){likelyScan.push(pageIndex);if(plan.kind==='regions')regionsByPage[pageIndex]=plan.regions}
   }else if(letters<24||options.ocrAllSelected)likelyScan.push(pageIndex);
   if(!options.scanImages||!likelyScan.includes(pageIndex))options.onPageComplete?.(pageIndex,matches);
  }catch(error){checkAbort(options.signal);likelyScan.push(pageIndex)}
  finally{page?.cleanup()}
  options.onProgress?.(++done,options.scanImages&&options.ocrAllSelected?fullProgress:pages.length);
 },{signal:options.signal,batchSize:options.batchSize});
 if(options.scanImages&&likelyScan.length){
  const selected=likelyScan;
  try{
   const {ocrPdfWordLines}=await import('./pdf-ocr.ts');
   const ocr=await ocrPdfWordLines(doc,{pages:selected,regionsByPage,rotationByPage:options.rotationByPage,signal:options.signal,language:'eng+vie',onStatus:options.onStatus,batchSize:options.batchSize,onBatch:options.onBatch,
    onPage:(index,lines)=>{for(const candidate of ocrCandidates(index,lines,selection)){const duplicate=result.candidates.find(existing=>existing.pageIndex===index&&existing.source==='text'&&existing.field===candidate.field&&overlapFraction(existing,candidate)>.65);if(!duplicate)result.candidates.push(candidate);else if(duplicate.x>candidate.x||duplicate.y>candidate.y||duplicate.x+duplicate.width<candidate.x+candidate.width||duplicate.y+duplicate.height<candidate.y+candidate.height){const bounds=union([duplicate,candidate]);if(bounds)Object.assign(duplicate,bounds)}}options.onPageComplete?.(index,result.candidates.filter(c=>c.pageIndex===index).sort((a,b)=>a.y-b.y||a.x-b.x))},
    onProgress:(count,total)=>options.onProgress?.(pages.length+count,pages.length+total)});
   result.scannedPages.push(...ocr.processed);result.skippedScanPages.push(...ocr.failed);
  }catch(error){checkAbort(options.signal);result.skippedScanPages.push(...selected);result.warnings.push('OCR trang scan chưa hoàn thành; kết quả nhận dạng lớp chữ vẫn được giữ.')}
 }else result.skippedScanPages.push(...likelyScan);
 if(result.skippedScanPages.length)result.warnings.push(result.skippedScanPages.length+' trang cần xem lại vì OCR chưa chạy hoặc chưa hoàn thành. Dò lại các trang này nếu cần.');
 result.warnings.push('Chỉ dò các mẫu đã chọn. Cần kiểm tra thủ công; chữ trong ảnh, định dạng khác lạ hoặc OCR sai có thể bị bỏ sót.');
 if(selection.fields.includes('tax'))result.warnings.push('Mã số thuế chỉ dò sau nhãn MST / Mã số thuế / Tax ID; dãy số không có nhãn cần kiểm tra tay.');
 if(selection.fields.includes('address'))result.warnings.push('Địa chỉ chỉ dò nội dung cùng dòng sau nhãn Địa chỉ: / Address:. Dùng cụm chữ tùy chọn hoặc che tay cho địa chỉ khác.');
 result.warnings.push('Vùng che từ lớp chữ dùng kích thước nét gần đúng; có thể che thêm ký tự lân cận.');
 result.candidates.sort((a,b)=>a.pageIndex-b.pageIndex||a.y-b.y||a.x-b.x);
 return result;
}

/** Compatibility: v0.6 public phone-only matcher. */
export async function detectPhoneNumbers(doc:PDFDocumentProxy,options:PhoneDetectOptions={}):Promise<PhoneDetection>{return detectSensitiveFields(doc,{...options,selection:{fields:['phone']}})}
