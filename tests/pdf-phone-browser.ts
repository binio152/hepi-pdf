import {PDFDocument,StandardFonts,degrees} from 'pdf-lib';
import {openPdf} from '../src/pdf-render.ts';
import {detectPhoneNumbers,type PhoneCandidate} from '../src/pdf-phone-detect.ts';
const status=document.querySelector('#status')!;
const assert=(condition:unknown,message:string)=>{if(!condition)throw Error(message)};
async function main(){
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
 const p0=pdf.addPage([600,800]),prefix='Phone: ',number='0912 345 678',size=20,x=55,y=700;
 p0.drawText(prefix+number,{x,y,font,size});
 p0.drawText('CCCD: 0912345678',{x:55,y:640,font,size});
 p0.drawText('Date: 03-07-2025-123',{x:55,y:595,font,size});
 const p1=pdf.addPage([600,800]);p1.setCropBox(40,60,500,650);p1.setRotation(degrees(90));
 const num2='+84 24 1234 5678';p1.drawText(num2,{x:100,y:500,font,size});
 const p2=pdf.addPage([600,800]);const parts=['0912','345','678'];let dx=60;
 for(const part of parts){p2.drawText(part,{x:dx,y:640,font,size});dx+=font.widthOfTextAtSize(part,size)+5}
 p2.drawText('0912',{x:60,y:500,font,size});p2.drawText('345678',{x:60,y:460,font,size});
 p2.drawText('098123456789',{x:60,y:400,font,size});
 const p3=pdf.addPage([600,800]);p3.drawText('ID 0912345678; 098123456789; 03/07/2025',{x:45,y:700,font,size});
 const scan=document.createElement('canvas');scan.width=1200;scan.height=400;const ctx=scan.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,400);ctx.fillStyle='#000';ctx.font='bold 65px Arial,sans-serif';ctx.fillText('Lien he: 0987 654 321',65,175);
 const blob=await new Promise<Blob>((resolve,reject)=>scan.toBlob(b=>b?resolve(b):reject(Error('image')),'image/png'));
 const image=await pdf.embedPng(await blob.arrayBuffer());pdf.addPage([600,200]).drawImage(image,{x:0,y:0,width:600,height:200});
 const bytes=await pdf.save(),doc=await openPdf(bytes);
 const native=await detectPhoneNumbers(doc,{rotationByPage:{1:90}});
 assert(native.candidates.length===3,'native count: '+JSON.stringify(native.candidates));
 assert(native.candidates.every(c=>c.source==='text'&&!/\d{7}/.test(c.label)),'native masked only');
 assert(native.skippedScanPages.includes(4),'scan page omitted warning');
 async function covers(candidate:PhoneCandidate,pageIndex:number,startX:number,startY:number,word:string,extraRotation=0){
  const page=await doc.getPage(pageIndex+1),viewport=page.getViewport({scale:1,rotation:(page.rotate+extraRotation)%360});
  const width=font.widthOfTextAtSize(word,size);
  const corners=[[startX,startY-1],[startX+width,startY-1],[startX,startY+size*.72],[startX+width,startY+size*.72]].map(([x,y])=>viewport.convertToViewportPoint(x,y));
  const xs=corners.map(c=>c[0]/viewport.width),ys=corners.map(c=>c[1]/viewport.height);
  const eps=.008;
  assert(candidate.x<=Math.min(...xs)+eps&&candidate.y<=Math.min(...ys)+eps&&candidate.x+candidate.width>=Math.max(...xs)-eps&&candidate.y+candidate.height>=Math.max(...ys)-eps,'not covering true digit bounds: '+JSON.stringify({candidate,xs,ys}));
  assert(candidate.width<.8&&candidate.height<.8,'implausibly large candidate');
 }
 await covers(native.candidates.find(c=>c.pageIndex===0)!,0,x+font.widthOfTextAtSize(prefix,size),y,number);
 await covers(native.candidates.find(c=>c.pageIndex===1)!,1,100,500,num2,90);
 assert(native.candidates.some(c=>c.pageIndex===2),'split run missed');
 assert(!native.candidates.some(c=>c.pageIndex===3),'false positive ID/date');
 const ocr=await detectPhoneNumbers(doc,{pages:[4],scanImages:true});
 assert(ocr.scannedPages.includes(4),'OCR page not processed: '+JSON.stringify(ocr.warnings));
 const found=ocr.candidates.find(c=>c.source==='ocr'&&c.label.endsWith('321'));
 assert(found,'OCR number absent: '+JSON.stringify(ocr.candidates));
 const rect=found!;assert(rect.x>.15&&rect.x<.55&&rect.y>.1&&rect.y<.6&&rect.width>.2&&rect.width<.8,'OCR box geometry '+JSON.stringify(rect));
 const controller=new AbortController();controller.abort();let cancelled=false;try{await detectPhoneNumbers(doc,{signal:controller.signal})}catch(e){cancelled=e instanceof DOMException&&e.name==='AbortError'}assert(cancelled,'abort');
 await doc.destroy();
 const result={status:'PASS',nativeCount:native.candidates.length,native:native.candidates,skipped:native.skippedScanPages,ocrCount:ocr.candidates.length,ocr:ocr.candidates,scanned:ocr.scannedPages,abort:cancelled};
 status.textContent=JSON.stringify(result,null,2);document.documentElement.dataset.qa='pass';
}
main().catch(error=>{status.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)});
