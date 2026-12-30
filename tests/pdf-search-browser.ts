import {PDFDocument,degrees} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontUrl from '../src/assets/NotoSans-Regular.ttf?url';
import {openPdf,renderPdfPage,extractPdfText} from '../src/pdf-render.ts';
import {searchPdfText} from '../src/pdf-search.ts';
import {makeSearchablePdf} from '../src/pdf-searchable.ts';
const status=document.querySelector('#status')!;
const assert=(condition:unknown,message:string)=>{if(!condition)throw Error(message)};
async function main(){
 const fontBytes=new Uint8Array(await (await fetch(fontUrl)).arrayBuffer());
 const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);const font=await pdf.embedFont(fontBytes,{subset:true});
 const first=pdf.addPage([600,700]);
 first.drawText('Hepi Việt Nam',{x:55,y:630,size:24,font});first.drawText('HEPI VIỆT NAM',{x:55,y:580,size:24,font});
 const split1='Hepi',split2=' PDF',width=font.widthOfTextAtSize(split1,24);
 first.drawText(split1,{x:55,y:530,size:24,font});first.drawText(split2,{x:55+width,y:530,size:24,font});
 const rotated=pdf.addPage([600,800]);rotated.setCropBox(40,60,500,650);rotated.setRotation(degrees(90));rotated.drawText('ROTATED MATCH',{x:100,y:500,size:23,font});
 // Draw one synthetic scanned image in both normal and cropped/rotated pages.
 const scan=document.createElement('canvas');scan.width=1200;scan.height=360;const ctx=scan.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,360);ctx.fillStyle='#000';ctx.font='bold 64px Arial,sans-serif';ctx.fillText('HELLO HEPI PDF',55,125);ctx.fillText('Xin chào Việt Nam',55,240);
 const blob=await new Promise<Blob>((resolve,reject)=>scan.toBlob(value=>value?resolve(value):reject(Error('canvas')),'image/png'));
 const image=await pdf.embedPng(await blob.arrayBuffer());
 pdf.addPage([600,180]).drawImage(image,{x:0,y:0,width:600,height:180});
 const scanRot=pdf.addPage([300,640]);scanRot.setCropBox(20,20,260,600);scanRot.setRotation(degrees(90));
 scanRot.drawImage(image,{x:240,y:20,width:600,height:180,rotate:degrees(90)});
 const original=await pdf.save(),originalSize=original.byteLength,doc=await openPdf(original);
 const matches=await searchPdfText(doc,'hepi viet nam',{accentInsensitive:true});
 assert(matches.matches.length===2,'accent-insensitive results '+JSON.stringify(matches));
 assert(matches.matches.every(m=>m.pageIndex===0&&m.width>0&&m.height>0),'native boxes');
 assert(matches.scannedPages.includes(2)&&matches.scannedPages.includes(3),'scan warning');
 const accented=await searchPdfText(doc,'HEPI VIỆT NAM');assert(accented.matches.length===2,'accented case insensitive');
 const wrong=await searchPdfText(doc,'hepi viet nam');assert(wrong.matches.length===0,'accent-sensitive search');
 const split=await searchPdfText(doc,'hepi pdf');assert(split.matches.length===1,'same-line styled runs');
 const capped=await searchPdfText(doc,'hepi',{maxResults:1});assert(capped.matches.length===1&&capped.truncated,'result cap');
 const rot=await searchPdfText(doc,'rotated match',{rotationByPage:{1:90}});assert(rot.matches.length===1&&rot.matches[0].pageIndex===1,'cropped rotated search');
 const ctrl=new AbortController();ctrl.abort();let aborted=false;try{await searchPdfText(doc,'hepi',{signal:ctrl.signal})}catch(error){aborted=error instanceof DOMException&&error.name==='AbortError'}assert(aborted,'search cancel');
 const canvas=document.createElement('canvas');
 async function pixels(pdfDoc:typeof doc,index:number){await renderPdfPage(pdfDoc,index,canvas,{scale:1.5,maxPixels:2_000_000});return {width:canvas.width,height:canvas.height,data:canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data}}
 const before=[await pixels(doc,2),await pixels(doc,3)];
 console.info('QA_OCR_START');status.textContent='Native search pass, creating OCR layer';
 let guarded=false;try{await makeSearchablePdf(original,{hasPrivacyMasks:true,pages:[2]})}catch{guarded=true}assert(guarded,'privacy mask guard');
 const result=await makeSearchablePdf(original,{hasPrivacyMasks:false,pages:[0,2,3],language:'eng+vie',fontBytes});
 assert(result.skippedPages.includes(0)&&result.ocrPages.includes(2)&&result.ocrPages.includes(3),'page selection and native skip: '+JSON.stringify({ocr:result.ocrPages,skip:result.skippedPages,fail:result.failedPages}));
 assert(original.byteLength===originalSize&&result.wordCount>0,'original bytes intact');
 const searchable=await openPdf(result.bytes);assert(searchable.numPages===4,'preserved page count');
 const after=[await pixels(searchable,2),await pixels(searchable,3)];
 let differences=0;
 for(let i=0;i<before.length;i++){assert(before[i].width===after[i].width&&before[i].height===after[i].height,'page dimensions');for(let j=0;j<before[i].data.length;j++)if(before[i].data[j]!==after[i].data[j])differences++}
 assert(differences===0,'invisible text affected visible pixels: '+differences);
 const text=await extractPdfText(searchable);assert(text.includes('HELLO HEPI PDF')&&text.includes('Xin chào Việt Nam'),'OCR text extraction: '+text);
 const newSearch=await searchPdfText(searchable,'xin chao viet nam',{accentInsensitive:true});assert(newSearch.matches.some(m=>m.pageIndex===2)&&newSearch.matches.some(m=>m.pageIndex===3),'searchable OCR rotated/native pages '+JSON.stringify(newSearch.matches));
 const summary={status:'PASS',nativeMatches:matches.matches.length,splitMatches:split.matches.length,rotationBox:rot.matches[0],scanWarning:matches.scannedPages,truncated:capped.truncated,ocrPages:result.ocrPages,skippedPages:result.skippedPages,words:result.wordCount,pixelDifferences:differences,originalBytes:result.originalBytes,outputBytes:result.outputBytes,ocrTextMatches:newSearch.matches.map(m=>({pageIndex:m.pageIndex,label:m.label})),privacyGuard:guarded};
 await searchable.destroy();await doc.destroy();canvas.width=canvas.height=1;
 status.textContent=JSON.stringify(summary,null,2);document.documentElement.dataset.qa='pass';
}
main().catch(error=>{status.textContent=String(error?.stack??error);document.documentElement.dataset.qa='fail';console.error(error)});
