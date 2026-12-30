/** Preflight only the shipped static worker. Never send/retain source PDFs.
 * Only transient network/status/timeout errors propagate as retryable. */
const abort=()=>new DOMException('Đã tạm dừng.','AbortError');
const check=(signal?:AbortSignal)=>{if(signal?.aborted)throw abort()};
const transientStatus=(s:number)=>s===408||s===429||s>=500&&s<=599;
export async function preflightNativeWorker(assetUrl:string,pageUrl:string,signal?:AbortSignal,request:typeof fetch=fetch){
 check(signal);
 const url=new URL(assetUrl,pageUrl),page=new URL(pageUrl);
 if(url.origin!==page.origin||!/^https?:$/.test(url.protocol))throw Error('Trình tách PDF phải được tải cùng nguồn ứng dụng.');
 const controller=new AbortController(),stop=()=>controller.abort();
 const timeout=setTimeout(stop,25_000);signal?.addEventListener('abort',stop,{once:true});
 try{
  if(signal?.aborted)throw abort();
  // Force-cache warms browser cache; service worker also caches the exact
  // hashed asset. Consume its bounded stream before Worker construction.
  const response=await request(url.href,{signal:controller.signal,cache:'force-cache',credentials:'same-origin',redirect:'error'});
  if(!response.ok){
   if(transientStatus(response.status))throw new DOMException('Network error loading native split worker ('+response.status+')','NetworkError');
   throw Error('Không thể tải thành phần tách PDF (HTTP '+response.status+'). Hãy tải lại ứng dụng.');
  }
  if(!/javascript|ecmascript/i.test(response.headers.get('content-type')??''))throw Error('Thành phần tách PDF không đúng định dạng. Hãy tải lại ứng dụng.');
  const reader=response.body?.getReader();if(!reader)throw Error('Không thể đọc thành phần tách PDF.');
  let bytes=0;
  try{
   while(true){const {done,value}=await reader.read();check(signal);if(done)break;bytes+=value.byteLength;
    if(bytes>8*1024*1024){await reader.cancel();throw Error('Thành phần tách PDF vượt kích thước an toàn.')}
   }
  }finally{reader.releaseLock()}
  if(!bytes)throw Error('Thành phần tách PDF rỗng hoặc không hợp lệ.');
  check(signal);
 }catch(e){
  check(signal);
  if(controller.signal.aborted)throw new DOMException('Hết thời gian tải thành phần tách PDF.','TimeoutError');
  // Browser fetch failures are TypeError; retain all structural and HTTP
  // client errors as ordinary nonretryable errors.
  if(e instanceof TypeError)throw new DOMException('Network error loading native split worker','NetworkError');
  throw e
 }finally{clearTimeout(timeout);signal?.removeEventListener('abort',stop)}
}
