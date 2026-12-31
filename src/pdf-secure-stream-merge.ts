/** A minimal PDF writer for verified, image-only secure stages. The output
 * contains newly constructed page objects and the sanitized JPEGs only.
 * Each stage is loaded once; file-backed output is never accumulated in RAM. */
import {checkAbort} from './pdf-render-math.ts';
import {packetSize,validateReviewedRaster,STAGE_MAX_PAGES,type ReviewedChunkInput} from './pdf-redact-stages.ts';
import {defaultSink,type ExportSink} from './pdf-large-export.ts';
import type {DeviceBudget} from './pdf-large-plan.ts';
const MiB=1024*1024,MAX=2*1024*MiB;
type StreamOptions={device:DeviceBudget;signal?:AbortSignal;onProgress?:(done:number,total:number)=>void;sinkFactory?:(expected:number)=>Promise<ExportSink>};
export async function streamSecureMerge<T>(chunks:readonly ReviewedChunkInput<T>[],pageCount:number,options:StreamOptions){
 const signal=options.signal,totalBytes=packetSize(chunks);
 if(!Number.isSafeInteger(pageCount)||pageCount<1||pageCount>STAGE_MAX_PAGES||!totalBytes||totalBytes+pageCount*1024+65536>MAX)throw Error('Bản ghép vượt giới hạn 2 GiB; tải từng phần đã xác minh.');
 let cursor=0;for(const chunk of chunks){if(chunk.range.start!==cursor||chunk.range.end<=cursor||chunk.range.end>pageCount||chunk.pages.length!==chunk.range.end-cursor)throw Error('Thiếu hoặc sai thứ tự đoạn đã xử lý.');cursor=chunk.range.end}if(cursor!==pageCount)throw Error('Chưa xử lý đủ các trang.');
 const writer=await openSecureStreamWriter<T>(pageCount,totalBytes+pageCount*1024+65536,options);
 try{for(const [i,chunk] of chunks.entries()){await writer.append(chunk);options.onProgress?.(i+1,chunks.length)}return await writer.finish()}
 finally{await writer.abort()}
}
/** Open once; append each committed range immediately, in order. The sink
 * remains incomplete until the final page count and xref have been written. */
export async function openSecureStreamWriter<T>(pageCount:number,expected:number,options:StreamOptions){
 const signal=options.signal;
 if(!Number.isSafeInteger(pageCount)||pageCount<1||pageCount>STAGE_MAX_PAGES||expected<=0||expected>MAX)throw Error('Kế hoạch ghép PDF không hợp lệ.');
 checkAbort(signal);
 const sink=await (options.sinkFactory?options.sinkFactory(expected):defaultSink(expected,options.device,crypto.randomUUID()));
 let finished=false,aborted=false,offset=0,index=0;
 const offsets:number[]=[0],encoder=new TextEncoder();
 async function write(bytes:Uint8Array){checkAbort(signal);if(offset+bytes.byteLength>MAX)throw Error('Bản ghép vượt giới hạn 2 GiB.');await sink.write(bytes as Uint8Array<ArrayBuffer>);offset+=bytes.byteLength;checkAbort(signal)}
 async function ascii(s:string){await write(encoder.encode(s))}
 async function object(id:number,body:string){offsets[id]=offset;await ascii(id+' 0 obj\n'+body+'\nendobj\n')}
 const dim=(n:number)=>{if(!Number.isFinite(n)||n<=0||n>1000000)throw Error('Kích thước trang không hợp lệ.');return n.toFixed(6).replace(/0+$/,'').replace(/\.$/,'')};
 try{
  await ascii('%PDF-1.4\n');await write(new Uint8Array([37,226,227,207,211,10]));
  await object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  await object(2,'<< /Type /Pages /Count '+pageCount+' /Kids ['+Array.from({length:pageCount},(_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
 }catch(e){await sink.abort();throw e}
 async function append(chunk:ReviewedChunkInput<T>){
   if(finished||aborted||chunk.range.start!==index||chunk.range.end<=index||chunk.range.end>pageCount||chunk.pages.length!==chunk.range.end-index)throw Error('Thiếu hoặc sai thứ tự đoạn đã xử lý.');
   checkAbort(signal);const blob='blob'in chunk?chunk.blob:await chunk.readBlob();
   if(blob.size!==('blob'in chunk?chunk.blob.size:chunk.size))throw Error('Dung lượng đoạn đã xử lý không khớp.');
   await validateReviewedRaster(blob,chunk.range.end-chunk.range.start,signal,async(image,w,h,info)=>{
    const page=3+index++*3,im=page+1,content=page+2,width=dim(w),height=dim(h);
    await object(page,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+width+' '+height+'] /Resources << /XObject << /Im0 '+im+' 0 R >> >> /Contents '+content+' 0 R >>');
    offsets[im]=offset;await ascii(im+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+info.pixelWidth+' /Height '+info.pixelHeight+' /ColorSpace '+info.colorSpace+' /BitsPerComponent '+info.bits+' /Filter /DCTDecode /Length '+image.byteLength+' >>\nstream\n');
    await write(image);await ascii('\nendstream\nendobj\n');
    const body='q\n'+width+' 0 0 '+height+' 0 0 cm\n/Im0 Do\nQ\n';
    await object(content,'<< /Length '+encoder.encode(body).byteLength+' >>\nstream\n'+body+'endstream');
   });
 }
 async function finish(){
  if(finished||aborted)throw Error('Tệp xuất đã đóng.');
  if(index!==pageCount)throw Error('Số trang ghép không khớp.');
  const xref=offset,size=3+pageCount*3;
  if(offsets.length!==size||offsets.slice(1).some(n=>!n))throw Error('Bảng đối tượng PDF không hợp lệ.');
  await ascii('xref\n0 '+size+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+size+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  const result=await sink.finish('application/pdf');finished=true;
  if(signal?.aborted){await result.dispose();checkAbort(signal)}
  return result;
 }
 async function abort(){if(!finished&&!aborted){aborted=true;await sink.abort()}}
 return {append,finish,abort};
}
