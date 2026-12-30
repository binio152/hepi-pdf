/** Same-origin OCR/runtime asset preflight. Never cache source documents or
 * output. The service worker only handles known static asset paths. */
const CACHE='hepi-large-static-v1-pdfjs5.7.284-tess7.0.0';
let registration:Promise<boolean>|undefined;
let inMemoryWarm=new Set<string>();
const base=()=>new URL(import.meta.env.BASE_URL,window.location.href);
function check(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError')}
async function ensureStaticWorker():Promise<boolean>{
 if(typeof navigator==='undefined'||!navigator.serviceWorker||!window.isSecureContext)return false;
 if(!registration)registration=(async()=>{
  try{
   const root=base(),script=new URL('large-assets-sw.js',root);await navigator.serviceWorker.register(script,{scope:root.pathname});
   const controlled=()=>navigator.serviceWorker.controller?.scriptURL===script.href;
   if(controlled())return true;
   return await new Promise<boolean>(resolve=>{
    const finish=(ok:boolean)=>{clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',change);resolve(ok)};
    const change=()=>{if(controlled())finish(true)};
    const timer=setTimeout(()=>finish(controlled()),4000);
    navigator.serviceWorker.addEventListener('controllerchange',change);
    if(controlled())finish(true)
   })
  }catch{return false}
 })();
 const ready=await registration;
 if(!ready)registration=undefined; // offline/blocked first attempt can be retried
 return ready
}
export async function prepareLargeStaticCache(signal?:AbortSignal){check(signal);const ready=await ensureStaticWorker();check(signal);return ready}
export type LocalOcrLanguage='eng'|'vie'|'eng+vie';
export function ocrRuntimeAssetPaths(language:LocalOcrLanguage){
 const models=language==='eng+vie'?['eng','vie']:[language];
 return ['worker.min.js',...models.map(l=>'lang/'+l+'.traineddata.gz'),
  ...['','-simd','-relaxedsimd'].flatMap(v=>['core/tesseract-core'+v+'-lstm.wasm.js','core/tesseract-core'+v+'-lstm.wasm'])];
}
/** Explicit bounded preparation prevents Tesseract's inaccessible worker
 * bootstrap from beginning while a required model/core is unavailable.
 * If CacheStorage is unavailable, consume each response once to warm the
 * ordinary HTTP cache; offline recovery is then best effort, not promised. */
export async function prepareLargeOcrAssets(language:LocalOcrLanguage,signal?:AbortSignal,onProgress?:(done:number,total:number)=>void){
 check(signal);const controlled=await prepareLargeStaticCache(signal),files=ocrRuntimeAssetPaths(language);
 let cache:Cache|undefined;
 if(controlled&&typeof caches!=='undefined')try{cache=await caches.open(CACHE)}catch{/* storage optional */}
 for(let i=0;i<files.length;i++){
  check(signal);const url=new URL('vendor/ocr/'+files[i],base()).href;
  let cached=false;if(cache)try{cached=!!await cache.match(url)}catch{/* retry fetch */}
  if(cached||(!cache&&navigator.onLine!==false&&inMemoryWarm.has(url))){onProgress?.(i+1,files.length);continue}
  let response:Response;
  // A bounded network timeout is distinct from a user pause. No OCR worker
  // has started yet so this attempt is safe to retry automatically.
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(new DOMException('OCR runtime asset fetch timeout','TimeoutError')),25_000);
  const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
  try{
   response=await fetch(url,{signal:controller.signal,cache:'force-cache',credentials:'same-origin'});
   if(!response.ok)throw new DOMException('Network error loading local OCR asset ('+response.status+')','NetworkError');
   // CacheStorage streaming write uses a copy. Avoid holding the entire
   // asset if storage quota is low or unsupported.
   if(cache)try{if(!await cache.match(url))await cache.put(url,response.clone())}catch{cache=undefined}
   const reader=response.body?.getReader();
   if(reader)try{while(!(await reader.read()).done)check(signal)}finally{reader.releaseLock()}
   else await response.arrayBuffer();
   check(signal);inMemoryWarm.add(url);onProgress?.(i+1,files.length)
  }catch(e){
   check(signal);
   if(controller.signal.aborted)throw new DOMException('Hết thời gian tải thành phần OCR.','TimeoutError');
   throw e
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
 }
}
