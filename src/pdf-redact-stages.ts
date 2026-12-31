/** Validate reviewed image-only PDF chunks. No original PDF objects may enter
 * the final merge; local storage references are loaded one at a time. */
import {checkAbort} from './pdf-render-math.ts';
export const STAGE_MAX_BYTES=150*1024*1024,STAGE_MAX_PAGES=1500;
export type StageRange={start:number;end:number}; // zero-based, end exclusive
export type ReviewedChunk<T>={range:StageRange;pages:readonly T[];blob:Blob};
export type ReviewedChunkRef<T>={range:StageRange;pages:readonly T[];size:number;readBlob:()=>Promise<Blob>};
export type ReviewedChunkInput<T>=ReviewedChunk<T>|ReviewedChunkRef<T>;
const chunkSize=<T>(chunk:ReviewedChunkInput<T>)=>'blob'in chunk?chunk.blob.size:chunk.size;
export function stageRanges(pageCount:number,stageSize:number):StageRange[]{
 if(!Number.isInteger(pageCount)||pageCount<1||pageCount>STAGE_MAX_PAGES||![1,2,5,10,20,25,50].includes(stageSize))throw Error('Số trang hoặc cỡ lô không hợp lệ.');
 return Array.from({length:Math.ceil(pageCount/stageSize)},(_,i)=>({start:i*stageSize,end:Math.min(pageCount,(i+1)*stageSize)}));
}
/** Only a fully reviewed final output for the exact immutable page array
 * can be used as the next draft. Selecting a page alone keeps this identity. */
export function reviewedFinalCurrent<T>(reviewedPages:readonly T[]|null,pages:readonly T[],hasJob:boolean,orderValid:boolean,incomplete:boolean){
 return reviewedPages===pages&&(!hasJob||orderValid&&!incomplete)
}
export function chunkCurrent<T>(chunk:ReviewedChunkInput<T>,pages:readonly T[]){return chunk.pages.length===chunk.range.end-chunk.range.start&&chunk.pages.every((page,i)=>pages[chunk.range.start+i]===page)}
export function packetSize<T>(chunks:readonly ReviewedChunkInput<T>[]){return chunks.reduce((n,c)=>n+chunkSize(c),0)}
export async function mergeReviewedChunks<T>(chunks:readonly ReviewedChunkInput<T>[],pageCount:number,options:{signal?:AbortSignal;maxBytes?:number;onProgress?:(done:number,total:number)=>void}={}){
 const budget=Math.max(1,Math.min(STAGE_MAX_BYTES,options.maxBytes??STAGE_MAX_BYTES));
 checkAbort(options.signal);
 if(!chunks.length||!Number.isInteger(pageCount)||pageCount<1||pageCount>STAGE_MAX_PAGES||packetSize(chunks)>budget)throw Error('Tổng bản đã che vượt giới hạn bộ nhớ hoặc chưa có dữ liệu.');
 // Exact contiguous coverage required, no duplicates, gaps or partial merge.
 let cursor=0;
 for(const chunk of chunks){if(chunk.range.start!==cursor||chunk.range.end<=cursor||chunk.range.end>pageCount||chunk.pages.length!==chunk.range.end-cursor||!chunkSize(chunk))throw Error('Thiếu hoặc sai thứ tự đoạn đã xử lý.');cursor=chunk.range.end}
 if(cursor!==pageCount)throw Error('Chưa xử lý đủ các trang.');
 const {PDFDocument}=await import('pdf-lib');
 const out=await PDFDocument.create({updateMetadata:false});
 for(const [i,chunk] of chunks.entries()){
  checkAbort(options.signal);
  // Load one generated raster chunk per loop; do not retain all input
  // ArrayBuffers, and never load original PDF data in the final merger.
  const blob='blob'in chunk?chunk.blob:await chunk.readBlob();
  if(blob.size!==chunkSize(chunk))throw Error('Dung lượng đoạn đã xử lý không khớp.');
  await validateReviewedRaster(blob,chunk.range.end-chunk.range.start,options.signal,async(image,width,height)=>{
   const jpeg=await out.embedJpg(image);out.addPage([width,height]).drawImage(jpeg,{x:0,y:0,width,height});await jpeg.embed();
  })
  options.onProgress?.(i+1,chunks.length);
 }
 checkAbort(options.signal);
 const bytes=await out.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
 checkAbort(options.signal);
 if(bytes.byteLength>budget)throw Error('Bản ghép vượt ngân sách bộ nhớ. Hãy tải từng đoạn.');
 return bytes;
}

