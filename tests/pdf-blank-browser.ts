import {PDFDocument,StandardFonts,rgb,degrees} from 'pdf-lib';
import {openPdf} from '../src/pdf-render.ts';
import {detectBlankPages} from '../src/pdf-blank-pages.ts';
const status=document.querySelector('#status')!;
const assert=(condition:unknown,message:string)=>{if(!condition)throw Error(message)};
async function main(){
 const pdf=await PDFDocument.create();
 const font=await pdf.embedFont(StandardFonts.Helvetica);
 pdf.addPage([600,800]); // 0 completely white
 pdf.addPage([600,800]).drawText('Hepi PDF',{font,size:24,x:40,y:700});
 pdf.addPage([600,800]).drawRectangle({x:40,y:50,width:2,height:3,color:rgb(0,0,0)});
 pdf.addPage([600,800]).drawRectangle({x:80,y:80,width:80,height:1,color:rgb(.97,.97,.97)});
 const cropped=pdf.addPage([600,800]);cropped.setCropBox(100,100,400,600);cropped.setRotation(degrees(90));cropped.drawRectangle({x:20,y:20,width:20,height:20,color:rgb(0,0,0)}); // outside crop, candidate
 const rotated=pdf.addPage([600,800]);rotated.setCropBox(100,100,400,600);rotated.setRotation(degrees(90));rotated.drawRectangle({x:180,y:180,width:40,height:1,color:rgb(.97,.97,.97)});
 const scan=document.createElement('canvas');scan.width=400;scan.height=600;const ctx=scan.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,400,600);
 // A simulated low contrast paper texture, intentionally not confidently blank.
 ctx.fillStyle='#fcfcfc';for(let y=0;y<600;y+=6)for(let x=0;x<400;x+=6)ctx.fillRect(x,y,2,2);
 async function embedCanvas(){const blob=await new Promise<Blob>((resolve,reject)=>scan.toBlob(b=>b?resolve(b):reject(Error('PNG'))));return pdf.embedPng(await blob.arrayBuffer())}
 let image=await embedCanvas();pdf.addPage([600,800]).drawImage(image,{x:0,y:0,width:600,height:800});
 ctx.fillStyle='#fff';ctx.fillRect(0,0,400,600);image=await embedCanvas();pdf.addPage([600,800]).drawImage(image,{x:0,y:0,width:600,height:800});
 pdf.addPage([600,800]).drawText('Hidden white text',{font,size:20,x:40,y:700,color:rgb(1,1,1)});
 const bytes=await pdf.save();const original=new Uint8Array(bytes),doc=await openPdf(bytes);
 const progress:number[]=[];
 const start=performance.now();const result=await detectBlankPages(doc,{rotationByPage:{4:90,5:270},onProgress:(done)=>progress.push(done)});
 const elapsedMs=performance.now()-start;
 assert(JSON.stringify(result.candidates.map(c=>c.pageIndex))==='[0,4,7]',JSON.stringify(result));
 assert(result.checkedPages===9&&result.unreadablePages.length===0,'all pages checked');
 assert(progress.join(',')==='1,2,3,4,5,6,7,8,9','progress');
 assert(bytes.every((x,i)=>x===original[i]),'original intact');
 const selected=await detectBlankPages(doc,{pages:[7,0,7,8]});assert(selected.candidates.map(c=>c.pageIndex).join(',')==='7,0','selected and dedupe');
 const controller=new AbortController();let aborted=false;try{await detectBlankPages(doc,{signal:controller.signal,onProgress:()=>controller.abort()})}catch(error){aborted=error instanceof DOMException&&error.name==='AbortError'}assert(aborted,'cancel');
 await doc.destroy();
 const big=await PDFDocument.create();for(let i=0;i<501;i++)big.addPage([200,280]);
 const largeBytes=await big.save(),large=await openPdf(largeBytes);
 let capped=false;try{await detectBlankPages(large)}catch(error){capped=String(error).includes('500')}assert(capped,'page cap');
 const t=performance.now(),largeResult=await detectBlankPages(large,{pages:Array.from({length:500},(_,i)=>i)});
 const largeElapsedMs=performance.now()-t;assert(largeResult.candidates.length===500,'500 page range');
 await large.destroy();
 status.textContent=JSON.stringify({status:'PASS',candidates:result.candidates,checked:result.checkedPages,elapsedMs,largeElapsedMs,largePages:largeResult.checkedPages,largeBytes:largeBytes.length,originalBytes:bytes.length,cancel:aborted,cap:capped,excluded:['native text','small dark mark','faint line','rotated faint line','scan texture','invisible native text']},null,2);
 document.documentElement.dataset.qa='pass';
}
main().catch(error=>{status.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)});
