/** Retry only transient loading/network errors in non-secure large jobs.
 * Document/permission/hash/storage/errors and user cancellation never retry. */
export type LargeRetryNotice={attempt:number;maxRetries:number;offline:boolean;delayMs:number};
export type LargeRetryOptions={signal?:AbortSignal;maxRetries?:number;onRetry?:(notice:LargeRetryNotice)=>void;
 online?:()=>boolean;wait?:(delayMs:number,signal?:AbortSignal,online?:()=>boolean)=>Promise<void>};
function abortCheck(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError')}
export function isTransientLargeError(error:unknown){
 if(!(error instanceof Error))return false;
 if(['AbortError','QuotaExceededError','NotAllowedError','NotFoundError','SecurityError','DataError'].includes(error.name))return false;
 if(error.name==='NetworkError'||error.name==='TimeoutError')return true;
 const m=error.message;
 return /failed to fetch|network(?: request| error| failure| connection| is offline)|load failed|error loading (?:dynamically imported module|module script|worker|font|cmap|wasm|language|traineddata)|failed to load (?:module|worker|font|cmap|wasm|language|traineddata)|loading chunk|importing a module script failed|unable to (?:fetch|load) (?:font|cmap|wasm|worker|language|traineddata)|fetch error|networkerror|net::err_/i.test(m);
}
const backoffs=[500,1500,4000];
const browserOnline=()=>typeof navigator==='undefined'||navigator.onLine!==false;
/** Brief offline interruption is given a bounded chance to recover. A missing
 * online event is not a deadlock; each wait ends within 30 seconds. */
function waitUntilRetry(delay:number,signal?:AbortSignal,online=browserOnline):Promise<void>{
 abortCheck(signal);
 return new Promise((resolve,reject)=>{
  let timer:ReturnType<typeof setTimeout>|undefined,settled=false;
  const clear=()=>{if(timer!==undefined)clearTimeout(timer);signal?.removeEventListener('abort',cancel);if(typeof window!=='undefined')window.removeEventListener('online',resume)};
  const finish=(err?:Error)=>{if(settled)return;settled=true;clear();err?reject(err):resolve()};
  const cancel=()=>finish(new DOMException('Đã tạm dừng.','AbortError'));
  const resume=()=>{if(timer!==undefined)clearTimeout(timer);timer=setTimeout(()=>finish(),delay)};
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted){cancel();return}
  if(!online()&&typeof window!=='undefined'){
   window.addEventListener('online',resume,{once:true});timer=setTimeout(()=>finish(),30_000)
  }else timer=setTimeout(()=>finish(),delay)
 })
}
export async function retryLargeOperation<T>(run:()=>Promise<T>,options:LargeRetryOptions={}):Promise<T>{
 const maxRetries=Math.max(0,Math.min(3,options.maxRetries??3)),online=options.online??browserOnline,wait=options.wait??waitUntilRetry;
 for(let attempt=0;;attempt++){
  abortCheck(options.signal);
  try{return await run()}catch(e){
   abortCheck(options.signal);
   if(attempt>=maxRetries||!isTransientLargeError(e))throw e;
   const delay=backoffs[attempt];options.onRetry?.({attempt:attempt+1,maxRetries,offline:!online(),delayMs:delay});
   await wait(delay,options.signal,online)
  }
 }
}
