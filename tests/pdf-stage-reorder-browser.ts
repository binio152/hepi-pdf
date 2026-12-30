import {PDFDocument} from 'pdf-lib';
import {assemblePdf} from '../src/pdf-engine.ts';
import {openPdf,renderPageCanvas} from '../src/pdf-render.ts';
import {processLargePart,type LargeSettings} from '../src/pdf-large-process.ts';
import {canReuseRawDraftPages} from '../src/pdf-workspace-tools.ts';
const status=document.querySelector('#status')!;
function assert(value:unknown,message:string):asserts value{if(!value)throw Error(message)}
const names=['ALPHA','BRAVO','CHARLIE','DELTA'];
const colors=['#D03030','#30B030','#3030D0','#D0A030'];
const logicalOrder=[3,1,3,0],expected=logicalOrder.map(i=>names[i]);
const settings:LargeSettings={kind:'ocr-txt',language:'eng',enhance:'none',quality:'medium',format:'jpeg',maxPixels:4_500_000,maxPartBytes:24*1024*1024};
async function main(){
 const started=performance.now(),pdf=await PDFDocument.create();
 for(const [i,name] of names.entries()){
  const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=360;
  const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,360);
  ctx.fillStyle=colors[i];ctx.fillRect(80,80,100,100);
  ctx.fillStyle='#000';ctx.font='bold 92px Arial,sans-serif';ctx.fillText('PAGE '+name,230,215);
  const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('synthetic PNG failed')),'image/png'));
  const image=await pdf.embedPng(await png.arrayBuffer());pdf.addPage([600,180]).drawImage(image,{x:0,y:0,width:600,height:180});
  canvas.width=canvas.height=1;
 }
 const bytes=await pdf.save(),before=bytes.slice(),source={bytes};
 const plan=logicalOrder.map(index=>({source,index,rotation:0,overlays:[]}));
 assert(!canReuseRawDraftPages(plan),'reordered duplicate must use materialized stage');
 const materialized=await assemblePdf(plan.map(p=>({bytes:p.source.bytes,pageIndex:p.index}))),logical=plan.map((_,i)=>i);
 const donor=await openPdf(materialized),ocrProgress:number[]=[],rasterProgress:number[]=[];
 let text='',raster:Blob;
 try{
  status.textContent='OCR: '+logical.length+' logical scan pages';
  text=await (await processLargePart(donor,logical,settings,undefined,(done,total)=>{assert(total===4,'OCR total');ocrProgress.push(done);status.textContent='OCR '+done+'/'+total})).text();
  const actual=Array.from(text.matchAll(/PAGE\s+(ALPHA|BRAVO|CHARLIE|DELTA)/gi),m=>m[1].toUpperCase());
  assert(JSON.stringify(actual)===JSON.stringify(expected),'OCR text order mismatch: '+JSON.stringify({actual,text}));
  status.textContent='Raster compression: '+logical.length+' logical scan pages';
  raster=await processLargePart(donor,logical,{...settings,kind:'raster-pdf'},undefined,(done,total)=>{assert(total===4,'raster total');rasterProgress.push(done)});
 }finally{await donor.destroy()}
 assert(ocrProgress.at(-1)===4&&rasterProgress.at(-1)===4,'complete progress');
 const compressed=await openPdf(await raster.arrayBuffer()),markers:string[]=[];
 try{
  assert(compressed.numPages===logical.length,'duplicate was lost during raster compression');
  for(let i=0;i<compressed.numPages;i++){
   const {canvas}=await renderPageCanvas(compressed,i,{scale:1});
   try{
    const p=canvas.getContext('2d')!.getImageData(Math.round(canvas.width*130/1200),Math.round(canvas.height*130/360),1,1).data;
    const rgb=colors[logicalOrder[i]].slice(1).match(/../g)!.map(x=>parseInt(x,16));
    assert(rgb.every((n,c)=>Math.abs(n-p[c])<30),'raster page marker mismatch '+i+' '+Array.from(p));
    markers.push(names[logicalOrder[i]]);
   }finally{canvas.width=canvas.height=1}
  }
  // Independent recognition of compressed raster pages: verify text survived
  // compression and the same duplicate/reordered pages remain readable.
  status.textContent='Checking compressed raster content with OCR';
  const rasterText=await (await processLargePart(compressed,logical,settings)).text();
  const rasterNames=Array.from(rasterText.matchAll(/PAGE\s+(ALPHA|BRAVO|CHARLIE|DELTA)/gi),m=>m[1].toUpperCase());
  assert(JSON.stringify(rasterNames)===JSON.stringify(expected),'raster OCR order mismatch: '+JSON.stringify({rasterNames,rasterText}));
 }finally{await compressed.destroy()}
 assert(before.length===bytes.length&&before.every((b,i)=>b===bytes[i]),'source changed');
 status.textContent=JSON.stringify({status:'PASS',expected,ocrText:text,ocrProgress,rasterProgress,rasterPageMarkers:markers,pages:logical.length,sourceUnchanged:true,elapsedMs:Math.round(performance.now()-started)},null,2);
 document.documentElement.dataset.qa='pass';
}
main().catch(error=>{status.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)});
