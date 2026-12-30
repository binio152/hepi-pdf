import type {PDFDocumentProxy} from 'pdfjs-dist';
import {checkAbort,normalizeRotation} from './pdf-render-math.ts';
import {groupTextRuns,textRangeRect,isTextRun,type TextRun} from './pdf-text-geometry.ts';
import {findPdfTextMatches,foldPdfQuery} from './pdf-search-patterns.ts';
export type PdfSearchMatch={pageIndex:number;x:number;y:number;width:number;height:number;label:string};
export type PdfSearchResult={matches:PdfSearchMatch[];scannedPages:number[];searchedPages:number;truncated:boolean;warnings:string[]};
export type PdfSearchOptions={
 pages?:readonly number[];accentInsensitive?:boolean;signal?:AbortSignal;onProgress?:(done:number,total:number)=>void;
 rotationByPage?:Readonly<Record<number,number>>;maxResults?:number;
};
export const MAX_SEARCH_RESULTS=3000;
/** Local, native PDF text-layer search only. Search any same-baseline run,
 * including split styled runs, with exact Unicode mapping and approximate
 * highlighting. No OCR model loaded and no user content persisted. */
export async function searchPdfText(doc:PDFDocumentProxy,query:string,options:PdfSearchOptions={}):Promise<PdfSearchResult>{
 checkAbort(options.signal);
 if(typeof query!=='string'||query.length>256||!foldPdfQuery(query,options.accentInsensitive))throw Error('Nhập từ 1 đến 256 ký tự để tìm kiếm.');
 const pages=options.pages?[...new Set(options.pages)]:Array.from({length:doc.numPages},(_,index)=>index);
 if(!pages.length||pages.some(i=>!Number.isInteger(i)||i<0||i>=doc.numPages))throw Error('Trang tìm kiếm không hợp lệ.');
 const limit=Math.max(1,Math.min(MAX_SEARCH_RESULTS,Number.isFinite(options.maxResults)?Math.floor(options.maxResults!):1000));
 const result:PdfSearchResult={matches:[],scannedPages:[],searchedPages:0,truncated:false,warnings:[]};
 const failed:number[]=[];
 for(const pageIndex of pages){
  checkAbort(options.signal);
  let page:Awaited<ReturnType<PDFDocumentProxy['getPage']>>|undefined;
  try{
   page=await doc.getPage(pageIndex+1);checkAbort(options.signal);
   const viewport=page.getViewport({scale:1,rotation:normalizeRotation(page.rotate+(options.rotationByPage?.[pageIndex]??0))});
   const content=await page.getTextContent({includeMarkedContent:false});checkAbort(options.signal);
   const runs:TextRun[]=content.items.flatMap(item=>isTextRun(item)?[item]:[]);
   const letters=runs.reduce((count,r)=>count+(r.str.match(/[\p{L}\p{N}]/gu)?.length??0),0);
   if(letters<24)result.scannedPages.push(pageIndex);
   for(const line of groupTextRuns(runs)){
    const available=limit-result.matches.length;
    const found=findPdfTextMatches(line.text,query,options.accentInsensitive,available+1);
    for(const match of found.matches){
     if(result.matches.length>=limit){result.truncated=true;break}
     const rect=textRangeRect(line,match.start,match.end,content.styles,viewport,false);
     if(rect)result.matches.push({pageIndex,...rect,label:line.text.slice(match.start,match.end).slice(0,100)});
    }
    if(result.truncated||found.truncated){result.truncated=true;break}
   }
  }catch(error){checkAbort(options.signal);failed.push(pageIndex)}
  finally{page?.cleanup()}
  options.onProgress?.(++result.searchedPages,pages.length);
  if(result.truncated)break;
 }
 checkAbort(options.signal);
 if(result.scannedPages.length)result.warnings.push(result.scannedPages.length+' trang có ít hoặc không có lớp chữ. Tìm kiếm không chạy OCR; chữ trong ảnh có thể không tìm được.');
 if(failed.length)result.warnings.push('Không đọc được lớp chữ trên '+failed.length+' trang.');
 if(result.truncated)result.warnings.push('Đã giới hạn '+limit+' kết quả. Hãy chọn ít trang hơn hoặc dùng từ khóa cụ thể.');
 if(!result.matches.length&&/\s/u.test(query.trim()))result.warnings.push('Cụm từ ngắt qua nhiều dòng có thể không tìm được. Thử từ khóa ngắn hơn.');
 return result;
}
