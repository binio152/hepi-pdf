import {NativeSplitPartBudgetError,nativeSplitSourceLimit} from './pdf-native-split-policy.ts';
import workerUrl from './pdf-native-split.worker.ts?worker&url';
import {preflightNativeWorker} from './pdf-native-worker-preflight.ts';
type Result={id:number;kind:'ready'}|{id:number;kind:'result';bytes:Uint8Array<ArrayBuffer>}|{id:number;kind:'error';budget:boolean;message:string};
const abortError=()=>new DOMException('Đã tạm dừng.','AbortError');
/** A single serial worker for the source. No arrayBuffer read on main thread;
 * stop/release worker on cancellation, crash or close. */
export function createNativeSplitSession(file:Blob,constrained:boolean,maxPartBytes:number){
 let worker:Worker|undefined,busy=false,closed=false,counter=0,cancelPending:(()=>void)|undefined;
 const release=()=>{worker?.terminate();worker=undefined};
 async function request(kind:'part'|'validate',indices:number[],signal?:AbortSignal):Promise<Blob|undefined>{
   if(closed||busy)throw Error('Phiên tách PDF không sẵn sàng.');
   if(signal?.aborted)throw abortError();
   if(!file.size||file.size>nativeSplitSourceLimit(constrained))throw Error('PDF gốc vượt giới hạn dung lượng tách an toàn.');
   busy=true;
   try{
    if(!worker){
     const pending=new AbortController(),stop=()=>pending.abort();
     cancelPending=stop;signal?.addEventListener('abort',stop,{once:true});
     if(signal?.aborted||closed)stop();
     try{await preflightNativeWorker(workerUrl,location.href,pending.signal)}
     finally{signal?.removeEventListener('abort',stop);if(cancelPending===stop)cancelPending=undefined}
     if(signal?.aborted||closed)throw abortError();
    }
    return await new Promise<Blob|undefined>((resolve,reject)=>{
    const first=!worker;
    const active=worker??=new Worker(workerUrl,{type:'module'});
    const id=++counter;
    let settled=false;
    const finish=(error?:unknown,blob?:Blob,keep=false)=>{
     if(settled)return;settled=true;signal?.removeEventListener('abort',onAbort);
     active.onmessage=null;active.onerror=null;active.onmessageerror=null;cancelPending=undefined;
     if(!keep)release();if(error)reject(error);else resolve(blob);
    };
    const onAbort=()=>finish(abortError());
    cancelPending=onAbort;signal?.addEventListener('abort',onAbort,{once:true});
    active.onmessage=(e:MessageEvent<Result>)=>{
     const m=e.data;if(m?.id!==id)return;
     if(signal?.aborted){onAbort();return}
     if(m.kind==='error'){finish(m.budget?new NativeSplitPartBudgetError():Error(m.message),undefined,m.budget);return}
     if(kind==='validate'&&m.kind==='ready'){finish(undefined,undefined,true);return}
     if(kind!=='part'||m.kind!=='result'||!(m.bytes instanceof Uint8Array)||!m.bytes.byteLength||m.bytes.byteLength>maxPartBytes){finish(Error('Đoạn PDF trả về không hợp lệ.'));return}
     finish(undefined,new Blob([m.bytes],{type:'application/pdf'}),true);
    };
    active.onerror=()=>finish(Error('Trình xử lý PDF gốc đã dừng. Các đoạn đã lưu vẫn còn.'));
    active.onmessageerror=()=>finish(Error('Không đọc được kết quả tách PDF.'));
    if(signal?.aborted){onAbort();return}
    try{active.postMessage({kind,id,source:first?file:undefined,constrained,indices,maxPartBytes})}catch(e){finish(e)}
   })}finally{busy=false}
 }
 return {
  async validate(signal?:AbortSignal){await request('validate',[],signal)},
  async part(indices:number[],signal?:AbortSignal){const result=await request('part',indices,signal);if(!result)throw Error('Thiếu đoạn PDF.');return result},
  close(){closed=true;cancelPending?.();release()}
 }
}
