import {PDFDocument,StandardFonts} from 'pdf-lib';
import {openPdf,renderPdfPage,extractPdfText} from '../src/pdf-render.ts';
import {ocrPdfText} from '../src/pdf-ocr.ts';
const assert=(value:unknown,message:string)=>{if(!value)throw Error(message)};
const el=document.querySelector('#status')!;
const canvas=document.querySelector<HTMLCanvasElement>('#view')!;
const round=(n:number)=>Math.round(n*10)/10;
async function time<T>(fn:()=>Promise<T>){const start=performance.now();const value=await fn();return {value,ms:round(performance.now()-start)}}
async function createSynthetic(){
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
 for(let n=1;n<=500;n++){const page=pdf.addPage([612,792]);page.drawText('SYNTHETIC PAGE '+n,{x:45,y:745,size:16,font});
  for(let row=0;row<18;row++)page.drawText('Synthetic local benchmark line '+(row+1)+' on page '+n+'. No private data.',{x:45,y:710-row*30,size:11,font})}
 return pdf.save();
}
async function scanPdf(){
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=340;
 const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,340);ctx.fillStyle='#000';ctx.font='bold 62px Arial,sans-serif';ctx.fillText('HELLO HEPI PDF',55,125);ctx.fillText('Xin chào Việt Nam',55,240);
 const blob=await new Promise<Blob>((r,j)=>canvas.toBlob(v=>v?r(v):j(Error('image')),'image/png'));
 const source=await PDFDocument.create();const image=await source.embedPng(await blob.arrayBuffer());
 source.addPage([600,170]).drawImage(image,{x:0,y:0,width:600,height:170});canvas.width=canvas.height=1;
 return source.save();
}
async function main(){
 const fixture=await time(createSynthetic),bytes=fixture.value,inputSize=bytes.byteLength;
 el.textContent='500 pages made; measuring lazy open';
 const opened=await time(()=>openPdf(bytes)),doc=opened.value;assert(doc.numPages===500,'500 page count');assert(bytes.byteLength===inputSize,'bytes transferred');
 const first=await time(()=>renderPdfPage(doc,0,canvas,{scale:2,maxWidth:780,maxHeight:1600,maxPixels:1_500_000}));
 const last=await time(()=>renderPdfPage(doc,499,canvas,{scale:2,maxWidth:780,maxHeight:1600,maxPixels:1_500_000}));
 const extracted=await time(()=>extractPdfText(doc));assert(extracted.value.includes('SYNTHETIC PAGE 500')&&extracted.value.includes('SYNTHETIC PAGE 1'),'text bounds');
 const pageCount=(extracted.value.match(/SYNTHETIC PAGE \d+/g)||[]).length;assert(pageCount===500,'text pages');
 await doc.destroy();canvas.width=canvas.height=1;
 const vector={pageCount,inputBytes:inputSize,fixtureGenerationMs:fixture.ms,openMs:opened.ms,firstPageMs:first.ms,lastPageMs:last.ms,textExtractionMs:extracted.ms,textChars:extracted.value.length,canvas:[first.value.width,first.value.height],canvasRGBABytes:first.value.width*first.value.height*4};
 console.info('QA_OCR_START');el.textContent='500-page PDF pass; one independent scanned page OCR only';
 const scanned=await openPdf(await scanPdf());
 const cold=await time(()=>ocrPdfText(scanned,{language:'eng+vie'}));
 const cached=await time(()=>ocrPdfText(scanned,{language:'eng+vie'}));
 await scanned.destroy();
 assert(cold.value.includes('HELLO HEPI PDF')&&cold.value.includes('Việt Nam'),'single page OCR');
 el.textContent=JSON.stringify({status:'PASS',vector,onePageOcr:{coldMs:cold.ms,cachedMs:cached.ms,text:cold.value}},null,2);document.documentElement.dataset.qa='pass';
}
main().catch(error=>{el.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)});
