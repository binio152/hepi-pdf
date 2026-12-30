/** Resumable local processing. Only derived batch outputs and opaque identity
 * hashes are persisted; source files, text parameters and edit plans are not. */
const VERSION=1
const DIR='hepi-pdf-local-jobs-v1'
const MANIFEST='manifest.json'
const MiB=1024*1024
const HASH_CHUNK=4*MiB
const PART_LIMIT=150*MiB
const MAX_UNITS=1500
const MAX_BATCH=50
const HASH=/^[0-9a-f]{64}$/
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export type JobIdentity={kind:string;source:string;params:string;units:number[][]}
export type JobPart={size:number;sha256:string;type:string}
export type JobManifest=JobIdentity & {version:1;id:string;createdAt:number;parts:JobPart[]}
export interface JobBackend {
 kind:'OPFS'|'IndexedDB'|'test'
 read(name:string):Promise<Blob|null>
 write(name:string,data:Blob):Promise<void>
 remove(name:string):Promise<void>
 clear():Promise<void>
 close?():void
}
type Lock=<T>(fn:()=>Promise<T>)=>Promise<T>
export interface LocalJobStore {
 readonly kind:JobBackend['kind']
 read():Promise<JobManifest|null>
 /** Known jobs require a matching reviewed snapshot. unreadableOnly is an
  * explicit recovery action, not permission to delete a newly readable job. */
 discard(expected?:JobManifest,options?:{unreadableOnly?:boolean}):Promise<void>
 getPart(manifest:JobManifest,index:number):Promise<Blob>
 /** Internal exclusive transaction, also used by coordinator and tests. */
 transaction<T>(fn:(backend:JobBackend)=>Promise<T>):Promise<T>
}

const corruptManifestMessage='Tiến trình đã lưu không hợp lệ hoặc bị hỏng. Hãy xóa tiến trình và bắt đầu lại.'
function fail(message=corruptManifestMessage):never{throw new Error(message)}
function checkAbort(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError')}
function abortAwareStorageError(e:unknown):never{
 if(e instanceof DOMException&&e.name==='QuotaExceededError')fail('Bộ nhớ lưu trữ trên thiết bị không đủ. Các đoạn đã lưu vẫn được giữ; giải phóng dung lượng rồi thử lại.')
 throw e
}
function plain(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)}
function exactKeys(v:Record<string,unknown>,names:readonly string[]){return Object.keys(v).length===names.length&&names.every(k=>Object.prototype.hasOwnProperty.call(v,k))}
function hash(v:unknown):v is string{return typeof v==='string'&&HASH.test(v)}
function validPart(p:unknown):p is JobPart{return plain(p)&&exactKeys(p,['size','sha256','type'])&&typeof p.size==='number'&&Number.isSafeInteger(p.size)&&p.size>=0&&p.size<=PART_LIMIT&&hash(p.sha256)&&typeof p.type==='string'&&p.type.length<=100&&/^[\x20-\x7e]*$/.test(p.type)}
function validIdentity(v:unknown):boolean{
 if(!plain(v)||typeof v.kind!=='string'||!/^[a-z][a-z0-9-]{0,31}$/.test(v.kind)||!hash(v.source)||!hash(v.params)||!Array.isArray(v.units)||!v.units.length||v.units.length>MAX_UNITS)return false
 // Batches maintain caller's exact order. Each logical page occurs only once.
 const seen=new Set<number>()
 for(const batch of v.units){
  if(!Array.isArray(batch)||!batch.length||batch.length>MAX_BATCH)return false
  for(const n of batch){if(!Number.isSafeInteger(n)||n<0||n>=MAX_UNITS||seen.has(n))return false;seen.add(n)}
 }
 return seen.size<=MAX_UNITS
}
export function validateJobManifest(v:unknown):JobManifest{
 if(!plain(v)||!exactKeys(v,['version','id','kind','source','params','units','createdAt','parts'])||v.version!==VERSION||typeof v.id!=='string'||!ID.test(v.id)||typeof v.createdAt!=='number'||!Number.isSafeInteger(v.createdAt)||v.createdAt<=0||!validIdentity(v)||!Array.isArray(v.parts)||(!Array.isArray(v.units)||v.parts.length>v.units.length)||!v.parts.every(validPart))fail()
 return v as unknown as JobManifest
}
function cloneIdentity(v:JobIdentity):JobIdentity{
 if(!validIdentity(v))fail('Thông tin nguồn, cấu hình hoặc phạm vi trang không hợp lệ.')
 return {kind:v.kind,source:v.source,params:v.params,units:v.units.map(b=>[...b])}
}
function sameIdentity(a:JobIdentity,b:JobIdentity){return a.kind===b.kind&&a.source===b.source&&a.params===b.params&&a.units.length===b.units.length&&a.units.every((p,i)=>p.length===b.units[i].length&&p.every((n,j)=>n===b.units[i][j]))}
function samePart(a:JobPart,b:JobPart){return a.size===b.size&&a.sha256===b.sha256&&a.type===b.type}
/** A stale tab must never erase an unrelated or newly advanced checkpoint. */
async function assertDiscardSnapshot(backend:JobBackend,expected?:JobManifest,unreadableOnly=false){
 if(expected){
  validateJobManifest(expected);const current=await readManifest(backend);
  if(!current||current.id!==expected.id||current.createdAt!==expected.createdAt||!sameIdentity(current,expected)||current.parts.length!==expected.parts.length||!current.parts.every((p,i)=>samePart(p,expected.parts[i])))fail('Tiến trình đã thay đổi ở tab khác. Hãy tải lại trạng thái trước khi xóa.');
 }else if(unreadableOnly){
  let current:JobManifest|null;
  try{current=await readManifest(backend)}catch(e){if(e instanceof Error&&e.message===corruptManifestMessage)return;throw e}
  if(current)fail('Đã tìm thấy tiến trình hợp lệ. Hãy tải lại và xác nhận đúng công việc trước khi xóa.');
 }
}

