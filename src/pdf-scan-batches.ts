/** Local sequential page jobs. Logical batches yield control without creating
 * parallel canvases or extra OCR workers; caller releases page memory. */
export const OCR_PAGE_LIMIT=100;
export const NATIVE_SCAN_LIMIT=500;
export const OCR_BATCH_SIZE=25;
export type ScanBatch={batch:number;batches:number;done:number;total:number;batchSize:number};
export function scanProfile(memory?:number,mobile=false){const constrained=mobile||(typeof memory==='number'&&memory>0&&memory<=4);return {batchSize:constrained?10:OCR_BATCH_SIZE,maxPixels:constrained?4_500_000:7_000_000}}
export function localScanProfile(){const nav=typeof navigator==='undefined'?undefined:navigator as Navigator&{deviceMemory?:number};return scanProfile(nav?.deviceMemory,typeof matchMedia==='function'&&matchMedia('(max-width:740px)').matches)}
export function checkScanAbort(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Đã hủy quét.','AbortError')}
export function orderedScanPages(pages:readonly number[],count:number,limit:number){const result=[...new Set(pages)].sort((a,b)=>a-b);if(!result.length||result.some(i=>!Number.isInteger(i)||i<0||i>=count))throw Error('Trang quét không hợp lệ.');if(result.length>limit)throw Error('Mỗi lượt quét tối đa '+limit+' trang. Hãy chọn khoảng nhỏ hơn.');return result}
export async function scanSequential<T>(pages:readonly T[],fn:(page:T,index:number)=>Promise<void>,options:{signal?:AbortSignal;batchSize?:number;onBatch?:(batch:ScanBatch)=>void;yieldControl?:()=>Promise<void>}={}){
 const size=Math.min(OCR_BATCH_SIZE,Math.max(1,Math.floor(options.batchSize??localScanProfile().batchSize)||1));const total=pages.length,batches=Math.ceil(total/size);let done=0;
 for(let offset=0;offset<total;offset+=size){checkScanAbort(options.signal);options.onBatch?.({batch:Math.floor(offset/size)+1,batches,done,total,batchSize:size});
  for(let i=offset;i<Math.min(total,offset+size);i++){checkScanAbort(options.signal);await fn(pages[i],i);done++}
  checkScanAbort(options.signal);if(done<total)await (options.yieldControl?.()??new Promise<void>(resolve=>setTimeout(resolve,0)))
 }
 return done
}
