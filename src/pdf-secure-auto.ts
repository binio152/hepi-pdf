/** Whole-document review authorizes one immutable plan, not a new mask plan
 * for any previously saved stage. Preflight every range before rendering. */
import {checkAbort} from './pdf-render-math.ts';
import {secureOrderIdentity,securePlanIdentity,secureResumeAction,type SecureIdentityPage,type SecurePartMeta} from './pdf-secure-job-identity.ts';
import {chunkCurrent,type StageRange} from './pdf-redact-stages.ts';

type SavedChunk<T>={range:StageRange;pages:readonly T[]}&({blob:Blob}|{size:number;readBlob:()=>Promise<Blob>});
export async function preflightAutomaticSecure<T extends SecureIdentityPage>(pages:readonly T[],ranges:readonly StageRange[],options:{saved?:{order:string;parts:readonly SecurePartMeta[]};chunks?:readonly SavedChunk<T>[];hashes?:Map<Uint8Array,string>;signal?:AbortSignal}={}){
 const {saved,chunks=[],signal,hashes=new Map()}=options;
 if(!pages.some(p=>p.overlays.some(a=>a.kind==='cover')))throw Error('Cần ít nhất một vùng che trong toàn tài liệu.');
 let cursor=0;
 for(const range of ranges){if(range.start!==cursor||range.end<=cursor||range.end>pages.length)throw Error('Kế hoạch thiếu hoặc sai thứ tự trang.');cursor=range.end}
 if(cursor!==pages.length)throw Error('Kế hoạch chưa đủ trang.');
 if(saved&&await secureOrderIdentity(pages,hashes,signal)!==saved.order)throw Error('Tài liệu gốc hoặc thứ tự trang không khớp tiến trình đã lưu.');
 for(const range of ranges){
  checkAbort(signal);
  const selected=pages.slice(range.start,range.end),previous=saved?.parts.find(p=>p.range.start===range.start&&p.range.end===range.end);
  const memory=chunks.find(p=>p.range.start===range.start);
  if(memory&&!chunkCurrent(memory,pages)&&!previous)throw Error('Đoạn '+(range.start+1)+'–'+range.end+' đã đổi. Khôi phục đúng kế hoạch hoặc dọn tiến trình rồi xuất lại.');
  if(previous){
   const plan=await securePlanIdentity(selected,range,hashes,signal),action=secureResumeAction(previous,plan,selected.some(p=>p.overlays.some(a=>a.kind==='cover')));
   if(action!=='reuse')throw Error('Đoạn '+(range.start+1)+'–'+range.end+' không khớp vùng che hoặc bản đã lưu. Khôi phục đúng kế hoạch hoặc dọn tiến trình rồi xuất lại; dữ liệu cũ vẫn giữ.');
  }
 }
 checkAbort(signal);
}
/** All work is serial, only advance after a committed/verified stage. */
export async function runAutomaticSecure<T>(initial:T,ranges:readonly StageRange[],process:(job:T,range:StageRange)=>Promise<T>,signal?:AbortSignal){
 let job=initial;
 for(const range of ranges){checkAbort(signal);job=await process(job,range);checkAbort(signal)}
 return job;
}

/** A paused run may skip repeated confirmation only if the exact page and
 * scan-context references/values have not changed during that session. */
export function sameReviewContext(previous:readonly unknown[]|null,current:readonly unknown[]){return !!previous&&previous.length===current.length&&previous.every((value,i)=>value===current[i])}