function partName(id:string,index:number){return 'part-'+id+'-'+String(index).padStart(4,'0')+'.bin'}

async function digest(bytes:ArrayBuffer|Uint8Array<ArrayBuffer>):Promise<string>{
 const result=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
 return Array.from(result,x=>x.toString(16).padStart(2,'0')).join('')
}
/** Cryptographic, ordered chunk digest; reads at most 4 MiB of source bytes at a time. */
export async function fingerprintSource(file:Blob,signal?:AbortSignal):Promise<string>{
 const hashes:string[]=[]
 for(let offset=0;offset<file.size;offset+=HASH_CHUNK){checkAbort(signal);hashes.push(await digest(await file.slice(offset,offset+HASH_CHUNK).arrayBuffer()))}
 checkAbort(signal)
 return digest(new TextEncoder().encode(JSON.stringify(['hepi-chunk-sha256-v1',file.size,HASH_CHUNK,hashes])))
}
/** Stable JSON digest of plain values. Binary inputs must be hashed separately. */
export async function fingerprintValue(value:unknown):Promise<string>{
 const active=new Set<object>()
 function canonical(v:unknown):unknown{
  if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return v
  if(typeof v!=='object'||v===null||active.has(v))fail('Cấu hình không hợp lệ.')
  active.add(v)
  try{
   if(Array.isArray(v))return Array.from(v,canonical)
   if(!plain(v))fail('Dữ liệu nhị phân cần mã băm riêng.')
   return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))
  }finally{active.delete(v)}
 }
 return digest(new TextEncoder().encode(JSON.stringify(['hepi-value-sha256-v1',canonical(value)])))
}
async function readManifest(backend:JobBackend):Promise<JobManifest|null>{
 const raw=await backend.read(MANIFEST)
 if(!raw)return null
 if(raw.size>MiB)fail()
 let v:unknown
 try{v=JSON.parse(await raw.text())}catch{fail()}
 return validateJobManifest(v)
}
async function writeManifest(backend:JobBackend,m:JobManifest){await backend.write(MANIFEST,new Blob([JSON.stringify(m)],{type:'application/json'}))}
async function verifiedPart(backend:JobBackend,m:JobManifest,index:number,signal?:AbortSignal):Promise<Blob>{
 checkAbort(signal)
 const expected=m.parts[index]
 if(!Number.isInteger(index)||index<0||!expected)fail('Đoạn chưa được lưu.')
 const blob=await backend.read(partName(m.id,index))
 if(!blob||blob.size!==expected.size||await fingerprintSource(blob,signal)!==expected.sha256)fail('Một đoạn đã lưu bị thiếu hoặc hỏng. Không thể tải xuống hoặc tiếp tục; hãy xóa tiến trình và làm lại.')
 checkAbort(signal)
 // OPFS files have no reliable MIME metadata. Use verified manifest's type.
 return blob.type===expected.type?blob:blob.slice(0,blob.size,expected.type)
}
type Transaction=LocalJobStore['transaction']
function storeWithTransaction(kind:()=>JobBackend['kind'],transaction:Transaction,discard:LocalJobStore['discard']):LocalJobStore{
 return {
  get kind(){return kind()},transaction,
  read:()=>transaction(readManifest),
  discard,
  getPart:(manifest,index)=>transaction(async b=>{
   validateJobManifest(manifest)
   const current=await readManifest(b)
   if(!current||current.id!==manifest.id||!sameIdentity(current,manifest)||!current.parts[index]||!manifest.parts[index]||!samePart(current.parts[index],manifest.parts[index]))fail('Tiến trình đã thay đổi. Hãy tải lại trạng thái.')
   return verifiedPart(b,current,index)
  })
 }
}
/** Hold the same exclusive job lock for an entire export, validate its exact
 * authoritative manifest once, then verify and stream each part sequentially.
 * No raw source, extra cache or aggregate of part blobs is retained. A competing
 * tab cannot replace/delete the job while an output is being assembled. */
