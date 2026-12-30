import {PDFDocument,StandardFonts} from 'pdf-lib';
import {openPdf,extractPdfText,renderPageCanvas} from '../src/pdf-render.ts';
import {makeSearchablePdf} from '../src/pdf-searchable.ts';
const status=document.querySelector('#status')!;
const assert=(value:unknown,message:string)=>{if(!value)throw Error(message)};
async function main(){
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
 const canvas=document.createElement('canvas');canvas.width=600;canvas.height=210;const ctx=canvas.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,600,210);ctx.fillStyle='#000';ctx.font='bold 45px Arial';ctx.fillText('HEPI SCAN',45,105);const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('png')),'image/png'));
 const image=await pdf.embedPng(await blob.arrayBuffer());for(let i=0;i<100;i++){const page=pdf.addPage([200,70]);if(i<26)page.drawImage(image,{x:0,y:0,width:200,height:70});else page.drawText('Native page '+i,{x:20,y:35,font,size:13})}canvas.width=canvas.height=1;
 const bytes=await pdf.save(),orig=bytes.slice(),batches:number[]=[],progress:number[]=[];
 const tracked:HTMLCanvasElement[]=[];const create=document.createElement.bind(document);document.createElement=((tag:string,options?:ElementCreationOptions)=>{const item=create(tag,options);if(tag==='canvas')tracked.push(item as HTMLCanvasElement);return item}) as typeof document.createElement;
 const result=await makeSearchablePdf(bytes,{hasPrivacyMasks:false,language:'eng',batchSize:25,onBatch:b=>batches.push(b.done),onProgress:(done,total)=>{assert(total===100,'progress total');progress.push(done);status.textContent='Processed '+done+'/100'}});
 document.createElement=create;const released=tracked.filter(c=>c.width===1&&c.height===1).length;assert(released>=26,'per-page canvases released '+released);
 assert(result.ocrPages.length===26,'OCR 26 pages '+JSON.stringify(result));assert(result.skippedPages.length===74,'skip native pages');assert(result.failedPages.length===0,'no failures');assert(batches.join(',')==='0,25','two real OCR batches '+batches);assert(progress.at(-1)===100&&progress.every((v,i)=>i===0||v>=progress[i-1]),'monotonic real total progress');assert(bytes.every((v,i)=>v===orig[i]),'input unchanged');
 const original=await openPdf(bytes),out=await openPdf(result.bytes);assert(out.numPages===100,'page count');const text=await extractPdfText(out);assert((text.match(/HEPI SCAN/g)||[]).length===26,'searchable words');
 for(const index of [0,25,26,99]){const a=await renderPageCanvas(original,index,{scale:1}),b=await renderPageCanvas(out,index,{scale:1});const pa=a.canvas.getContext('2d')!.getImageData(0,0,a.canvas.width,a.canvas.height).data,pb=b.canvas.getContext('2d')!.getImageData(0,0,b.canvas.width,b.canvas.height).data;assert(pa.length===pb.length&&pa.every((x,i)=>x===pb[i]),'visible pixels equal '+index);a.canvas.width=a.canvas.height=b.canvas.width=b.canvas.height=1}
 await original.destroy();await out.destroy();status.textContent=JSON.stringify({status:'PASS',ocrPages:result.ocrPages.length,nativeSkipped:result.skippedPages.length,failed:result.failedPages.length,batches,progressFinal:progress.at(-1),pages:100,pixelsUnchanged:true,sourceUnchanged:true,canvasReleaseCount:released});document.documentElement.dataset.qa='pass'
}
main().catch(error=>{status.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)})
