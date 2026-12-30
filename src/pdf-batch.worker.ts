import {runPdfWorkflow} from './pdf-workflow.ts';
import {validateBatch,withinOutputBudget,type BatchRequest,type BatchMessage} from './pdf-batch.ts';
import fontUrl from './assets/NotoSans-Regular.ttf?url';
const scope=self as unknown as {onmessage:(e:MessageEvent<BatchRequest>)=>void;postMessage:(m:BatchMessage,transfer?:Transferable[])=>void};
scope.onmessage=async e=>{
 try{
  const {file,recipe,remainingOutput}=e.data;validateBatch([file]);
  const fontBytes=recipe.watermark||recipe.numbers?await fetch(fontUrl).then(r=>{if(!r.ok)throw Error('Không thể tải phông.');return r.arrayBuffer()}):undefined;
  const result=await runPdfWorkflow(await file.arrayBuffer(),recipe,{fontBytes,onProgress:(done,total)=>scope.postMessage({kind:'progress',done,total})});
  if(!withinOutputBudget(result.outputBytes,remainingOutput))throw Error('Kết quả vượt giới hạn 100 MiB của lô. Hãy chia thành các lô nhỏ hơn.');
  scope.postMessage({kind:'success',result},[result.bytes.buffer as ArrayBuffer]);
 }catch(e){scope.postMessage({kind:'error',message:e instanceof Error?e.message:'Không thể xử lý PDF.'})}
};
