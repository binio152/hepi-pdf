import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Upload,Layers,Download,Trash2,AlertCircle} from 'lucide-react';
import {Brand} from './icons';
import {largeProfile,localLargeDevice,largePages,makeLargeUnits,sameLargePages,partFilename,LARGE_SOURCE_MAX,type LargeKind} from './pdf-large-plan';
import {openLocalJobStore,createLocalJob,replaceLocalJob,runLocalJob,fingerprintSource,fingerprintValue,type JobManifest,type LocalJobStore} from './pdf-local-jobs';
import {parameters,inspectLargePdf,createLargeDocumentSession,isLargePartBudgetError,type LargeSettings} from './pdf-large-process';
import {openLargePdfFile} from './pdf-render';
import {retryLargeOperation,type LargeRetryNotice} from './pdf-large-retry';
import {exportLargeResult,canMergeLargeRaster,cleanupLargeExportTemps,readLargePartForDownload} from './pdf-large-export';
import {prepareLargeStaticCache} from './pdf-large-assets';
import {withLargeSession} from './pdf-large-session';
import {assertExpectedLargeJob,savedLargeJobPresentation,hasDraftRestartConflict,shouldAutoDownload} from './pdf-large-view-state';
import './batch-workflow.css';
import './large-pdf.css';
import ExportProgress from './ExportProgress';

const kinds:Record<LargeKind,string>={'ocr-txt':'OCR → TXT','native-txt':'Trích chữ sẵn → TXT','raster-pdf':'Nén PDF dạng ảnh','pdf-images':'PDF → ảnh (ZIP)','native-split':'Tách PDF gốc theo đoạn'};
const defaultSettings:LargeSettings={kind:'ocr-txt',language:'eng+vie',enhance:'none',quality:'medium',format:'jpeg',maxPixels:4_500_000,maxPartBytes:24*1024*1024};
const enhances=['none','contrast','grayscale','binary'] as const;
const size=(bytes:number)=>(bytes/1024**2).toFixed(1)+' MiB';
const message=(e:unknown)=>e instanceof Error?e.message:'Không thể xử lý tài liệu.';
const totalPages=(m:JobManifest)=>m.units.reduce((n,p)=>n+p.length,0);
const donePages=(m:JobManifest)=>m.units.slice(0,m.parts.length).reduce((n,p)=>n+p.length,0);
function knownKind(kind:string):kind is LargeKind{return Object.prototype.hasOwnProperty.call(kinds,kind)}
function rangeString(units:number[][]){
 const pages=units.flat();const out:string[]=[];for(let i=0;i<pages.length;i++){
  const first=pages[i]+1;while(i+1<pages.length&&pages[i+1]===pages[i]+1)i++;const last=pages[i]+1;
  out.push(first===last?String(first):first+'-'+last)
 }
 return out.join(', ')
}
async function restoreSettings(m:JobManifest):Promise<LargeSettings>{
 if(!knownKind(m.kind))throw Error('Công việc đã lưu không được phiên bản này hỗ trợ.');
 for(const [maxPixels,maxPartBytes] of [[4_500_000,24*1024*1024],[7_000_000,48*1024*1024]]){
  const base={...defaultSettings,kind:m.kind,maxPixels,maxPartBytes};
  const candidates:LargeSettings[]=m.kind==='ocr-txt'?(['eng','vie','eng+vie'] as const).flatMap(language=>enhances.map(enhance=>({...base,language,enhance}))):
  m.kind==='raster-pdf'?(['low','medium','high','scan'] as const).flatMap(quality=>enhances.map(enhance=>({...base,quality,enhance}))):
  m.kind==='pdf-images'?(['jpeg','png'] as const).map(format=>({...base,format})):[base];
  for(const candidate of candidates)if(await fingerprintValue(parameters(candidate))===m.params)return candidate
 }
 throw Error('Cấu hình công việc đã lưu không tương thích. Hãy xóa hoặc tải từng đoạn đã có.')
}
// A browser anchor gives no reliable download-completion receipt. Retain
// file-backed outputs in this document (including SPA navigation) until the
// user explicitly confirms discard AFTER checking the download. A hard reload
// releases its Web Locks; job-scoped cleanup can then remove abandoned files.
type HeldDownload={url:string;name:string;manifest:string;mode:string;dispose:()=>Promise<void>};
const ownDownloadTemps=new Map<string,HeldDownload[]>();
function clickDownload(url:string,name:string){const a=document.createElement('a');a.href=url;a.download=name;a.click()}
function triggerDownload(blob:Blob,name:string,dispose?:()=>Promise<void>,temporaryJob?:JobManifest,mode='auto'){
 const url=URL.createObjectURL(blob);
 try{clickDownload(url,name)}
 catch(e){URL.revokeObjectURL(url);void dispose?.();throw e}
 if(temporaryJob&&dispose){
  const list=ownDownloadTemps.get(temporaryJob.id)??[];list.push({url,name,manifest:JSON.stringify(temporaryJob),mode,dispose});ownDownloadTemps.set(temporaryJob.id,list);
 }else setTimeout(()=>{URL.revokeObjectURL(url);void dispose?.()},30_000)
}
async function releaseVerifiedDownloads(jobId:string){
 const list=ownDownloadTemps.get(jobId)??[];ownDownloadTemps.delete(jobId);
 for(const entry of list){URL.revokeObjectURL(entry.url);try{await entry.dispose()}catch{/* retry scoped cleanup after releasing each lease */}}
}
type LargeActivity={phase:'process'|'retry'|'export';current:number;total:number;doneInPart:number;partPages:number;etaMs?:number;retry?:LargeRetryNotice};
function etaLabel(ms:number|undefined){if(ms===undefined)return '';const seconds=Math.max(1,Math.ceil(ms/1000));return seconds>=60?Math.ceil(seconds/60)+' phút':seconds+' giây'}
/** A captured, unmasked editor draft stays in RAM in its parent. The job only
 * stores derived output and opaque identity; raw source cannot substitute it. */
