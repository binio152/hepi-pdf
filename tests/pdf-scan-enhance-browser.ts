import {PDFDocument} from 'pdf-lib';
import {ocrLocalImage,ocrPdfWordLines,ocrPdfText} from '../src/pdf-ocr.ts';
import {enhanceOcrCanvas} from '../src/pdf-scan-enhance.ts';
import {imageForPdf,inspectPhoto} from '../src/pdf-photo.ts';
import {openPdf,renderPdfPage,extractPdfText} from '../src/pdf-render.ts';
import {makeSearchablePdf} from '../src/pdf-searchable.ts';
const assert=(v:unknown,m:string)=>{if(!v)throw Error(m)};
const status=document.querySelector('#status')!;
const getBlob=(canvas:HTMLCanvasElement,type='image/png')=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(Error('blob')),type,.96));
async function main(){
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=450;const ctx=canvas.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,450);ctx.fillStyle='#000';ctx.font='bold 62px Arial,sans-serif';ctx.fillText('HELLO HEPI PDF',55,120);ctx.fillText('Xin chào Việt Nam',55,245);ctx.fillText('Tài liệu học tập',55,365);
 // Low-contrast photographed print: broad uneven illumination, tint, and
 // deterministic mild scanner noise. Not a handwriting fixture.
 const pixels=ctx.getImageData(0,0,1200,450);
 for(let y=0,i=0;y<450;y++)for(let x=0;x<1200;x++,i+=4){
  const shade=112+60*x/1200+12*Math.sin(y/130)+3*Math.sin(x*2+y*3);
  const ink=(255-pixels.data[i])/255;
  pixels.data[i]=shade-24*ink+7;pixels.data[i+1]=shade-24*ink;pixels.data[i+2]=shade-24*ink-5;
 }
 ctx.putImageData(pixels,0,0);const before=ctx.getImageData(0,0,1200,450).data;
 const clone=document.createElement('canvas');clone.width=1200;clone.height=450;clone.getContext('2d')!.drawImage(canvas,0,0);enhanceOcrCanvas(clone,'contrast');
 const contrast=clone.getContext('2d')!.getImageData(0,0,1200,450).data;
 assert(contrast.some((v,i)=>i%4!==3&&v!==before[i]),'contrast changed');
 assert(clone.width===canvas.width&&clone.height===canvas.height,'geometry same');
 status.textContent='OCR original';
 const raw=await ocrLocalImage(canvas,{language:'eng+vie'});
 status.textContent='OCR contrast';
 const improved=await ocrLocalImage(canvas,{language:'eng+vie',enhance:'contrast'});
 const after=ctx.getImageData(0,0,1200,450).data;
 assert(after.every((v,i)=>v===before[i]),'caller canvas untouched');
 assert(improved.includes('HEPI PDF'),'enhanced English result: '+improved);
 const pdf=await PDFDocument.create(),image=await pdf.embedPng(await(await getBlob(canvas)).arrayBuffer());
 pdf.addPage([600,225]).drawImage(image,{x:0,y:0,width:600,height:225});
 const bytes=await pdf.save(),source=new Uint8Array(bytes),doc=await openPdf(bytes);
 let wordBoxes=0;
 await ocrPdfWordLines(doc,{pages:[0],language:'eng+vie',enhance:'contrast',onPage:(_,lines)=>{for(const line of lines)for(const box of line){assert(box.x>=0&&box.y>=0&&box.x+box.width<=1.001&&box.y+box.height<=1.001,'normalized geometry');wordBoxes++}}});
 assert(wordBoxes>5,'enhanced boxes');
 const enhancedText=await ocrPdfText(doc,{language:'eng+vie',enhance:'contrast'});
 assert(enhancedText.includes('HEPI PDF'),'PDF text');
 const view=document.createElement('canvas');await renderPdfPage(doc,0,view,{scale:1.5});const originalPixels=view.getContext('2d')!.getImageData(0,0,view.width,view.height).data;
 const searchable=await makeSearchablePdf(bytes,{hasPrivacyMasks:false,enhance:'contrast',language:'eng+vie'}),out=await openPdf(searchable.bytes);
 await renderPdfPage(out,0,view,{scale:1.5});const outputPixels=view.getContext('2d')!.getImageData(0,0,view.width,view.height).data;
 assert(originalPixels.every((v,i)=>v===outputPixels[i]),'searchable visible pixels identical');
 const searchableText=await extractPdfText(out);assert(searchableText.includes('HEPI PDF'),'searchable text');
 assert(bytes.every((v,i)=>v===source[i]),'source bytes identical');
 await out.destroy();await doc.destroy();
 // Actual JPEG bytes with EXIF orientation 6 inserted; red left/blue right
 // should decode upright to red top/blue bottom. Ordinary JPEG pass-through.
 const photo=document.createElement('canvas');photo.width=120;photo.height=60;const pc=photo.getContext('2d')!;
 pc.fillStyle='#f00';pc.fillRect(0,0,60,60);pc.fillStyle='#00f';pc.fillRect(60,0,60,60);
 const jpeg=new Uint8Array(await(await getBlob(photo,'image/jpeg')).arrayBuffer());
 const ordinary=await imageForPdf(jpeg,'image/jpeg');assert(!ordinary.reencoded&&ordinary.bytes===jpeg,'ordinary JPEG bytes preserved');
 const app1=new Uint8Array([0xff,0xe1,0,34,69,120,105,102,0,0,0x49,0x49,42,0,8,0,0,0,1,0,0x12,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]);
 const oriented=new Uint8Array(jpeg.length+app1.length);oriented.set(jpeg.subarray(0,2));oriented.set(app1,2);oriented.set(jpeg.subarray(2),2+app1.length);
 assert(inspectPhoto(oriented,'image/jpeg').orientation===6,'input EXIF orientation');
 const fixed=await imageForPdf(oriented,'image/jpeg');const info=inspectPhoto(fixed.bytes,'image/jpeg');
 assert(fixed.reencoded&&info.width===60&&info.height===120&&info.orientation===1,'corrected dimensions and orientation '+JSON.stringify(info));
 const bitmap=await createImageBitmap(new Blob([new Uint8Array(fixed.bytes)],{type:'image/jpeg'}));photo.width=bitmap.width;photo.height=bitmap.height;pc.drawImage(bitmap,0,0);bitmap.close();
 const top=pc.getImageData(30,15,1,1).data,bottom=pc.getImageData(30,105,1,1).data;
 assert(top[0]>200&&top[2]<30&&bottom[2]>200&&bottom[0]<30,'orientation colour bands');
 status.textContent=JSON.stringify({status:'PASS',originalOcr:raw,enhancedOcr:improved,pdfText:enhancedText,searchableText,wordBoxes,pixelDifferences:0,sourceCanvasUnchanged:true,sourcePdfUnchanged:true,jpegNormalPreserved:true,exifResult:info},null,2);document.documentElement.dataset.qa='pass';
}
main().catch(e=>{status.textContent=String(e?.stack??e);document.documentElement.dataset.qa='fail';console.error(e)});
