import {Zip,ZipPassThrough,Unzip,UnzipPassThrough} from 'fflate';
import {withVerifiedExportParts,type JobManifest,type LocalJobStore} from './pdf-local-jobs.ts';
import {partFilename,type LargeKind,type DeviceBudget} from './pdf-large-plan.ts';

const MiB=1024*1024,CHUNK=1024*1024,EXPORT_DIR='hepi-pdf-large-exports-v1';
const MAX_TEXT_BYTES=512*MiB;
const MAX_ZIP_BYTES=2*1024*MiB; // Classic ZIP, safely below signed/4GB boundaries.
const EXPORT_TTL=24*60*60*1000;
const exportId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const scopedExport=/^export-([0-9a-f-]{36})-(\d+)-([0-9a-f-]{36})\.bin$/;
const legacyExport=/^export-(\d+)-[0-9a-f-]+\.bin$/;
const exportLock=(filename:string)=>EXPORT_DIR+':'+filename;
export type ExportCleanup={removed:number;deferred:number;failed:number};
/** Acquire before opening a temp file; keep this lease through the download.
 * A second tab's cleanup can never remove a leased streaming/reading file. */
async function acquireExportLease(filename:string):Promise<()=>void>{
 if(typeof navigator==='undefined'||!navigator.locks?.request)throw Error('Trình duyệt không hỗ trợ khóa tệp xuất cục bộ.');
 let release=()=>{},resolveReady=()=>{},rejectReady:(e:unknown)=>void=()=>{};
 const ready=new Promise<void>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});
 const held=new Promise<void>(resolve=>{release=resolve});
 void navigator.locks.request(exportLock(filename),{mode:'exclusive',ifAvailable:true},async lock=>{
  if(!lock){rejectReady(Error('Tệp xuất đang được sử dụng.'));return}
  resolveReady();await held
 }).catch(rejectReady);
 await ready;return release
}
/** Only a known, explicitly discarded generic job can remove fresh temporary
 * outputs. Routine cleanup is expired-only. Leased files are left intact, even
 * if old, so an active export/download in another tab is never interrupted. */
export async function cleanupLargeExportTemps(jobId?:string,now=Date.now()):Promise<ExportCleanup>{
 const result:ExportCleanup={removed:0,deferred:0,failed:0};
 if(jobId!==undefined&&!exportId.test(jobId))throw Error('Mã tiến trình không hợp lệ.');
 if(typeof navigator==='undefined'||!navigator.storage?.getDirectory)return result;
 try{
  const root=await navigator.storage.getDirectory();let dir:FileSystemDirectoryHandle;
  try{dir=await root.getDirectoryHandle(EXPORT_DIR)}catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')return result;throw e}
  const listing=dir as FileSystemDirectoryHandle&{keys?:()=>AsyncIterableIterator<string>};
  if(!listing.keys||!navigator.locks?.request){result.failed++;return result}
  for await(const filename of listing.keys()){
   const scoped=scopedExport.exec(filename),legacy=legacyExport.exec(filename);
   if(scoped&&(!exportId.test(scoped[1])||!exportId.test(scoped[3])))continue;
   const age=now-Number(scoped?.[2]??legacy?.[1]??NaN),expired=Number.isFinite(age)&&age>EXPORT_TTL;
   if(jobId!==undefined?scoped?.[1]!==jobId:!expired)continue;
   await navigator.locks.request(exportLock(filename),{mode:'exclusive',ifAvailable:true},async lock=>{
    if(!lock){result.deferred++;return}
    try{await dir.removeEntry(filename);result.removed++}
    catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))result.failed++}
   })
  }
 }catch{result.failed++}
 return result
}