export type LargeDraftInput={name:string;size:number;count:number;range:string;format:LargeSettings['format'];kind?:LargeKind;options?:Partial<Pick<LargeSettings,'language'|'enhance'|'quality'>>;fingerprint:(signal:AbortSignal)=>Promise<string>;preflight?:(settings:LargeSettings,signal:AbortSignal)=>Promise<void>;createSession?:(settings:LargeSettings,signal:AbortSignal)=>Promise<ReturnType<typeof createLargeDocumentSession>>;process:(indices:number[],settings:LargeSettings,signal?:AbortSignal,progress?:(done:number,total:number)=>void)=>Promise<Blob>};
export default function LargePdfWorkflow({onClose,initialKind,draft,returnToDraft=false,onContinuePdf}:{onClose:()=>void;initialKind?:LargeKind;draft?:LargeDraftInput;returnToDraft?:boolean;onContinuePdf?:(blob:Blob,name:string)=>Promise<boolean>}){
 const [requestedDraft,setRequestedDraft]=useState(draft);
 const [store,setStore]=useState<LocalJobStore|null>(null),[job,setJob]=useState<JobManifest|null>(null),[file,setFile]=useState<File|null>(null),[count,setCount]=useState(draft?.count??0);
 const requestedSettings=()=>({...defaultSettings,kind:draft?.kind??initialKind??defaultSettings.kind,format:draft?.format??defaultSettings.format,...draft?.options});
 const [settings,setSettings]=useState<LargeSettings>(requestedSettings),[range,setRange]=useState(draft?.range??'');
 const [showProgress,setShowProgress]=useState(false),[lastExport,setLastExport]=useState<{done:number;total:number}|undefined>(undefined);
 const [busy,setBusy]=useState(false),[adopting,setAdopting]=useState(false),[err,setErr]=useState(''),[status,setStatus]=useState(''),[downloads,setDownloads]=useState<Set<number>>(new Set());
 const active=useRef(false),abort=useRef<AbortController|null>(null),input=useRef<HTMLInputElement>(null),live=useRef(true);
 const [activity,setActivity]=useState<LargeActivity|null>(null),[readFailed,setReadFailed]=useState(false),[loading,setLoading]=useState(true);
 const [sourceHash,setSourceHash]=useState<string|null>(null),loadAbort=useRef<AbortController|null>(null);
 async function displayJob(m:JobManifest|null,signal?:AbortSignal){
  if(!live.current||signal?.aborted)return;
  setJob(m);setReadFailed(false);setDownloads(new Set());
  if(m){
   const restored=await restoreSettings(m);if(!live.current||signal?.aborted)return;
   setRange(rangeString(m.units));setSettings(restored);
  }else{setSettings(requestedSettings());setRange(draft?.range??'');setRequestedDraft(draft)}
 }
 async function load(){
  loadAbort.current?.abort();const controller=new AbortController();loadAbort.current=controller;setLoading(true);
  try{
   const s=await openLocalJobStore();if(!live.current||controller.signal.aborted)return;
   setStore(s);const m=await s.read();if(!live.current||controller.signal.aborted)return;
   await displayJob(m,controller.signal);
   if(!live.current||controller.signal.aborted)return;
   if(m){
    setStatus(m.parts.length===m.units.length?'Tìm thấy kết quả đã lưu. Có thể tải xuống riêng.':'Tìm thấy tiến trình trên thiết bị. Tiếp tục với đúng nguồn và cài đặt đã lưu.');
    if(draft&&m.kind===(draft.kind??'pdf-images')){
     // A completed result can otherwise look like a fresh export from a
     // changed editor draft. Verify before labelling the result as current.
     try{const hash=await draft.fingerprint(controller.signal);if(live.current&&!controller.signal.aborted)setSourceHash(hash)}
     catch(e){if(!controller.signal.aborted&&live.current){setSourceHash(null);setErr('Không xác minh được bản thảo hiện tại. Kết quả đã lưu chỉ tải riêng; '+message(e))}}
    }
   }
  }catch(e){if(live.current&&!controller.signal.aborted)setReadFailed(true);if(!controller.signal.aborted)throw e}
  finally{if(loadAbort.current===controller){loadAbort.current=null;if(live.current)setLoading(false)}}
 }
 useEffect(()=>{live.current=true;void prepareLargeStaticCache().catch(()=>{});void cleanupLargeExportTemps().catch(()=>{});void load().catch(e=>{if(live.current)setErr(message(e))});return()=>{live.current=false;abort.current?.abort();loadAbort.current?.abort()}},[]);
 async function guarded(fn:(signal:AbortSignal)=>Promise<void>){
  if(active.current||loading)return;active.current=true;setBusy(true);setErr('');
  const controller=new AbortController();abort.current=controller;setActivity(null);
  try{await fn(controller.signal)}catch(e){if(live.current){if(controller.signal.aborted)setStatus('Đã tạm dừng. Các đoạn đã lưu vẫn còn.');else setErr(message(e));if(store){try{const latest=await store.read();if(live.current){let changed=false;try{assertExpectedLargeJob(job,latest)}catch{changed=true}if(changed)await displayJob(latest)}}catch{if(live.current)setReadFailed(true)}}}}
  finally{active.current=false;abort.current=null;if(live.current){setBusy(false);setActivity(null)}}
 }
 function setOption<K extends keyof LargeSettings>(key:K,value:LargeSettings[K]){setSettings(s=>({...s,[key]:value}))}
 async function pick(next:File){
  await guarded(async signal=>{
   if(!/\.pdf$/i.test(next.name)&&next.type!=='application/pdf')throw Error('Chỉ chọn PDF.');
   if(!next.size||next.size>LARGE_SOURCE_MAX)throw Error('Tối đa 500 MiB. Tệp ảnh lớn có thể vẫn cần chia nhỏ.');
   setStatus('Đang đọc cấu trúc PDF…');
   const existing=store?await store.read():null;assertExpectedLargeJob(job,existing);
   let hash:string|null=null;
   if(existing){setStatus('Đang đối chiếu tệp nguồn đã lưu…');hash=await fingerprintSource(next,signal);if(hash!==existing.source)throw Error('Tệp này không khớp với tiến trình đã lưu. Hãy chọn đúng PDF ban đầu.')}
   const doc=await retryLargeOperation(()=>openLargePdfFile(next,{signal}),{signal,onRetry:notice=>{if(live.current)setStatus(notice.offline?'Mất kết nối khi tải thành phần đọc PDF. Đang chờ mạng…':'Đang thử lại thành phần đọc PDF ('+notice.attempt+'/'+notice.maxRetries+')…')}});
   try{await inspectLargePdf(doc);if(doc.numPages>1500)throw Error('Tối đa 1.500 trang.');setCount(doc.numPages);setFile(next);setSourceHash(hash)}
   finally{await doc.destroy()}
   setStatus('Đã mở PDF. Không lưu tệp gốc trên thiết bị của ứng dụng.')
  })
 }
 async function start(replace?:JobManifest){
  if((!file&&!draft)||!store||!count||loading||readFailed||active.current)return;
  if(replace&&(!draft||!draftConflict))return;
  if(!replace&&draftConflict)return;
  const request=replace?requestedSettings():settings,requestedRange=replace?draft!.range:range;
  if(replace&&!window.confirm('Xóa '+replace.parts.length+' đoạn cũ ('+donePages(replace)+'/'+totalPages(replace)+' trang) và xuất lại từ bản thảo hiện tại? Tải riêng phần cần giữ trước. Kết quả mới lưu tạm trên thiết bị; PDF gốc không thay đổi.'+(request.kind==='raster-pdf'?' PDF dạng ảnh mất chữ có thể chọn, liên kết và biểu mẫu.':'')+' Tiếp tục?'))return;
  let committedReplacement=false;
  setShowProgress(!replace);setLastExport(undefined);await guarded(async signal=>{
   const profile=largeProfile(draft?.size??file!.size,count,request.kind,localLargeDevice());
   const indices=largePages(requestedRange,count,profile.maxPages);
   let chosen={...request,maxPixels:profile.maxPixels,maxPartBytes:profile.maxPartBytes};
   const existing=await store.read();assertExpectedLargeJob(replace??job,existing);
   if(existing&&!replace){
    if(!sameLargePages(existing.units,indices))throw Error('Phạm vi khác tiến trình đã lưu.');
    chosen=await restoreSettings(existing);
    if(chosen.maxPixels>profile.maxPixels||chosen.maxPartBytes>profile.maxPartBytes||existing.units.some(u=>u.length>profile.batchSize))throw Error('Thiết bị hiện tại có ngân sách bộ nhớ nhỏ hơn lúc tạo. Tải các đoạn đã có hoặc tiếp tục trên thiết bị phù hợp.');
   }
   // The labelled Start & download action explicitly consents to local results
   // and, for raster output, the conversion warning displayed immediately above.
   setStatus('Đang đối chiếu mã băm của PDF (đọc theo khối)…');
   const source=draft?await draft.fingerprint(signal):await fingerprintSource(file!,signal),params=await fingerprintValue(parameters(chosen));
   if(live.current)setSourceHash(source);
   if(draft&&chosen.kind!==(draft.kind??'pdf-images'))throw Error('Tiến trình đã lưu thuộc tác vụ khác. Hãy tải kết quả rồi xóa tiến trình, hoặc quay lại bản thảo.');
   if(existing&&!replace&&source!==existing.source)throw Error('Tiến trình đã lưu không khớp bản thảo hay tệp này. Không dùng tệp gốc thay thế bản thảo đã chỉnh sửa.');
   const units=replace?makeLargeUnits(indices,profile.batchSize):existing?.units??makeLargeUnits(indices,profile.batchSize);
   const identity={kind:chosen.kind,source,params,units};
   // Static caching starts opportunistically on entry. Native/raster work
   // need not wait for an unsupported SW; OCR preflight awaits its own cache.
   void prepareLargeStaticCache(signal).catch(()=>{});
   const final=await withLargeSession(()=>draft?(draft.createSession?draft.createSession(chosen,signal):null):createLargeDocumentSession(file!,chosen,localLargeDevice()),async session=>{
    if(signal.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
    // Reject unsupported source structures before leaving a new manifest.
    let m:JobManifest;
    if(replace){
     const next=await replaceLocalJob(store,replace,identity,signal);
     m=next.manifest;committedReplacement=true;setJob(m);setRange(requestedRange);setSettings(chosen);setDownloads(new Set());setShowProgress(true);
     try{await releaseVerifiedDownloads(replace.id);const cleaned=await cleanupLargeExportTemps(replace.id);if(next.cleanupFailed||cleaned.failed||cleaned.deferred)setStatus('Đã chuyển phiên mới; một số tệp tạm cũ chưa dọn hết.')}catch{setStatus('Đã chuyển phiên mới; chưa dọn hết tệp tạm cũ.')}
    }else m=existing??await createLocalJob(store,identity);
    if((!existing||replace)&&draft)setRequestedDraft({...draft,range:requestedRange,format:chosen.format,options:{language:chosen.language,quality:chosen.quality,enhance:chosen.enhance}});
    setJob(m);setSettings(chosen);
    let completed=m.parts.length,committed=donePages(m),etaMs:number|undefined,firstCommit=committed,startedAt=performance.now(),all=totalPages(m);
    const final=await runLocalJob(store,m,identity,async(indices,partSignal)=>{
     const progress=(done:number,total:number)=>{if(live.current)setActivity({phase:'process',current:committed,total:all,doneInPart:done,partPages:total,etaMs})};
     return retryLargeOperation(()=>{progress(0,indices.length);return session?session.process(indices,partSignal,progress,text=>{if(live.current)setStatus(text)}):draft!.process(indices,chosen,partSignal,progress)},{
      signal:partSignal,onRetry:notice=>{if(live.current){setActivity({phase:'retry',current:committed,total:all,doneInPart:0,partPages:indices.length,etaMs,retry:notice});setStatus(notice.offline?'Mất kết nối khi tải thành phần xử lý. Đang chờ mạng; các đoạn đã lưu vẫn còn.':'Lỗi tải tạm thời. Đang tự thử lại đoạn hiện tại ('+notice.attempt+'/'+notice.maxRetries+').')}}
     })
    },{signal,splitOversized:isLargePartBudgetError,onSplit:(_next,index,oldPages)=>{if(live.current)setStatus('Đoạn '+(index+1)+' có '+oldPages+' trang vượt ngân sách; tự chia nhỏ, không đổi thứ tự trang hoặc các đoạn đã lưu.')},onProgress:next=>{
     const changed=next.parts.length!==completed;completed=next.parts.length;committed=donePages(next);const newPages=committed-firstCommit;
     if(newPages>0)etaMs=(performance.now()-startedAt)/newPages*Math.max(0,all-committed);
     if(live.current){setJob(next);setActivity({phase:'process',current:committed,total:all,doneInPart:0,partPages:next.units[completed]?.length??0,etaMs});if(changed)setStatus('Đã lưu '+committed+'/'+all+' trang · '+completed+'/'+next.units.length+' đoạn')}
    }});
    return final;
   },async session=>{
    if(chosen.kind!=='native-split')return;
    setStatus('Đang kiểm tra cấu trúc PDF trước khi tách…');
    await retryLargeOperation(async()=>{
     if(session?.preflight)await session.preflight(signal);
     else if(draft?.preflight)await draft.preflight(chosen,signal);
     else throw Error('Thiếu kiểm tra PDF trước khi tách.');
    },{signal,onRetry:notice=>{if(live.current)setStatus(notice.offline?'Mất kết nối khi tải thành phần kiểm tra PDF. Đang chờ mạng…':'Đang thử lại kiểm tra PDF ('+notice.attempt+'/'+notice.maxRetries+')…')}});
   });
   if(live.current){setJob(final);setStatus('Hoàn tất toàn bộ công việc. Đang chuẩn bị tệp tải…')}
   if(shouldAutoDownload(final,signal,live.current,document.visibilityState))await prepareAndDownload(final,store,signal,'auto',true);
   else if(live.current&&!signal.aborted)setStatus('Đã xử lý toàn bộ. Quay lại ứng dụng và bấm tải kết quả.')

  });if(replace&&!committedReplacement)setShowProgress(false);
 }
 async function downloadPart(index:number){
  if(!job||!store||!knownKind(job.kind))return;
  await guarded(async signal=>{const blob=await readLargePartForDownload(store,job,index,signal);if(!live.current)return;triggerDownload(blob,partFilename(job.kind as LargeKind,job.units,index));setDownloads(old=>new Set([...old,index]));setStatus('Đã yêu cầu tải đoạn '+(index+1)+'. Kiểm tra thư mục tải xuống.')})
 }
 async function prepareAndDownload(job:JobManifest,store:LocalJobStore,signal:AbortSignal,mode:'auto'|'archive'='auto',automatic=false){
   setStatus('Đang kiểm tra các đoạn đã lưu và chuẩn bị một tệp kết quả…');setLastExport({done:0,total:job.parts.length});
   const retained=ownDownloadTemps.get(job.id)?.find(entry=>entry.mode===mode&&entry.manifest===JSON.stringify(job));
   if(retained){
    const current=await store.read();
    if(signal.aborted||!live.current)return;
    if(automatic&&!shouldAutoDownload(job,signal,live.current,document.visibilityState)){setStatus('Kết quả đã sẵn sàng. Bấm tải khi quay lại ứng dụng.');return}
    if(JSON.stringify(current)!==retained.manifest)throw Error('Tiến trình đã thay đổi ở tab khác. Hãy mở lại bộ nhớ cục bộ.');
    clickDownload(retained.url,retained.name);setLastExport({done:job.parts.length,total:job.parts.length});setStatus('Đã yêu cầu tải lại bản tổng đã chuẩn bị. Kiểm tra thư mục tải xuống.');return
   }
   // At most two formats per job, and four live file-backed handles per document.
   // Never silently revoke a handle that a browser may still be reading.
   if((ownDownloadTemps.get(job.id)?.length??0)>=2||Array.from(ownDownloadTemps.values()).reduce((n,list)=>n+list.length,0)>=4)throw Error('Đã giữ đủ bản tổng tạm trong tab này. Kiểm tra tệp tải xuống rồi xóa tiến trình đã hoàn tất, hoặc tải lại ứng dụng.');
   const result=await exportLargeResult(store,job,{signal,device:localLargeDevice(),mode,onProgress:(done,total)=>{if(live.current){setActivity({phase:'export',current:done,total,doneInPart:0,partPages:0});setLastExport({done,total})}}});
   if(signal.aborted||!live.current||(automatic&&!shouldAutoDownload(job,signal,live.current,document.visibilityState))){await result.dispose();if(live.current&&!signal.aborted)setStatus('Kết quả đã sẵn sàng. Bấm tải khi quay lại ứng dụng.');return}
   triggerDownload(result.blob,result.name,result.dispose,result.temporaryFile?job:undefined,mode);
   setDownloads(new Set(job.parts.map((_,i)=>i)));
   setStatus(result.combinedPdfFallback?'Đã yêu cầu tải một ZIP gồm các phần PDF. Tệp PDF tổng vượt ngân sách ghép an toàn của thiết bị.':'Đã yêu cầu tải tệp '+(result.format==='text'?'TXT':result.format==='pdf'?'PDF':'ZIP')+' tổng. Kiểm tra thư mục tải xuống trước khi xóa tiến trình.')
 }
 async function downloadAll(mode:'auto'|'archive'='auto'){if(!job||!store||job.parts.length!==job.units.length||active.current)return;setShowProgress(true);await guarded(signal=>prepareAndDownload(job,store,signal,mode))}
 async function handoff(blob:Blob,name:string,signal:AbortSignal){if(signal.aborted||!live.current||!onContinuePdf)return;setAdopting(true);setStatus('Đang mở PDF kết quả…');try{const ok=await onContinuePdf(blob,name);if(!ok&&live.current)setStatus('Đã giữ nguyên bản thảo và kết quả đã lưu.')}finally{if(live.current)setAdopting(false)}}
 async function continueFromPart(index:number){if(!job||!store||!onContinuePdf||!['native-split','raster-pdf'].includes(job.kind))return;if(!window.confirm('Mở riêng đoạn '+(index+1)+' (trang '+rangeString([job.units[index]])+')'+(presentation.oldResult?' của công việc đã lưu trước đó':'')+'? Đây không phải toàn bộ tài liệu; các đoạn khác vẫn giữ.'))return;await guarded(async signal=>{const blob=await readLargePartForDownload(store,job,index,signal);if(blob.type!=='application/pdf')throw Error('Đoạn không phải PDF.');await handoff(blob,partFilename(job.kind as LargeKind,job.units,index),signal)})}
 async function continueFromCombined(){if(!job||!store||!onContinuePdf||!canMergeLargeRaster(job,localLargeDevice()))return;if(presentation.oldResult&&!window.confirm('Đây là kết quả của công việc đã lưu trước đó, chưa khớp bản thảo hiện tại. Dùng bản đó để tiếp tục?'))return;await guarded(async signal=>{const result=await exportLargeResult(store,job,{signal,device:localLargeDevice(),onProgress:(done,total)=>{if(live.current){setActivity({phase:'export',current:done,total,doneInPart:0,partPages:0});setLastExport({done,total})}}});try{if(result.format!=='pdf')throw Error('Bản tổng vượt ngân sách ghép; mở từng đoạn PDF.');await handoff(result.blob,result.name,signal)}finally{await result.dispose()}})}
 async function discard(switchTo?:LargeKind){
  if(!store)return;
  const expected=job;
  const prompt=expected?(switchTo?'Đã kiểm tra các tệp tải xuống? Xóa kết quả đã lưu của công việc cũ để chuyển sang '+kinds[switchTo]+'? Không xóa tệp đang tải ở tab khác.':'Chỉ xóa sau khi đã kiểm tra các tệp tải xuống. Xóa tiến trình và bản tổng tạm của công việc đang hiển thị? Không xóa tệp đang tải ở tab khác.'):'Xóa tiến trình không đọc được trong bộ nhớ cục bộ? Nếu tệp hiện đã hợp lệ, ứng dụng sẽ không xóa. Bản tổng tạm không xác định được công việc sẽ được giữ để tránh ảnh hưởng lượt tải khác.';
  if(!window.confirm(prompt))return;
  await guarded(async()=>{
   await store.discard(expected??undefined,{unreadableOnly:!expected});
   // An explicit verified-job confirmation authorizes release of own output
   // URLs/leases. Other-tab active exports are left intact by the scoped scan.
   if(expected)await releaseVerifiedDownloads(expected.id);
   const cleanup=await cleanupLargeExportTemps(expected?.id);
   if(!live.current)return;
   await displayJob(null);setSourceHash(null);setLastExport(undefined);setShowProgress(false);
   setStatus((switchTo?'Đã chuyển sang '+kinds[switchTo]+'. ':'')+'Đã xóa tiến trình và các đoạn đã lưu.'+(cleanup.deferred?' Có '+cleanup.deferred+' bản tổng đang được sử dụng ở tab khác; chưa xóa để không gián đoạn tải.': '')+(cleanup.failed?' Không thể xác nhận đã dọn hết tệp tổng tạm trên thiết bị.': '')+(!expected?' Bản tổng không rõ công việc chỉ dọn khi hết hạn.':''))
  })
 }
 let profile:ReturnType<typeof largeProfile>|null=null,selected=0,profileError='';
 if((file||draft)&&count)try{profile=largeProfile(draft?.size??file!.size,count,settings.kind,localLargeDevice());selected=largePages(range,count,profile.maxPages).length}catch(e){profileError=message(e)}
 const ready=!!job&&job.parts.length===job.units.length;
 const presentation=savedLargeJobPresentation(job,sourceHash,initialKind,requestedDraft,settings.format,settings);
 const requestedKind=draft?(draft.kind??'pdf-images'):initialKind,draftConflict=hasDraftRestartConflict(job,!!draft,loading,presentation.oldResult),completedConflict=!!(!draft&&ready&&!loading&&requestedKind&&presentation.oldResult),showConflict=draftConflict||completedConflict;
 const storedBytes=job?.parts.reduce((n,p)=>n+p.size,0)??0;
 const resultLabel=job?.kind==='raster-pdf'?(canMergeLargeRaster(job,localLargeDevice())?'Tải PDF tổng':'Tải ZIP gồm các phần PDF'):job?.kind==='pdf-images'?'Tải ZIP toàn bộ ảnh':job?.kind==='native-split'?'Tải ZIP gồm các phần PDF':'Tải TXT tổng';
 return <div className="app home-app"><header className="topbar"><button className="brand-button" onClick={onClose} disabled={busy} aria-label="Về trang chủ Hepi PDF"><Brand/></button><span className="header-privacy">Xử lý trên thiết bị</span><button className="btn" disabled={busy} onClick={onClose}><ArrowLeft size={17}/> {draft||returnToDraft?'Quay lại bản thảo':'Trang chủ'}</button></header>
 <main className={'batch-home large-pdf'+(draft?' large-draft':'')}><section className="batch-heading"><span className="batch-hero-icon"><Layers size={30}/></span><div><h1>{draft&&requestedKind?(requestedKind==='native-split'?'Tách PDF theo đoạn':kinds[requestedKind]):'Xử lý tài liệu lớn'}</h1>{draft?<p className="large-draft-name"><strong>{draft.name}</strong> · {count} trang · bản thảo hiện tại</p>:<p>Một lần bắt đầu, tự xử lý toàn bộ trang đã chọn. Có thể tạm dừng và tiếp tục.</p>}</div></section>
 {err&&<div className="batch-error" role="alert"><AlertCircle size={18}/><span>{err}</span></div>}
 {status&&<p role="status" className="large-job-status">{status}</p>}
 {loading&&<p role="status" className="large-job-status">Đang kiểm tra tiến trình đã lưu và bản thảo hiện tại…</p>}
 {job&&!loading&&presentation.oldResult&&!showConflict&&<p className="batch-hint warning">{presentation.mismatched?'Tiến trình đã lưu thuộc bản thảo hoặc nguồn khác. Không thể tiếp tục bằng bản thảo hiện tại. ':presentation.requestedConflict?'Tác vụ, định dạng hoặc phạm vi được khôi phục khác lựa chọn vừa mở. ': 'Chưa xác nhận nguồn của tiến trình đã lưu. ' }Kết quả bên dưới là của công việc đã lưu, không phải kết quả mới. Bạn vẫn có thể tải riêng rồi xóa tiến trình để bắt đầu công việc mới.</p>}
 {(!store||readFailed)&&<button className="btn" disabled={busy||loading} onClick={()=>void guarded(()=>load())}>Thử mở lại bộ nhớ cục bộ</button>}{store&&readFailed&&!job&&<button className="btn" disabled={busy||loading} onClick={()=>void discard()}>Xóa tiến trình không đọc được</button>}
 {draftConflict&&job&&draft&&<section className="batch-card large-conflict"><h2>{ready?'Kết quả trước':'Tiến trình trước'}</h2><p className="batch-hint">Bản thảo hoặc thiết lập đã thay đổi. Không ghép phần cũ vào bản mới.</p><p className="batch-hint">Đã xác minh {donePages(job)}/{totalPages(job)} trang · {job.parts.length} đoạn. Tải riêng những phần cần giữ trước khi xuất lại.</p><p className="batch-hint">Tác vụ mới: {kinds[requestedKind!]} · phạm vi {draft.range||'toàn bộ'}{requestedKind==='pdf-images'?' · '+draft.format.toUpperCase():''}</p><button className="btn primary" disabled={busy||readFailed} onClick={()=>void start(job)}>{job.kind===requestedKind?'Xuất lại bản đã chỉnh sửa':'Bắt đầu tác vụ mới'}</button>{busy&&abort.current&&<button className="btn" onClick={()=>abort.current?.abort()}>Tạm dừng</button>}</section>}
 {completedConflict&&job&&requestedKind&&<section className="batch-card large-conflict"><h2>Kết quả công việc trước</h2><p className="batch-hint">Đã lưu: <strong>{knownKind(job.kind)?kinds[job.kind]:job.kind}</strong>. Bạn đang chọn <strong>{kinds[requestedKind]}</strong>.</p><p className="batch-hint">Tải và kiểm tra kết quả bên dưới trước khi dọn để bắt đầu tác vụ mới.</p><button className="btn primary" disabled={busy||readFailed} onClick={()=>void discard(requestedKind)}><Trash2 size={17}/> Dọn kết quả đã tải và chuyển sang {kinds[requestedKind]}</button></section>}
 {!showConflict&&<div className={'batch-grid'+(draft?' large-draft-grid':'')}>
 {!draft&&<section className="batch-card"><h2>1. Tệp PDF</h2><input hidden type="file" accept=".pdf,application/pdf" ref={input} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void pick(f)}}/>
 <button className="batch-upload" disabled={busy||loading||readFailed} onClick={()=>input.current?.click()}><Upload size={24}/>{file?'Chọn PDF khác':'Chọn PDF'}</button>
 {file&&<p className="large-file"><strong>{file.name}</strong><small>{count} trang · {size(file.size)}</small></p>}
 <p className="batch-hint">Tệp tối đa 500 MiB / 1.500 trang; điện thoại chọn đến 500 trang. Hiệu năng phụ thuộc độ phức tạp và bộ nhớ. Sau khi tải lại, chọn đúng tệp gốc để tiếp tục.</p>
 </section>}
 <section className="batch-card"><h2>{draft?'Thiết lập xuất':'2. Chọn tác vụ'}</h2>
 <fieldset className="batch-options" disabled={busy||loading||!!job||readFailed}>
  {(!draft||settings.kind!==(draft.kind??'pdf-images'))&&<div className="large-task-pick" role="group" aria-label="Tác vụ">{(Object.keys(kinds) as LargeKind[]).map(kind=><button type="button" key={kind} className="btn" aria-pressed={settings.kind===kind} disabled={!!draft&&kind!==(draft.kind??'pdf-images')} onClick={()=>setOption('kind',kind)}>{kinds[kind]}</button>)}</div>}
  {settings.kind==='ocr-txt'&&<label>Ngôn ngữ<select value={settings.language} onChange={e=>setOption('language',e.target.value as LargeSettings['language'])}><option value="eng+vie">Việt + Anh</option><option value="vie">Tiếng Việt</option><option value="eng">Tiếng Anh</option></select></label>}
  {(settings.kind==='raster-pdf'||settings.kind==='ocr-txt')&&<label>Ảnh scan<select value={settings.enhance} onChange={e=>setOption('enhance',e.target.value as LargeSettings['enhance'])}><option value="none">Giữ ảnh gốc</option><option value="contrast">Tăng tương phản</option><option value="grayscale">Thang xám</option><option value="binary">Đen trắng</option></select></label>}
  {settings.kind==='raster-pdf'&&<label>Mức nén<select value={settings.quality} onChange={e=>setOption('quality',e.target.value as LargeSettings['quality'])}><option value="low">Nhẹ</option><option value="medium">Vừa</option><option value="high">Mạnh</option><option value="scan">Ưu tiên nét scan</option></select></label>}
  {settings.kind==='pdf-images'&&<label>Định dạng<select value={settings.format} onChange={e=>setOption('format',e.target.value as LargeSettings['format'])}><option value="jpeg">JPG (nhẹ hơn)</option><option value="png">PNG</option></select></label>}
  <label>Khoảng trang <input value={range} onChange={e=>setRange(e.target.value)} placeholder="Để trống = toàn bộ"/></label>
 </fieldset>
 {profile&&selected>0&&<p className="batch-hint">{selected} trang · tối đa {profile.batchSize} trang/đoạn · {Math.ceil(selected/profile.batchSize)} đoạn mới</p>}
 {profileError&&<p className="batch-hint warning" role="status">{profileError}</p>}
 {settings.kind==='native-split'&&<p className="batch-hint">Tách PDF gốc thành các tệp riêng, giữ chữ và hình ảnh. Tối đa 40 MiB trên điện thoại / 100 MiB trên máy tính; PDF có biểu mẫu, dấu trang, liên kết/chú thích, mã hóa hoặc chữ ký số không được hỗ trợ. Thông tin cấp tài liệu có thể không được giữ. Tải một ZIP toàn bộ các phần.</p>}
 {settings.kind==='raster-pdf'&&<p className="batch-hint warning">PDF dạng ảnh sẽ mất chữ có thể chọn, liên kết, biểu mẫu và chữ ký số. Tải PDF tổng nếu ngân sách thiết bị cho phép; nếu quá lớn, một ZIP chứa các phần PDF.</p>}
 {!job&&<p className="batch-hint" id="large-consent-note">Bấm Bắt đầu đồng ý lưu kết quả tạm trên thiết bị và tạo định dạng đã chọn. Không tải lên máy chủ, không lưu tệp gốc. Xóa tiến trình khi không cần.</p>}
 {draft?<details className="large-resume-note"><summary>Giữ tiến trình khi tạm dừng hoặc mất mạng</summary><p className="batch-hint">Ứng dụng tự thử lại và giữ các đoạn đã xác minh. Sau khi tải lại trang, cần mở lại đúng bản thảo và chỉnh sửa; tệp gốc riêng không thể thay thế. Có thể tải phần đã hoàn tất từ Xử lý tài liệu lớn.</p></details>:<p className="batch-hint">Mất mạng ngắn: thành phần đã tải có thể tiếp tục dùng; nếu cần tải lại, ứng dụng tự thử lại và giữ các đoạn đã xác minh.</p>}
 <div className="batch-actions"><button className="btn primary" disabled={busy||loading||readFailed||presentation.mismatched||!store||(!file&&!draft)||!selected||ready} aria-describedby={!job?'large-consent-note':undefined} onClick={()=>void start()}>{job?(presentation.requestedConflict||!presentation.matched?'Tiếp tục công việc đã lưu và tải':'Tiếp tục và tải kết quả'):'Bắt đầu và tải kết quả'}</button>{busy&&!adopting&&abort.current&&<button className="btn" onClick={()=>abort.current?.abort()}>Tạm dừng</button>}</div>
 </section></div>}
 {job&&<section className="batch-card batch-results"><h2>{completedConflict||draft?'': '3. '}{presentation.oldResult?'Tiến trình & kết quả đã lưu':'Tiến trình & kết quả'}</h2>
 <div className="large-progress"><progress max={totalPages(job)} value={donePages(job)} aria-label="Tiến trình xử lý"/><strong>{donePages(job)}/{totalPages(job)} trang</strong></div>
 <p className="batch-hint">{job.parts.length}/{job.units.length} đoạn đã xác minh · {size(storedBytes)} · {store?.kind}.</p>
 {activity?.phase==='process'&&<div className="large-activity"><span>Đang xử lý đoạn hiện tại: {activity.doneInPart}/{activity.partPages} trang</span>{activity.etaMs!==undefined&&activity.current<activity.total&&<small>Ước tính còn khoảng {etaLabel(activity.etaMs)} (có thể thay đổi)</small>}</div>}
 {activity?.phase==='retry'&&<div className="large-activity" role="status"><span>{activity.retry?.offline?'Đang chờ mạng phục hồi':'Đang thử lại tải thành phần xử lý'} · {activity.retry?.attempt}/{activity.retry?.maxRetries}</span><small>Tiến trình đã xác minh không mất; có thể tạm dừng.</small></div>}
 {activity?.phase==='export'&&<div className="large-activity"><progress max={activity.total} value={activity.current} aria-label="Đang ghép tệp"/><span>Chuẩn bị kết quả: {activity.current}/{activity.total} đoạn</span></div>}
 {ready&&<div className="large-final-actions">{onContinuePdf&&canMergeLargeRaster(job,localLargeDevice())&&<button className="btn" disabled={busy||loading} onClick={()=>void continueFromCombined()}>{presentation.oldResult?'Dùng PDF tổng đã lưu để tiếp tục':'Dùng PDF tổng để tiếp tục'}</button>}<button className="btn primary" disabled={busy||loading} onClick={()=>void downloadAll()}><Download size={18}/> {resultLabel}{presentation.oldResult?' (đã lưu)':''}</button>{job.kind==='raster-pdf'&&canMergeLargeRaster(job,localLargeDevice())&&<button className="btn" disabled={busy||loading} onClick={()=>void downloadAll('archive')}>Tải ZIP dự phòng</button>}</div>}
 {job.parts.length>0&&<details className="large-parts-details"><summary>Các phần đã lưu ({job.parts.length}) · tải riêng khi cần</summary><ul className="batch-files large-parts">{job.parts.map((part,i)=><li key={i}><div><strong>Đoạn {i+1} · trang {rangeString([job.units[i]])}</strong><small>{size(part.size)}{downloads.has(i)?' · đã yêu cầu tải':''}</small></div><button className="btn" disabled={busy||loading} onClick={()=>void downloadPart(i)}><Download size={17}/> Tải</button>{onContinuePdf&&['native-split','raster-pdf'].includes(job.kind)&&<button className="btn" disabled={busy||loading} onClick={()=>void continueFromPart(i)}>{presentation.oldResult?'Mở đoạn đã lưu':'Mở đoạn'}</button>}</li>)}</ul></details>}
 <p className="batch-hint">Kết quả tổng được ghi theo khối nếu có OPFS. Bản tổng tạm được giữ đến khi bạn xác nhận đã kiểm tra tệp tải xuống và xóa tiến trình; tệp đang tải ở tab khác không bị gián đoạn. Nếu đóng trang trước khi dọn, bản tổng bỏ quên quá 24 giờ sẽ được dọn khi mở lại công cụ. Các phần đã lưu vẫn tải riêng được.</p>
 <button className="btn" disabled={busy||loading} onClick={()=>void discard()}><Trash2 size={17}/> Hủy / xóa tiến trình</button>
 </section>}
 </main>{showProgress&&!adopting&&<ExportProgress working={busy} title={busy?(activity?.phase==='export'?'Đang chuẩn bị tệp tải':'Đang xử lý PDF'):ready?'PDF đã xử lý xong':'Tiến trình xuất file'} status={status||'Đang chuẩn bị…'} error={err} pages={job?{done:donePages(job),total:totalPages(job)}:undefined} parts={activity?.phase==='export'?{done:activity.current,total:activity.total}:lastExport} detail={activity?.phase==='retry'?(activity.retry?.offline?'Đang chờ mạng phục hồi':'Tự thử lại đoạn hiện tại'):activity?.phase==='process'?`Đoạn hiện tại ${activity.doneInPart}/${activity.partPages} trang${activity.etaMs!==undefined?' · còn khoảng '+etaLabel(activity.etaMs):''}`:undefined} onPause={busy&&abort.current?()=>abort.current?.abort():undefined} onResume={!busy?(ready?()=>void downloadAll():!readFailed&&!presentation.mismatched&&!!store&&(file||draft)&&selected?()=>void start():undefined):undefined} resumeLabel={ready?(downloads.size===job?.parts.length?'Tải lại kết quả':'Tiếp tục chuẩn bị tệp'):'Tiếp tục và tải kết quả'} onClose={()=>setShowProgress(false)}/>}</div>
}
