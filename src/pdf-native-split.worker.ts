import {openNativeSplit} from './pdf-native-split.ts';
import {NativeSplitPartBudgetError} from './pdf-native-split-policy.ts';
type Request={kind:'part'|'validate';id:number;source?:Blob;constrained:boolean;indices:number[];maxPartBytes:number};
let session:Awaited<ReturnType<typeof openNativeSplit>>|undefined,busy=false;
self.onmessage=async(e:MessageEvent<Request>)=>{
 const req=e.data;
 if(!req||!['part','validate'].includes(req.kind)||busy)return;
 busy=true;
 try{
  if(!session){if(!(req.source instanceof Blob))throw Error('Thiếu PDF nguồn.');session=await openNativeSplit(req.source,req.constrained)}
  else if(req.source)throw Error('PDF nguồn đã được thiết lập.');
  if(req.kind==='validate'){self.postMessage({id:req.id,kind:'ready'});return}
  const bytes=await session.part(req.indices,req.maxPartBytes);
  self.postMessage({id:req.id,kind:'result',bytes},{transfer:[bytes.buffer as ArrayBuffer]});
 }catch(error){self.postMessage({id:req.id,kind:'error',budget:error instanceof NativeSplitPartBudgetError,message:error instanceof Error?error.message:'Không thể tách PDF.'})}
 finally{busy=false}
}