type ExportMode='auto'|'archive';
type ExportFormat='text'|'pdf'|'zip';
export type LargeDownload={blob:Blob;name:string;format:ExportFormat;dispose:()=>Promise<void>;combinedPdfFallback?:boolean;temporaryFile?:boolean};
export type ExportSink={write(bytes:Uint8Array<ArrayBuffer>):Promise<void>;writeSmallBlob?:(blob:Blob)=>Promise<void>;finish(type:string):Promise<{blob:Blob;dispose:()=>Promise<void>;temporaryFile?:boolean}>;abort():Promise<void>};
type ExportOptions={signal?:AbortSignal;device:DeviceBudget;mode?:ExportMode;onProgress?:(parts:number,total:number)=>void;sinkFactory?:(expectedBytes:number,device:DeviceBudget)=>Promise<ExportSink>};
const cancelled=()=>new DOMException('Đã tạm dừng.','AbortError');
function check(signal?:AbortSignal){if(signal?.aborted)throw cancelled()}
export async function readLargePartForDownload(store:LocalJobStore,m:JobManifest,index:number,signal?:AbortSignal){check(signal);const blob=await store.getPart(m,index);check(signal);return blob}
function pages(m:JobManifest){return m.units.reduce((n,u)=>n+u.length,0)}
function sum(m:JobManifest){return m.parts.reduce((n,p)=>n+p.size,0)}
function supported(m:JobManifest){return ['ocr-txt','native-txt','raster-pdf','pdf-images','native-split'].includes(m.kind)&&m.parts.length===m.units.length&&m.parts.length>0}
const constrained=(d:DeviceBudget)=>d.mobile||((d.memory??8)<=4);
const memBudget=(d:DeviceBudget)=>(constrained(d)?16:40)*MiB;
export function canMergeLargeRaster(m:JobManifest,d:DeviceBudget){
 // pdf-lib retains all copied pages: byte size alone is not sufficient.
 // Limit both source-size and page count conservatively; ZIP always available.
 return m.kind==='raster-pdf'&&supported(m)&&sum(m)<=(constrained(d)?12:32)*MiB&&pages(m)<=(constrained(d)?500:900)
}
function boundedMemorySink(expected:number,device:DeviceBudget):ExportSink{
 const limit=memBudget(device);if(expected>limit)throw Error('Trình duyệt không có kho đĩa tạm OPFS đủ an toàn cho một tệp lớn. Các phần đã lưu vẫn còn; hãy tải từng phần hoặc dùng trình duyệt hỗ trợ OPFS.');
 let parts:BlobPart[]=[],total=0,done=false;
 return {async write(bytes){if(done)throw Error('Tệp xuất đã đóng.');total+=bytes.byteLength;if(total>limit)throw Error('Tệp xuất vượt ngân sách bộ nhớ. Các phần đã lưu vẫn còn.');parts.push(bytes.slice())},
 async finish(type){done=true;const blob=new Blob(parts,{type});parts=[];return{blob,dispose:async()=>{}}},async abort(){done=true;parts=[]}}
}
export async function defaultSink(expected:number,device:DeviceBudget,jobId:string):Promise<ExportSink>{
 // OPFS data is local only. Use unique temp paths; do not persist source,
 // job plans or raw OCR intermediary buffers in the export directory.
 if(typeof navigator!=='undefined'&&navigator.storage?.getDirectory&&typeof navigator.locks?.request==='function'){
  try{
   const estimate=await navigator.storage.estimate?.();
   if(estimate?.quota!==undefined&&estimate.usage!==undefined&&estimate.quota-estimate.usage<expected+MiB)throw new DOMException('Không đủ dung lượng đĩa tạm để tạo tệp tổng. Các phần đã lưu vẫn còn.','QuotaExceededError');
   const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle(EXPORT_DIR,{create:true});
   // Cleanup from previous closed/crashed tabs is expired-only, and leased
   // files are never removed by background housekeeping.
   await cleanupLargeExportTemps();
   const name='export-'+jobId+'-'+Date.now()+'-'+crypto.randomUUID()+'.bin',release=await acquireExportLease(name);
   let removed=false;
   const remove=async()=>{if(removed)return;removed=true;try{await dir.removeEntry(name)}catch{/* absent/locked; later cleanup can retry */}finally{release()}};
   let h:FileSystemFileHandle,stream:FileSystemWritableFileStream;
   try{h=await dir.getFileHandle(name,{create:true});stream=await h.createWritable()}catch(e){await remove();throw e}
   let closed=false;
   return {
    async write(bytes){if(closed)throw Error('Tệp xuất đã đóng.');await stream.write(bytes)},
    async writeSmallBlob(blob){if(closed||blob.size>4*MiB+2)throw Error('Khối xuất không hợp lệ.');await stream.write(blob)},
    async finish(type){await stream.close();closed=true;try{const file=await h.getFile();return {blob:file.slice(0,file.size,type),dispose:remove,temporaryFile:true}}catch(e){await remove();throw e}},
    async abort(){if(!closed)try{await stream.abort()}catch{}closed=true;await remove()}
   }
  }catch(e){
   // Do not pretend a full disk can safely be replaced with RAM. Only the
   // explicitly bounded small fallback is permitted.
   if(expected>memBudget(device))throw e
  }
 }
 return boundedMemorySink(expected,device)
}
async function* readChunks(blob:Blob,signal?:AbortSignal){
 for(let offset=0;offset<blob.size;offset+=CHUNK){check(signal);yield new Uint8Array(await blob.slice(offset,offset+CHUNK).arrayBuffer())}
}
async function writeBlob(sink:ExportSink,blob:Blob,signal?:AbortSignal){for await(const chunk of readChunks(blob,signal)){check(signal);await sink.write(chunk)}}
const basename=(m:JobManifest)=>m.kind==='ocr-txt'?'hepi-ocr':m.kind==='native-txt'?'hepi-text':m.kind==='pdf-images'?'hepi-anh':m.kind==='native-split'?'hepi-pdf-tach':'hepi-pdf-nen';
async function streamText(readPart:(index:number)=>Promise<Blob>,m:JobManifest,options:ExportOptions):Promise<LargeDownload>{
 const expected=sum(m)+2*m.parts.length;if(expected>MAX_TEXT_BYTES)throw Error('TXT tổng vượt giới hạn an toàn 512 MiB. Tải từng phần đã lưu.');
 const sink=await (options.sinkFactory?options.sinkFactory(expected,options.device):defaultSink(expected,options.device,m.id));let finished=false;
 try{
  for(let i=0;i<m.parts.length;i++){
   check(options.signal);const part=await readPart(i);
   // A small text part can be passed to the file-backed stream as a Blob.
   // For larger parts or in-memory sinks keep the bounded, cancellable path.
   if(sink.writeSmallBlob&&part.size<=4*MiB){check(options.signal);await sink.writeSmallBlob(i?new Blob([new Uint8Array([10,10]),part]):part);check(options.signal)}
   else{if(i)await sink.write(new Uint8Array([10,10]));await writeBlob(sink,part,options.signal)}options.onProgress?.(i+1,m.parts.length)
  }
  check(options.signal);const result=await sink.finish('text/plain;charset=utf-8');finished=true;
  if(options.signal?.aborted){await result.dispose();check(options.signal)}
  return {...result,format:'text',name:basename(m)+'.txt'}
 }finally{if(!finished)await sink.abort()}
}
async function mergeRaster(readPart:(index:number)=>Promise<Blob>,m:JobManifest,options:ExportOptions):Promise<LargeDownload>{
 const {PDFDocument}=await import('pdf-lib');check(options.signal);const output=await PDFDocument.create();
 const cap=(constrained(options.device)?16:40)*MiB;
 for(let i=0;i<m.parts.length;i++){
  check(options.signal);const blob=await readPart(i);
  if(blob.type!=='application/pdf')throw Error('Định dạng đoạn PDF không hợp lệ.');
  const source=await PDFDocument.load(await blob.arrayBuffer(),{ignoreEncryption:false});
  if(source.getPageCount()!==m.units[i].length)throw Error('Số trang đoạn PDF đã lưu không khớp.');
  const copied=await output.copyPages(source,source.getPageIndices());for(const p of copied)output.addPage(p);
  options.onProgress?.(i+1,m.parts.length)
 }
 check(options.signal);const bytes=await output.save({useObjectStreams:true,addDefaultPage:false});check(options.signal);
 if(bytes.byteLength>cap)throw Error('Bản PDF tổng vượt ngân sách bộ nhớ.');
 return {blob:new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),name:basename(m)+'.pdf',format:'pdf',dispose:async()=>{}}
}
async function streamArchive(readPart:(index:number)=>Promise<Blob>,m:JobManifest,options:ExportOptions):Promise<LargeDownload>{
 const expected=sum(m)+Math.max(m.parts.length,pages(m))*256+1024;
 if(expected>MAX_ZIP_BYTES)throw Error('Kích thước ZIP tổng vượt giới hạn an toàn 2 GiB. Tải từng phần đã lưu.');
 const sink=await (options.sinkFactory?options.sinkFactory(expected,options.device):defaultSink(expected,options.device,m.id));let finished=false,zipError:unknown,ended=false,totalWritten=0,pendingBytes=0;
 const pending:Uint8Array<ArrayBuffer>[]=[];
 const zip=new Zip((err,chunk,final)=>{if(err){zipError=err;return}if(chunk.length){pending.push(sink.writeSmallBlob?chunk.slice():chunk);pendingBytes+=chunk.length}if(final)ended=true});
 async function flush(force=false){
  if(zipError)throw zipError;check(options.signal);
  // Combine small ZIP headers/body/footer writes only for a file-backed sink.
  // At most a 256 KiB pending batch plus the currently processed 1 MiB chunk;
  // no durable cache or accumulation of the complete output.
  if(sink.writeSmallBlob&&!force&&pendingBytes<256*1024)return;
  if(!pendingBytes)return;
  const bytes=pendingBytes,chunks=pending.splice(0);pendingBytes=0;
  totalWritten+=bytes;if(totalWritten>MAX_ZIP_BYTES)throw Error('Tệp ZIP tổng vượt giới hạn an toàn.');
  if(sink.writeSmallBlob&&bytes<=4*MiB){await sink.writeSmallBlob(new Blob(chunks));check(options.signal)}
  else for(const chunk of chunks){check(options.signal);await sink.write(chunk)}
 }
 async function appendBlob(name:string,blob:Blob){
  const entry=new ZipPassThrough(name);zip.add(entry);await flush();
  for await(const chunk of readChunks(blob,options.signal)){entry.push(chunk,false);await flush()}
  entry.push(new Uint8Array(0),true);await flush()
 }
 async function appendImages(blob:Blob,indices:number[]){
  // Existing stages are store-only ZIPs. Flatten each original image directly
  // into one final archive: no nested ZIPs, no whole-stage decompression.
  const remaining=new Set(indices.map(p=>'trang-'+String(p+1).padStart(4,'0')));let active=0,error:unknown;
  const unzip=new Unzip(file=>{
   const match=/^(trang-\d{4})\.(jpg|png)$/.exec(file.name);
   if(!match||!remaining.delete(match[1])||file.compression!==0){error=Error('Đoạn ảnh không hợp lệ hoặc trùng trang.');return}
   const entry=new ZipPassThrough(file.name);zip.add(entry);active++;
   file.ondata=(err,chunk,final)=>{if(err){error=err;return}entry.push(chunk,final);if(final)active--};
   file.start()
  });unzip.register(UnzipPassThrough);
  for await(const chunk of readChunks(blob,options.signal)){unzip.push(chunk,false);if(error)throw error;await flush()}
  unzip.push(new Uint8Array(0),true);if(error)throw error;await flush();
  if(remaining.size||active)throw Error('Đoạn ảnh bị thiếu hoặc chưa hoàn tất.');
 }
 try{
  for(let i=0;i<m.parts.length;i++){
   check(options.signal);const blob=await readPart(i);
   if(m.kind==='pdf-images'){if(blob.type!=='application/zip')throw Error('Định dạng đoạn ảnh không hợp lệ.');await appendImages(blob,m.units[i])}
   else {if(m.kind==='native-split'&&blob.type!=='application/pdf')throw Error('Đoạn PDF gốc không hợp lệ.');await appendBlob(partFilename(m.kind as LargeKind,m.units,i),blob)}
   options.onProgress?.(i+1,m.parts.length)
  }
  zip.end();await flush(true);check(options.signal);if(!ended)throw Error('Không thể hoàn tất ZIP.');
  const result=await sink.finish('application/zip');finished=true;
  if(options.signal?.aborted){await result.dispose();check(options.signal)}
  return {...result,name:basename(m)+'.zip',format:'zip'}
 }finally{if(!finished){zip.terminate();await sink.abort()}}
}
/** Hold one authoritative read transaction, re-verify every part before it
 * enters the result sink; no partial result on cancellation or corruption. */
export async function exportLargeResult(store:LocalJobStore,m:JobManifest,options:ExportOptions):Promise<LargeDownload>{
 check(options.signal);if(!exportId.test(m.id)||!supported(m))throw Error('Công việc chưa hoàn tất hoặc không được hỗ trợ.');
 return withVerifiedExportParts(store,m,async readPart=>{
  if(options.mode!=='archive'&&['ocr-txt','native-txt'].includes(m.kind))return streamText(readPart,m,options);
  if(options.mode!=='archive'&&canMergeLargeRaster(m,options.device)){
   try{return await mergeRaster(readPart,m,options)}catch(e){
    check(options.signal);if(!(e instanceof Error)||e.message!=='Bản PDF tổng vượt ngân sách bộ nhớ.')throw e;
    return {...await streamArchive(readPart,m,options),combinedPdfFallback:true}
   }
  }
  return {...await streamArchive(readPart,m,options),combinedPdfFallback:m.kind==='raster-pdf'&&options.mode!=='archive'}
 },options.signal)
}
