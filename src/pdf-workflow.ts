/** Confirmed multi-step local PDF workflow. One load, one final save. This
 * deliberately excludes OCR, rasterization, form filling and secure redaction.
 * Crop is a visible-page change, not deletion; structure optimization is a
 * lossless object-stream rewrite, not a promise of smaller output. */
import {degrees} from 'pdf-lib';
import {PdfEngineError,loadPdfDocument,addWatermarkToDocument,addPageNumbersToDocument,type PdfBytes,type WatermarkOptions,type PageNumberOptions} from './pdf-engine.ts';
import {assertPdfModifiable,cropDocumentPages} from './pdf-common.ts';
import {checkAbort} from './pdf-render-math.ts';
export type PageScope='all'|number[];
export type WorkflowStep='rotate'|'crop'|'watermark'|'numbers'|'optimize';
export type PdfWorkflowRecipe={
 rotate?:{angle:90|180|270;pages:PageScope};
 crop?:{left:number;top:number;right:number;bottom:number;pages:PageScope};
 watermark?:WatermarkOptions;
 numbers?:PageNumberOptions;
 optimize?:boolean;
};
export type WorkflowOptions={fontBytes?:PdfBytes;signal?:AbortSignal;onProgress?:(done:number,total:number,step:WorkflowStep)=>void};
export type WorkflowResult={bytes:Uint8Array;steps:WorkflowStep[];originalBytes:number;outputBytes:number;pageCount:number};
export const WORKFLOW_ORDER:readonly WorkflowStep[]=['rotate','crop','watermark','numbers','optimize'];
const fail=(message:string):never=>{throw new PdfEngineError('invalid_workflow',message)};
function object(value:unknown,keys:string[],label:string){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))fail(label+' không hợp lệ.');
}
function scope(value:PageScope,count:number):number[]{
 if(value==='all')return Array.from({length:count},(_,i)=>i);
 if(!Array.isArray(value)||!value.length||value.length>count||new Set(value).size!==value.length||value.some(page=>!Number.isInteger(page)||page<0||page>=count))return fail('Phạm vi trang không hợp lệ hoặc có trang lặp.');
 return [...value];
}
function optionalNumber(value:unknown,min:number,max:number,label:string,integer=false){
 if(value!==undefined&&(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value))))fail(label+' không hợp lệ.');
}
function optionalText(value:unknown,max:number,label:string){
 if(value!==undefined&&(typeof value!=='string'||value.length>max||/[\r\n\u0000]/.test(value)))fail(label+' không hợp lệ.');
}
function optionalColor(value:unknown){
 if(value!==undefined&&(typeof value!=='string'||!/^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(value)))fail('Màu không hợp lệ.');
}
function validate(recipe:PdfWorkflowRecipe,count:number){
 object(recipe,[...WORKFLOW_ORDER],'Quy trình');
 const steps:WorkflowStep[]=[],selected:{rotate?:number[];crop?:number[]}={};
 if(recipe.rotate!==undefined){
  object(recipe.rotate,['angle','pages'],'Xoay trang');
  if(![90,180,270].includes(recipe.rotate.angle))fail('Góc xoay cần 90°, 180° hoặc 270°.');
  selected.rotate=scope(recipe.rotate.pages,count);steps.push('rotate');
 }
 if(recipe.crop!==undefined){
  object(recipe.crop,['left','top','right','bottom','pages'],'Cắt lề');
  const {left,top,right,bottom}=recipe.crop;
  if(![left,top,right,bottom].every(v=>Number.isFinite(v)&&v>=0&&v<1)||left+right>=1||top+bottom>=1)fail('Lề cắt không hợp lệ.');
  selected.crop=scope(recipe.crop.pages,count);steps.push('crop');
 }
 if(recipe.watermark!==undefined){
  object(recipe.watermark,['text','size','color','opacity','angle','fontBytes'],'Dấu nước');
  optionalText(recipe.watermark.text,200,'Nội dung dấu nước');
  if(typeof recipe.watermark.text!=='string'||!recipe.watermark.text.trim())fail('Cần nội dung dấu nước.');
  optionalNumber(recipe.watermark.size,1,300,'Cỡ chữ');optionalNumber(recipe.watermark.opacity,0,1,'Độ trong suốt');optionalNumber(recipe.watermark.angle,-360,360,'Góc dấu nước');optionalColor(recipe.watermark.color);
  steps.push('watermark');
 }
 if(recipe.numbers!==undefined){
  object(recipe.numbers,['start','position','size','color','margin','prefix','suffix','fontBytes'],'Đánh số trang');
  const {position,start,size,margin,prefix,suffix,color}=recipe.numbers;
  if(position!==undefined&&!['top-left','top-center','top-right','bottom-left','bottom-center','bottom-right'].includes(position))fail('Vị trí số trang không hợp lệ.');
  optionalNumber(start,0,1_000_000,'Số bắt đầu',true);optionalNumber(size,1,100,'Cỡ chữ');optionalNumber(margin,0,200,'Lề');optionalText(prefix,100,'Tiền tố');optionalText(suffix,100,'Hậu tố');optionalColor(color);
  steps.push('numbers');
 }
 if(recipe.optimize!==undefined&&typeof recipe.optimize!=='boolean')fail('Cấu hình tối ưu không hợp lệ.');
 if(recipe.optimize)steps.push('optimize');
 if(!steps.length)fail('Hãy chọn ít nhất một thao tác.');
 return{steps,selected};
}
function rotation(value:number){return ((value%360)+360)%360}
/** Yield between stages so the UI can paint progress/cancel even during a
 * predominantly synchronous PDF operation. PDF-lib serialization itself is
 * not cancellable; we discard it if the signal changes before return. */