export async function withVerifiedExportParts<T>(store:LocalJobStore,manifest:JobManifest,fn:(readPart:(index:number)=>Promise<Blob>)=>Promise<T>,signal?:AbortSignal):Promise<T>{
 validateJobManifest(manifest);checkAbort(signal);
 return store.transaction(async backend=>{
  checkAbort(signal);const current=await readManifest(backend);
  if(!current||current.id!==manifest.id||current.createdAt!==manifest.createdAt||!sameIdentity(current,manifest)||current.parts.length!==manifest.parts.length||!current.parts.every((p,i)=>samePart(p,manifest.parts[i])))fail('Tiến trình đã thay đổi. Hãy tải lại trạng thái.');
  return fn(index=>verifiedPart(backend,current,index,signal));
 })
}
export function createJobStore(backend:JobBackend,lock:Lock):LocalJobStore{
 const transaction:Transaction=fn=>lock(()=>fn(backend))
 return storeWithTransaction(()=>backend.kind,transaction,(expected,options)=>transaction(async b=>{await assertDiscardSnapshot(b,expected,options?.unreadableOnly);await b.clear()}))
}
export async function createLocalJob(store:LocalJobStore,identity:JobIdentity):Promise<JobManifest>{
 const value=cloneIdentity(identity)
 return store.transaction(async backend=>{
  if(await readManifest(backend))fail('Đã có một tiến trình trên thiết bị. Tiếp tục hoặc xóa trước khi tạo tiến trình mới.')
  // Clean orphan files left by an interrupted first checkpoint/discard.
  await backend.clear()
  const m:JobManifest={...value,version:VERSION,id:crypto.randomUUID(),createdAt:Date.now(),parts:[]}
  try{await writeManifest(backend,m)}catch(e){abortAwareStorageError(e)}
  return m
 })
}
// Replace only the exact checkpoint the user reviewed. Never remove old
// parts until the new manifest has been written and verified under the lock.
export async function replaceLocalJob(store:LocalJobStore,expected:JobManifest,identity:JobIdentity,signal?:AbortSignal){
 const value=cloneIdentity(identity);checkAbort(signal);
 if(sameIdentity(expected,value))fail('Tiến trình đã khớp bản thảo; hãy tiếp tục hoặc tải kết quả cũ.');
 return store.transaction(async backend=>{
  await assertDiscardSnapshot(backend,expected);checkAbort(signal);
  const m:JobManifest={...value,version:VERSION,id:crypto.randomUUID(),createdAt:Date.now(),parts:[]};
  try{
   await writeManifest(backend,m);
   await assertDiscardSnapshot(backend,m);
  }catch(e){
   try{await writeManifest(backend,expected);await assertDiscardSnapshot(backend,expected)}catch{throw Error('Không thể xác minh bộ nhớ. Các phần cũ chưa bị xóa; không tiếp tục.') }
   throw e;
  }
  let cleanupFailed=false;
  for(let i=0;i<Math.min(expected.units.length,expected.parts.length+1);i++)try{await backend.remove(partName(expected.id,i))}catch{cleanupFailed=true}
  return {manifest:m,cleanupFailed};
 });
}
export async function runLocalJob(
 store:LocalJobStore,manifest:JobManifest,identity:JobIdentity,
 processor:(pages:number[],signal?:AbortSignal)=>Promise<Blob>,
 options:{signal?:AbortSignal;onProgress?:(manifest:JobManifest)=>void;splitOversized?:(error:unknown)=>boolean;onSplit?:(manifest:JobManifest,index:number,previousPages:number)=>void}={}
):Promise<JobManifest>{
 validateJobManifest(manifest)
 const chosen=cloneIdentity(identity)
 return store.transaction(async backend=>{
  const initial=await readManifest(backend)
  if(!initial||initial.id!==manifest.id||!sameIdentity(initial,chosen)||!sameIdentity(manifest,chosen))fail('Nguồn, thứ tự trang hoặc cài đặt khác tiến trình đã lưu. Hãy chọn đúng tài liệu và phạm vi ban đầu.')
  let m:JobManifest=initial
  // Validate all prior outputs before advancing. Keep only one Blob reference
  // per validation, never aggregate prior parts in RAM.
  for(let i=0;i<m.parts.length;i++){checkAbort(options.signal);await verifiedPart(backend,m,i)}
  options.onProgress?.(m)
  for(let index=m.parts.length;index<m.units.length;){
   checkAbort(options.signal)
   let output:Blob;
   try{output=await processor([...m.units[index]],options.signal)}
   catch(e){
    checkAbort(options.signal)
    // Opt-in generic-only backoff. Only split the current UNCOMMITTED
    // unit, never alter source/parameters, page order, or committed parts.
    // Keep the revised boundaries persistent so a reload resumes exactly.
    const old=m.units[index];
    if(!['native-txt','ocr-txt','raster-pdf','pdf-images','native-split'].includes(m.kind)||!options.splitOversized?.(e)||old.length<2)throw e
    const mid=Math.ceil(old.length/2),next:JobManifest={...m,units:[...m.units.slice(0,index),old.slice(0,mid),old.slice(mid),...m.units.slice(index+1)]};
    validateJobManifest(next)
    const previous=m.units.flat(),revised=next.units.flat();
    if(previous.length!==revised.length||!previous.every((p,i)=>p===revised[i])||next.parts.length!==index)fail('Không thể chia lại đoạn đã lưu an toàn.')
    checkAbort(options.signal)
    try{await writeManifest(backend,next)}catch(err){abortAwareStorageError(err)}
    m=next;options.onSplit?.(m,index,old.length);options.onProgress?.(m);continue
   }
   checkAbort(options.signal)
   if(!(output instanceof Blob)||output.size>PART_LIMIT)fail('Đoạn kết quả vượt giới hạn 150 MB. Hãy chọn đoạn nhỏ hơn.')
   const part:JobPart={size:output.size,sha256:await fingerprintSource(output,options.signal),type:output.type}
   if(!validPart(part))fail('Định dạng đoạn kết quả không hợp lệ.')
   checkAbort(options.signal)
   try{
    // Write complete output first, then commit manifest. A crash between writes
    // leaves an unreferenced part, which is safely overwritten on resume.
    await backend.write(partName(m.id,index),output)
    const next={...m,parts:[...m.parts,part]}
    await verifiedPart(backend,next,index)
    checkAbort(options.signal)
    await writeManifest(backend,next)
    m=next
   }catch(e){abortAwareStorageError(e)}
   options.onProgress?.(m);index++
  }
  return m
 })
}