/** Parse one internally generated stage to reject source/text/object-bearing PDFs. */
export async function validateReviewedRaster(blob:Blob,pageCount:number,signal?:AbortSignal,visit?:(image:Uint8Array,width:number,height:number,info:{pixelWidth:number;pixelHeight:number;colorSpace:string;bits:number})=>Promise<void>){
 checkAbort(signal);if(!blob.size||blob.size>STAGE_MAX_BYTES)throw Error('Đoạn ảnh vượt giới hạn bộ nhớ.');
 const {PDFDocument,PDFName,PDFDict,PDFStream,PDFRawStream,PDFArray,PDFRef,PDFObject,decodePDFRawStream}=await import('pdf-lib');
  const src=await PDFDocument.load(await blob.arrayBuffer(),{updateMetadata:false});
  if(src.getPageCount()!==pageCount)throw Error('Số trang đoạn đã xử lý không khớp.');
  // Defense in depth: only fresh single-image pages produced by our
  // rasterizer, no text/vector ops, annotations, forms or metadata.
  const key=(n:string)=>PDFName.of(n);
  const allowedKeys=(dict:import('pdf-lib').PDFDict,allowed:string[])=>dict.keys().every(k=>allowed.includes(k.toString().slice(1)));
  if(src.context.trailerInfo.Info||src.context.trailerInfo.Encrypt||src.context.trailerInfo.ID||!allowedKeys(src.catalog,['Type','Pages']))throw Error('Đoạn tạm không phải bản ảnh đã che an toàn.');
  // Reject unreferenced objects (including source attachments and text that
  // would otherwise not show visually) outside the generated page graph.
  const visited=new Set<string>(),walk=(value:import('pdf-lib').PDFObject)=>{
   if(value instanceof PDFRef){const id=value.toString();if(visited.has(id))return;visited.add(id);const next=src.context.lookup(value);if(!next)throw Error('Đoạn tạm có tham chiếu không hợp lệ.');walk(next)}
   else if(value instanceof PDFArray){for(let i=0;i<value.size();i++)walk(value.get(i))}
   else if(value instanceof PDFStream)walk(value.dict);
   else if(value instanceof PDFDict){
    if(value.get(key('Type'))?.toString()==='/Pages'&&!allowedKeys(value,['Type','Kids','Count','Parent']))throw Error('Đoạn tạm chứa dữ liệu ngoài ảnh đã che.');
    for(const [,item] of value.entries())walk(item)
   }
  };
  if(!src.context.trailerInfo.Root)throw Error('Đoạn tạm thiếu danh mục.');
  walk(src.context.trailerInfo.Root);
  if(src.context.enumerateIndirectObjects().some(([ref])=>!visited.has(ref.toString())))throw Error('Đoạn tạm chứa đối tượng ẩn ngoài ảnh đã che.');
  for(const page of src.getPages()){
   const resources=page.node.Resources(),fonts=resources?.lookupMaybe(key('Font'),PDFDict),objects=resources?.lookupMaybe(key('XObject'),PDFDict),states=resources?.lookupMaybe(key('ExtGState'),PDFDict),contents=page.node.Contents();
   if(!allowedKeys(page.node,['Type','Parent','Resources','MediaBox','Annots','Contents'])||!resources||!allowedKeys(resources,['Font','XObject','ExtGState'])||page.node.Annots()?.size()||fonts?.keys().length||states?.keys().length||!objects||objects.keys().length!==1||!contents)throw Error('Đoạn tạm chứa đối tượng ngoài ảnh đã che.');
   const imageName=objects.keys()[0],image=objects.lookupMaybe(imageName,PDFStream);
   if(!(image instanceof PDFRawStream)||image.dict.get(key('Subtype'))?.toString()!=='/Image'||image.dict.get(key('Filter'))?.toString()!=='/DCTDecode'||!allowedKeys(image.dict,['Type','Subtype','BitsPerComponent','Width','Height','ColorSpace','Filter','Length']))throw Error('Đoạn tạm không chứa ảnh JPEG đã che hợp lệ.');
   const streams=contents instanceof PDFArray?Array.from({length:contents.size()},(_,index)=>contents.lookup(index)):[contents];
   if(streams.length!==1||!(streams[0] instanceof PDFRawStream)||!allowedKeys(streams[0].dict,['Filter','Length']))throw Error('Đoạn tạm có nội dung trang không hợp lệ.');
   const str=new TextDecoder().decode(decodePDFRawStream(streams[0]).decode()).trim();
   const lines=str.split(/\r?\n/).map(line=>line.trim()),numeric=/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
   const transforms=lines.slice(1,-2);
   if(lines[0]!=='q'||lines.at(-1)!=='Q'||lines.at(-2)!==imageName.toString()+' Do'||transforms.length!==4||transforms.some(line=>{const parts=line.split(/\s+/);return parts.length!==7||parts[6]!=='cm'||parts.slice(0,6).some(n=>!numeric.test(n))}))throw Error('Đoạn tạm chứa lệnh ngoài việc vẽ ảnh.');
   // Re-embed just the already sanitized JPEG bytes, not source page
   // objects or even the temporary chunk's PDF page dictionaries.
   // This does not rerender or recompress the reviewed stage.
   const {width,height}=page.getSize();
   if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||page.node.Annots()?.size())throw Error('Kích thước trang ảnh đã che không hợp lệ.');
   if(visit){
    const pixelWidth=Number(image.dict.get(key('Width'))?.toString()),pixelHeight=Number(image.dict.get(key('Height'))?.toString()),bits=Number(image.dict.get(key('BitsPerComponent'))?.toString()),colorSpace=image.dict.get(key('ColorSpace'))?.toString()??'';
    if(!Number.isSafeInteger(pixelWidth)||!Number.isSafeInteger(pixelHeight)||pixelWidth<=0||pixelHeight<=0||bits!==8||!['/DeviceRGB','/DeviceGray'].includes(colorSpace))throw Error('Thông số ảnh JPEG không hỗ trợ ghép an toàn.');
    await visit(image.getContents(),width,height,{pixelWidth,pixelHeight,bits,colorSpace});
   }
   checkAbort(signal);
  }
}