async function stageBoundary(signal?:AbortSignal){checkAbort(signal);await new Promise<void>(resolve=>setTimeout(resolve,0));checkAbort(signal)}
export async function runPdfWorkflow(input:PdfBytes,recipe:PdfWorkflowRecipe,options:WorkflowOptions={}):Promise<WorkflowResult>{
 checkAbort(options.signal);const originalBytes=input.byteLength,doc=await loadPdfDocument(input);checkAbort(options.signal);
 const {steps,selected}=validate(recipe,doc.getPageCount());
 assertPdfModifiable(doc); // rejects signed/certified or XFA before any edit
 let done=0,changed=false;
 const completed=async(step:WorkflowStep)=>{
  options.onProgress?.(++done,steps.length,step);await stageBoundary(options.signal);
 };
 for(const step of steps){
  checkAbort(options.signal);
  if(step==='rotate'){
   for(const index of selected.rotate!){checkAbort(options.signal);const page=doc.getPage(index),angle=page.getRotation().angle;
    page.setRotation(degrees(rotation((angle%90===0?angle:0)+recipe.rotate!.angle)));
   }
   changed=true;await completed(step);
  }else if(step==='crop'){
   const {left,top,right,bottom}=recipe.crop!;
   changed=cropDocumentPages(doc,selected.crop!.map(page=>({page,left,top,right,bottom})))||changed;
   await completed(step);
  }else if(step==='watermark'){
   await addWatermarkToDocument(doc,{...recipe.watermark!,fontBytes:recipe.watermark!.fontBytes??options.fontBytes},options.signal);
   changed=true;await completed(step);
  }else if(step==='numbers'){
   await addPageNumbersToDocument(doc,{...recipe.numbers!,fontBytes:recipe.numbers!.fontBytes??options.fontBytes},options.signal);
   changed=true;await completed(step);
  }
  // Optimize is represented by the single final save using object streams,
  // never a second parse/save or lossy raster pass.
 }
 checkAbort(options.signal);
 if(!changed&&!recipe.optimize){const bytes=input instanceof Uint8Array?new Uint8Array(input):new Uint8Array(input.slice(0));return {bytes,steps,originalBytes,outputBytes:bytes.byteLength,pageCount:doc.getPageCount()}}
 const bytes=await doc.save({useObjectStreams:recipe.optimize===true,addDefaultPage:false,updateFieldAppearances:false});
 checkAbort(options.signal);
 if(recipe.optimize)await completed('optimize');
 // An optimize-only recipe should never enlarge an otherwise unchanged PDF.
 const finalBytes=!changed&&recipe.optimize&&bytes.byteLength>=originalBytes?(input instanceof Uint8Array?input:new Uint8Array(input)):bytes;
 return {bytes:finalBytes,steps,originalBytes,outputBytes:finalBytes.byteLength,pageCount:doc.getPageCount()};
}
