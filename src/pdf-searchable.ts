import fontUrl from './assets/NotoSans-Regular.ttf?url';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {PDFOperator,PDFFont,PDFPage} from 'pdf-lib';
import {openPdf,type ProgressCallback} from './pdf-render.ts';
import {checkAbort} from './pdf-render-math.ts';
import {OCR_PAGE_LIMIT,orderedScanPages,scanSequential,type ScanBatch} from './pdf-scan-batches.ts';
import type {OcrLanguage,OcrWordLine} from './pdf-ocr.ts';
import type {ScanEnhanceMode} from './pdf-scan-enhance.ts';

export const MAX_SEARCHABLE_OCR_PAGES=OCR_PAGE_LIMIT;
const MAX_INPUT_BYTES=120*1024*1024;
const MAX_WORDS_PER_PAGE=5000;
export type SearchablePdfOptions={
 language?:OcrLanguage;enhance?:ScanEnhanceMode;pages?:readonly number[];signal?:AbortSignal;
 onProgress?:ProgressCallback;onStatus?:(status:string,progress:number)=>void;onBatch?:(batch:ScanBatch)=>void;batchSize?:number;
 fontBytes?:Uint8Array|ArrayBuffer;
 /** Must be explicitly false. This is not a redaction/sanitization tool. */
 hasPrivacyMasks:boolean;
};
export type SearchablePdfResult={
 bytes:Uint8Array;originalBytes:number;outputBytes:number;
 ocrPages:number[];skippedPages:number[];failedPages:number[];wordCount:number;warnings:string[];
};
type Viewport={width:number;height:number;convertToPdfPoint:(x:number,y:number)=>number[]};
type PdfLib=typeof import('pdf-lib');
let fontPromise:Promise<Uint8Array>|undefined;
async function getLocalFont(signal?:AbortSignal){
 // Same-origin bundled Noto Sans (OFL), loaded only for this explicit task.
 if(!fontPromise)fontPromise=fetch(fontUrl,{credentials:'same-origin'}).then(async response=>{
  if(!response.ok)throw Error('Không thể tải phông OCR cục bộ.');
  return new Uint8Array(await response.arrayBuffer())
 }).catch(error=>{fontPromise=undefined;throw error});
 checkAbort(signal);
 const bytes=await fontPromise;checkAbort(signal);return bytes;
}
function finitePoint(p:number[]){return p.length>=2&&p.slice(0,2).every(Number.isFinite)}
/** Build actual PDF text rendering mode 3 (invisible). OCR words retain
 * position and selectable Unicode while the original PDF page streams stay
 * visible exactly as before. No alpha/white text tricks. */
function addInvisibleWords(lib:PdfLib,page:PDFPage,font:PDFFont,charset:Set<number>,viewport:Viewport,lines:OcrWordLine[]):number{
 const words:{text:string;size:number;matrix:[number,number,number,number,number,number]}[]=[];
 const nominalHeight=font.heightAtSize(1,{descender:true});
 if(!Number.isFinite(nominalHeight)||nominalHeight<=0)throw Error('Phông OCR không hợp lệ.');
 for(const line of lines){
  for(let i=0;i<line.length;i++){
   if(words.length>=MAX_WORDS_PER_PAGE)break;
   const word=line[i],text=word.text.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g,'').trim();
   if(!text||text.length>240||Array.from(text).some(char=>!charset.has(char.codePointAt(0)!)))continue;
   const x=Math.max(0,Math.min(1,word.x)),y=Math.max(0,Math.min(1,word.y)),right=Math.max(x,Math.min(1,word.x+word.width)),bottom=Math.max(y,Math.min(1,word.y+word.height));
   if(![x,y,right,bottom].every(Number.isFinite)||right-x<.00001||bottom-y<.00001)continue;
   const sx=x*viewport.width,ex=right*viewport.width,top=y*viewport.height,dy=bottom*viewport.height;
   const baseline=top+(dy-top)*.82;
   const start=viewport.convertToPdfPoint(sx,baseline),end=viewport.convertToPdfPoint(ex,baseline),upper=viewport.convertToPdfPoint(sx,top),lower=viewport.convertToPdfPoint(sx,dy);
   if(![start,end,upper,lower].every(finitePoint))continue;
   const bx=end[0]-start[0],by=end[1]-start[1],ux=upper[0]-lower[0],uy=upper[1]-lower[1];
   const width=Math.hypot(bx,by),height=Math.hypot(ux,uy);
   if(width<.01||height<.01)continue;
   const size=height/nominalHeight,advance=font.widthOfTextAtSize(text,size);
   if(!Number.isFinite(size)||size<.05||size>500||!Number.isFinite(advance)||advance<=.001)continue;
   const squeeze=width/advance;
   if(!Number.isFinite(squeeze)||squeeze<.05||squeeze>20)continue;
   // Include an explicit inter-word space for PDF text extraction. The
   // matrix is reset for every following word; invisible whitespace does
   // not affect page pixels, and search order follows OCR line order.
   const encodedWord=i<line.length-1&&charset.has(32)?text+' ':text;
   words.push({text:encodedWord,size,matrix:[bx/width*squeeze,by/width*squeeze,ux/height,uy/height,start[0],start[1]]});
  }
  if(words.length>=MAX_WORDS_PER_PAGE)break;
 }
 if(!words.length)return 0;
 const fontKey=page.node.newFontDictionary('HepiOCR',font.ref);
 const operators:PDFOperator[]=[lib.pushGraphicsState(),lib.beginText(),lib.setTextRenderingMode(lib.TextRenderingMode.Invisible)];
 for(const word of words){
  operators.push(lib.setFontAndSize(fontKey,word.size),lib.setTextMatrix(...word.matrix),lib.showText(font.encodeText(word.text)));
 }
 operators.push(lib.endText(),lib.popGraphicsState());
 // Max 15k operators/page. One validated stream, not dozens of separate
 // overlays or alpha states; PDF.js can extract invisible text natively.
 page.pushOperators(...operators);
 return words.length;
}
/** Explicit OCR→searchable PDF export. Original visual content is preserved.
 * Never use for privacy covers: existing underlying content remains in a
 * PDF, including content under visually drawn rectangles. */
