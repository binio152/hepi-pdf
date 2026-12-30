import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {openPdf,renderPageCanvas} from '../src/pdf-render.ts';
import {renderReviewedStagePages,exportRedactedPdf} from '../src/pdf-redact.ts';
import {stageRanges,mergeReviewedChunks,type ReviewedChunk} from '../src/pdf-redact-stages.ts';
const status=document.querySelector('#status')!;
const assert=(v:unknown,m:string)=>{if(!v)throw Error(m)};
async function main(){
 const count=251,pdf=await PDFDocument.create();pdf.setTitle('sensitive source title');const font=await pdf.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<count;i++){const p=pdf.addPage([100,100]);p.drawRectangle({x:0,y:0,width:100,height:100,color:rgb(.95,.95,.95)});p.drawText('secret '+i,{x:15,y:60,font,size:10});p.drawRectangle({x:5,y:5,width:8,height:8,color:rgb(i%2,0,1-i%2)})}
 const original=await pdf.save(),doc=await openPdf(original),ranges=stageRanges(count,25),chunks:ReviewedChunk<number>[]=[];
 let normalReject=false;try{await exportRedactedPdf(original,[])}catch{normalReject=true}assert(normalReject,'ordinary secure export must reject empty masks');
 for(const r of ranges){
  const indices=Array.from({length:r.end-r.start},(_,i)=>r.start+i);
  // First and last chunks have reviewed masks, all other explicitly reviewed
  // chunks have no mask. Every page must still be freshly rasterized.
  const masks=r.start===0||r.end===count?[{page:0,x:.12,y:.28,width:.64,height:.20,color:'#000000' as const}]:[];
  const bytes=await renderReviewedStagePages(indices.map(index=>({doc,index,rotation:0})),masks,{scale:1});
  chunks.push({range:r,pages:indices,blob:new Blob([new Uint8Array(bytes)],{type:'application/pdf'})});
 }
 const merged=await mergeReviewedChunks(chunks,count),output=await openPdf(merged),meta=await PDFDocument.load(merged,{updateMetadata:false});
 assert(output.numPages===count,'incorrect final count');assert(!meta.getTitle(),'source metadata retained');
 for(const index of [0,25,125,250]){
  const page=await output.getPage(index+1);assert((await page.getTextContent()).items.length===0,'extractable text in stage '+index);
  const {canvas}=await renderPageCanvas(output,index,{scale:1});const ctx=canvas.getContext('2d')!;
  const color=ctx.getImageData(9,91,1,1).data;assert(index%2?color[0]>220&&color[2]<40:color[2]>220&&color[0]<40,'page order/pixel issue '+index);
  if(index===0||index===250){const color=ctx.getImageData(40,38,1,1).data;assert(color[0]<20&&color[1]<20&&color[2]<20,'mask not black '+index)}
  canvas.width=canvas.height=1;
 }
 assert(doc.numPages===count&&((await (await doc.getPage(1)).getTextContent()).items.length>0),'original source destroyed/modified');
 await output.destroy();await doc.destroy();
 status.textContent=JSON.stringify({status:'PASS',count,chunks:chunks.length,outputBytes:merged.byteLength,metadataRemoved:true,sampleTextCount:0,maskPixels:true,sourceUnchanged:true});
 document.documentElement.dataset.qa='pass';
}
main().catch(e=>{status.textContent=String(e?.stack??e);document.documentElement.dataset.qa='fail';console.error(e)});