async function opfsBackend(namespace:string):Promise<JobBackend>{
 const root=await navigator.storage.getDirectory()
 const dir=await root.getDirectoryHandle(namespace,{create:true})
 return {
  kind:'OPFS',
  async read(name){try{return await (await dir.getFileHandle(name)).getFile()}catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')return null;throw e}},
  async write(name,data){
   const handle=await dir.getFileHandle(name,{create:true})
   const stream=await handle.createWritable()
   try{await stream.write(data);await stream.close()}catch(e){try{await stream.abort()}catch{}throw e}
  },
  async remove(name){try{await dir.removeEntry(name)}catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))throw e}},
  async clear(){
   // Clear checkpoint first; interrupted cleanup cannot advertise a broken job.
   try{await dir.removeEntry(MANIFEST)}catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))throw e}
   const iterable=dir as FileSystemDirectoryHandle&{keys():AsyncIterableIterator<string>}
   for await(const name of iterable.keys())await dir.removeEntry(name,{recursive:true})
  }
 }
}
function idbBackend(namespace:string):Promise<JobBackend>{
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(namespace,1)
  request.onupgradeneeded=()=>{request.result.createObjectStore('files')}
  request.onerror=()=>reject(request.error)
  request.onblocked=()=>reject(new Error('Kho lưu đang mở ở phiên khác.'))
  request.onsuccess=()=>{
   const db=request.result
   db.onversionchange=()=>db.close()
   const txRequest=<T>(mode:IDBTransactionMode,perform:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>=>new Promise((done,error)=>{
    const tx=db.transaction('files',mode),req=perform(tx.objectStore('files'))
    tx.oncomplete=()=>done(req.result)
    tx.onerror=tx.onabort=()=>error(tx.error??req.error??new Error('Không thể truy cập kho lưu cục bộ.'))
   })
   resolve({
    kind:'IndexedDB',
    close:()=>db.close(),
    async read(name){const value:unknown=await txRequest('readonly',s=>s.get(name));if(value===undefined)return null;if(!(value instanceof Blob))fail();return value},
    async write(name,data){await txRequest('readwrite',s=>s.put(data,name))},
    async remove(name){await txRequest('readwrite',s=>s.delete(name))},
    async clear(){await txRequest('readwrite',s=>s.clear())}
   })
  }
 })
}
function browserLock():Lock{
 if(typeof navigator==='undefined'||!navigator.locks?.request||!globalThis.crypto?.subtle)fail('Trình duyệt chưa hỗ trợ lưu và tiếp tục tiến trình an toàn. Hãy dùng Chrome/Edge mới hoặc chia khoảng trang nhỏ hơn.')
 return async fn=>await navigator.locks.request(DIR,{mode:'exclusive',ifAvailable:true},async acquired=>{
  if(!acquired)fail('Tiến trình đang mở ở một tab khác. Hãy đóng tab đó hoặc thử lại sau.')
  return fn()
 })
}
class ConflictingBackends extends Error{
 constructor(){super('Có hai tiến trình lưu không đồng nhất. Không thể tiếp tục an toàn; hãy xóa tiến trình ở cả hai kho và bắt đầu lại.')}
}
async function chooseBackend(namespace:string):Promise<JobBackend>{
 let opfs:JobBackend|undefined,idb:JobBackend|undefined
 try{opfs=await opfsBackend(namespace)}catch{}
 try{idb=await idbBackend(namespace)}catch{}
 try{
  if(!opfs&&!idb)fail('Thiết bị không cho phép lưu tiến trình cục bộ. Hãy kiểm tra quyền lưu trữ hoặc chia đoạn nhỏ.')
  // Do not parse yet: even a corrupt manifest must be accessible for discard.
  // Preserve older IDB job if OPFS later becomes available.
  const opfsManifest=opfs?await opfs.read(MANIFEST):null
  const idbManifest=idb?await idb.read(MANIFEST):null
  if(opfsManifest&&idbManifest)throw new ConflictingBackends()
  if(opfsManifest){idb?.close?.();return opfs!}
  if(idbManifest)return idb!
  if(opfs){
   // Some browsers expose OPFS but disallow writable files. Probe only when
   // there is no prior manifest; never fall back over an existing job.
   try{await opfs.write('write-probe',new Blob(['ok']));await opfs.remove('write-probe');idb?.close?.();return opfs}
   catch{try{await opfs.remove('write-probe')}catch{};if(!idb)fail('Không thể ghi tiến trình vào bộ nhớ cục bộ.')}
  }
  return idb!
 }catch(error){idb?.close?.();throw error}
}
async function clearNamespace(namespace:string){
 // Explicit discard covers both backends, including the conflict case. Do
 // not delete any unrelated site data. Report incomplete deletion honestly.
 let failures=0
 if(typeof navigator.storage?.getDirectory==='function'){
  try{await (await opfsBackend(namespace)).clear()}catch{failures++}
 }
 if(typeof indexedDB!=='undefined'){
  let idb:JobBackend|undefined
  try{idb=await idbBackend(namespace);await idb.clear()}catch{failures++}finally{idb?.close?.()}
 }
 if(failures)fail('Không thể xác nhận đã xóa hết dữ liệu tiến trình cục bộ. Hãy thử lại hoặc xóa dữ liệu trang trong cài đặt trình duyệt.')
}
async function browserTransactions(namespace:string){
 const lock=browserLock()
 let kind:JobBackend['kind']='OPFS'
 await lock(async()=>{
  try{const b=await chooseBackend(namespace);kind=b.kind;b.close?.()}
  catch(e){if(!(e instanceof ConflictingBackends))throw e}
 })
 // Resolve backend again beneath the cross-tab lock for every transaction.
 // Cached selection could otherwise miss a newly created IDB/OPFS job in
 // another tab. Keep selected IDB connections alive only for their operation.
 const transaction:Transaction=fn=>lock(async()=>{
  const backend=await chooseBackend(namespace);kind=backend.kind
  try{return await fn(backend)}finally{backend.close?.()}
 })
 return {kind:()=>kind,transaction,discard:(expected?:JobManifest,options?:{unreadableOnly?:boolean})=>lock(async()=>{
  // Resolve and compare the authoritative generic manifest while holding the
  // same cross-tab lock as deletion. Secure callers use no generic snapshot.
  if(expected||options?.unreadableOnly){
   let backend:JobBackend|undefined;
   try{backend=await chooseBackend(namespace);await assertDiscardSnapshot(backend,expected,options?.unreadableOnly)}
   catch(e){if(!expected&&options?.unreadableOnly&&(e instanceof ConflictingBackends||e instanceof Error&&e.message===corruptManifestMessage)){/* explicit unreadable recovery */}else throw e}
   finally{backend?.close?.()}
  }
  await clearNamespace(namespace)
 }),discardUnreadable:(guard:(backend:JobBackend)=>Promise<void>)=>lock(async()=>{
  let backend:JobBackend|undefined;
  try{backend=await chooseBackend(namespace);await guard(backend)}
  catch(e){if(!(e instanceof ConflictingBackends))throw e /* explicitly confirmed conflicting/unreadable recovery */}
  finally{backend?.close?.()}
  await clearNamespace(namespace)
 })}
}
let sharedStore:Promise<LocalJobStore>|undefined
/** Web Locks are required for crash-safe single-writer coordination across tabs.
 * If unavailable, the caller should offer in-memory processing or small ranges. */
export function openLocalJobStore():Promise<LocalJobStore>{
 return sharedStore??=(async()=>{
  const {kind,transaction,discard}=await browserTransactions(DIR)
  return storeWithTransaction(kind,transaction,discard)
 })().catch(error=>{sharedStore=undefined;throw error})
}
export interface SecureJobStore{
 readonly kind:JobBackend['kind']
 transaction<T>(fn:(backend:JobBackend)=>Promise<T>):Promise<T>
 /** For explicitly confirmed recovery of an unreadable manifest only. */
 discardUnreadable(guard:(backend:JobBackend)=>Promise<void>):Promise<void>
}
let secureStore:Promise<SecureJobStore>|undefined
/** Separate secure lane: same cross-tab lock; caller validates its reviewed plan
 * and persists only masked PDF parts and opaque hashes. */
export function openSecureJobStore():Promise<SecureJobStore>{
 return secureStore??=(async()=>{
  const {kind,transaction,discardUnreadable}=await browserTransactions('hepi-pdf-secure-jobs-v1')
  return {get kind(){return kind()},transaction,discardUnreadable}
 })().catch(error=>{secureStore=undefined;throw error})
}