export async function makeSearchablePdf(bytes:Uint8Array|ArrayBuffer,options:SearchablePdfOptions):Promise<SearchablePdfResult>{
 checkAbort(options?.signal);
 if(options?.hasPrivacyMasks!==false)throw Error('Không tạo PDF tìm kiếm từ tài liệu có vùng che thông tin. Hãy dùng xuất PDF đã xóa/che an toàn.');
 if(!bytes.byteLength||bytes.byteLength>MAX_INPUT_BYTES)throw Error('OCR PDF tìm kiếm hỗ trợ tệp tối đa 120 MB mỗi lần. Hãy tách tài liệu trước.');
 const input=new Uint8Array(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes));
 const proxy=await openPdf(input,{signal:options.signal});
 try{
  const pages=orderedScanPages(options.pages??Array.from({length:proxy.numPages},(_,index)=>index),proxy.numPages,MAX_SEARCHABLE_OCR_PAGES);
  const candidates:number[]=[],skippedPages:number[]=[],failedPages:number[]=[],viewports=new Map<number,Viewport>();
  // Avoid adding a duplicate/contradictory layer on any page that already
  // has selectable native characters, including previously OCR'd pages.
  await scanSequential(pages,async(index)=>{
   checkAbort(options.signal);options.onStatus?.('Đang kiểm tra lớp chữ',0);
   let p:Awaited<ReturnType<PDFDocumentProxy['getPage']>>|undefined;
   try{
    p=await proxy.getPage(index+1);checkAbort(options.signal);
    const content=await p.getTextContent({includeMarkedContent:false});checkAbort(options.signal);
    if(content.items.some(item=>'str' in item&&typeof item.str==='string'&&/\S/u.test(item.str))){skippedPages.push(index);return}
    const viewport=p.getViewport({scale:1,rotation:p.rotate});viewports.set(index,viewport);candidates.push(index);
   }catch(error){checkAbort(options.signal);failedPages.push(index)}
   finally{p?.cleanup();options.onProgress?.(skippedPages.length+failedPages.length,pages.length)}
  },{signal:options.signal,batchSize:options.batchSize});
  if(!candidates.length)throw Error('Các trang đã có lớp chữ hoặc không đọc được; không cần thêm lớp OCR.');
  const [lib,{default:fontkit},{ocrPdfWordLines}]=await Promise.all([import('pdf-lib'),import('@pdf-lib/fontkit'),import('./pdf-ocr.ts')]);
  checkAbort(options.signal);
  const output=await lib.PDFDocument.load(input,{ignoreEncryption:false,updateMetadata:false});const {assertPdfModifiable}=await import('./pdf-common.ts');assertPdfModifiable(output);output.registerFontkit(fontkit);
  const font=await output.embedFont(options.fontBytes?new Uint8Array(options.fontBytes instanceof Uint8Array?options.fontBytes:new Uint8Array(options.fontBytes)):await getLocalFont(options.signal),{subset:true});
  const charset=new Set(font.getCharacterSet()),ocrPages:number[]=[];let wordCount=0,limitedPages=0;
  const baseDone=skippedPages.length+failedPages.length;
  const result=await ocrPdfWordLines(proxy,{pages:candidates,language:options.language,enhance:options.enhance,signal:options.signal,onProgress:done=>options.onProgress?.(baseDone+done,pages.length),onStatus:options.onStatus,onBatch:options.onBatch,batchSize:options.batchSize,
   onPage:(index,lines)=>{
    checkAbort(options.signal);
    const viewport=viewports.get(index);if(!viewport)return;
    const count=addInvisibleWords(lib,output.getPage(index),font,charset,viewport,lines);
    if(count){ocrPages.push(index);wordCount+=count;if(count>=MAX_WORDS_PER_PAGE)limitedPages++}else failedPages.push(index);
   }});
  checkAbort(options.signal);
  failedPages.push(...result.failed);
  if(!wordCount)throw Error('Không nhận dạng được chữ trên các trang scan đã chọn.');
  const newBytes=await output.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
  checkAbort(options.signal);
  const warnings=['Lớp chữ OCR có thể sai, thiếu dấu hoặc sai thứ tự đọc. Hãy kiểm tra nội dung trước khi sử dụng.','PDF tìm kiếm giữ nội dung gốc và không xóa dữ liệu bên dưới vùng che. Không dùng tính năng này để bảo mật thông tin.'];
  if(skippedPages.length)warnings.push('Đã bỏ qua '+skippedPages.length+' trang có lớp chữ.');
  if(failedPages.length)warnings.push('Không thêm được lớp OCR trên '+new Set(failedPages).size+' trang.');
  if(limitedPages)warnings.push(limitedPages+' trang đã đạt giới hạn '+MAX_WORDS_PER_PAGE+' từ OCR; hãy kiểm tra phần còn lại.');
  return {bytes:newBytes,originalBytes:bytes.byteLength,outputBytes:newBytes.byteLength,ocrPages,skippedPages,failedPages:[...new Set(failedPages)],wordCount,warnings}
 }finally{await proxy.destroy()}
}
