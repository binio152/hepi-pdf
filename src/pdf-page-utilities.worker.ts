import {inspectPageUtilityInputs,runPageUtilities,PAGE_UTILITY_INPUT_LIMIT,PAGE_UTILITY_LAYOUT_INPUT_LIMIT,type PageUtilityOptions,type UtilityInputInfo,type UtilityResult} from './pdf-page-utilities.ts';
export type PageUtilityRequest={kind:'inspect';files:File[]}|{kind:'run';files:File[];options:PageUtilityOptions};
export type PageUtilityMessage={kind:'inspected';infos:UtilityInputInfo[]}|{kind:'result';results:UtilityResult[]}|{kind:'progress';done:number;total:number}|{kind:'error';message:string;code?:string};
const send=(message:PageUtilityMessage,transfer:Transferable[]=[])=>self.postMessage(message,{transfer});
self.onmessage=async(event:MessageEvent<PageUtilityRequest>)=>{
 try{
  const request=event.data;if(!request||!['inspect','run'].includes(request.kind)||!Array.isArray(request.files)||request.files.length<1||request.files.length>2)throw Error('Chọn một hoặc hai PDF hợp lệ.');
  const layout=request.kind==='run'&&['normalize','margins','nup','booklet'].includes(request.options?.tool);
  const max=layout?PAGE_UTILITY_LAYOUT_INPUT_LIMIT:PAGE_UTILITY_INPUT_LIMIT;
  let total=0;
  for(const file of request.files){if(!(file instanceof File)||file.size<=0||!(/\.pdf$/i.test(file.name)||file.type==='application/pdf'))throw Error('Chỉ chọn PDF không rỗng.');total+=file.size;if(total>max)throw Error('Tổng dung lượng vượt '+(max/1024**2)+' MiB.');}
  const inputs=[];for(const file of request.files)inputs.push({name:file.name,bytes:new Uint8Array(await file.arrayBuffer())});
  if(request.kind==='inspect'){send({kind:'inspected',infos:await inspectPageUtilityInputs(inputs)});return}
  const results=await runPageUtilities(inputs,request.options,(done,total)=>send({kind:'progress',done,total}));
  send({kind:'result',results},results.map(r=>r.bytes.buffer as ArrayBuffer));
 }catch(error){send({kind:'error',message:error instanceof Error?error.message:'Không thể xử lý PDF.',...(typeof (error as {code?:unknown})?.code==='string'?{code:(error as {code:string}).code}:{})})}
};
