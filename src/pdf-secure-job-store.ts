import type {JobBackend} from './pdf-local-jobs.ts';
import {digestPattern,hashSecureBytes,secureResumeAction,type SecurePartMeta} from './pdf-secure-job-identity.ts';
import {stageRanges,STAGE_MAX_BYTES,validateReviewedRaster,type StageRange} from './pdf-redact-stages.ts';
import {checkAbort} from './pdf-render-math.ts';
export type SecureManifest={version:1;id:string;order:string;pageCount:number;stageSize:number;parts:SecurePartMeta[]};
type Backend=JobBackend&{remove?:(name:string)=>Promise<void>};
export type SecureBackend={kind:string;discardUnreadable?:(guard:(backend:Backend)=>Promise<void>)=>Promise<void>;transaction<T>(fn:(backend:Backend)=>Promise<T>):Promise<T>};
const MANIFEST='manifest.json';
const badMessage='Tiến trình che đã lưu không khớp hoặc bị hỏng. Xóa tiến trình để bắt đầu lại.';
const bad=():never=>{throw Error(badMessage)};
const digest=(x:unknown):x is string=>typeof x==='string'&&digestPattern.test(x);
const keys=(x:unknown,expected:string[]):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const sameRange=(a:StageRange,b:StageRange)=>a.start===b.start&&a.end===b.end;
const key=(part:SecurePartMeta)=>'part-'+part.range.start+'-'+part.plan+'-'+part.digest+'.pdf';
function validateManifest(value:unknown):SecureManifest{
 if(!keys(value,['version','id','order','pageCount','stageSize','parts'])||value.version!==1||typeof value.id!=='string'||!/^[a-f0-9-]{36}$/.test(value.id)||!digest(value.order)||typeof value.pageCount!=='number'||typeof value.stageSize!=='number'||!Array.isArray(value.parts))return bad();
 let ranges:StageRange[];try{ranges=stageRanges(value.pageCount,value.stageSize)}catch{return bad()}
 const seen=new Set<number>();let previous=-1;
 for(const p of value.parts){
  if(!keys(p,['range','plan','digest','bytes','hasMask'])||!keys(p.range,['start','end'])||!ranges.some(r=>sameRange(r,p.range as StageRange))||!digest(p.plan)||!digest(p.digest)||!Number.isSafeInteger(p.bytes)||typeof p.bytes!=='number'||p.bytes<=0||p.bytes>STAGE_MAX_BYTES||typeof p.hasMask!=='boolean')return bad();
  const start=p.range.start as number;if(seen.has(start)||start<=previous)return bad();seen.add(start);previous=start
 }
 return value as SecureManifest;
}
async function read(backend:Backend){const raw=await backend.read(MANIFEST);if(!raw)return null;if(raw.size>512*1024)return bad();let value:unknown;try{value=JSON.parse(await raw.text())}catch{return bad()}return validateManifest(value)}
function write(backend:Backend,manifest:SecureManifest){validateManifest(manifest);return backend.write(MANIFEST,new Blob([JSON.stringify(manifest)],{type:'application/json'}))}
function requireCurrent(current:SecureManifest|null,manifest:SecureManifest){
 if(!current||current.id!==manifest.id||current.order!==manifest.order||current.pageCount!==manifest.pageCount||current.stageSize!==manifest.stageSize)return bad();return current
}
function identical(a:SecurePartMeta,b:SecurePartMeta){return sameRange(a.range,b.range)&&a.plan===b.plan&&a.digest===b.digest&&a.bytes===b.bytes&&a.hasMask===b.hasMask}
function assertDiscardCurrent(current:SecureManifest|null,expected:SecureManifest){
 validateManifest(expected);
 if(!current||current.id!==expected.id||current.order!==expected.order||current.pageCount!==expected.pageCount||current.stageSize!==expected.stageSize
  ||current.parts.length!==expected.parts.length||current.parts.some((part,i)=>!identical(part,expected.parts[i])))
  throw Error('Tiến trình che đã thay đổi ở tab khác. Đóng bản thảo và mở lại tiến trình hiện tại trước khi xóa.');
}
async function assertUnreadableOnly(backend:Backend){
 try{const current=await read(backend);if(!current)return}
 catch(e){if(e instanceof Error&&e.message===badMessage)return;throw e}
 // The storage was unreadable when the user confirmed; a newly readable
 // manifest may belong to a different tab. Never clear it automatically.
 throw Error('Tiến trình che hiện đã đọc được. Khôi phục và kiểm tra bản hiện tại trước khi xóa.');
}

export function createSecureStageStore(store:SecureBackend){
 return {
  kind:store.kind,
  read:()=>store.transaction(read),
  create:(order:string,pageCount:number,stageSize:number)=>store.transaction(async backend=>{
   if(await read(backend))throw Error('Đã có tiến trình che lưu trên thiết bị. Khôi phục hoặc xóa trước khi bắt đầu.');
   await backend.clear();
   const manifest:SecureManifest={version:1,id:crypto.randomUUID(),order,pageCount,stageSize,parts:[]};await write(backend,manifest);return manifest
  }),
  discard:(expected:SecureManifest)=>store.transaction(async backend=>{assertDiscardCurrent(await read(backend),expected);await backend.clear()}),
  discardUnreadable:()=>store.discardUnreadable?store.discardUnreadable(assertUnreadableOnly):store.transaction(async backend=>{await assertUnreadableOnly(backend);await backend.clear()}),
  savePart:(manifest:SecureManifest,range:StageRange,plan:string,blob:Blob,hasMask:boolean,signal?:AbortSignal,confirmedReplace=false)=>store.transaction(async backend=>{
   checkAbort(signal);const current=requireCurrent(await read(backend),manifest);
   if(!stageRanges(current.pageCount,current.stageSize).some(r=>sameRange(r,range))||blob.type!=='application/pdf'||!digest(plan)||!blob.size||blob.size>STAGE_MAX_BYTES)return bad();
   const old=current.parts.find(p=>sameRange(p.range,range)),expected=manifest.parts.find(p=>sameRange(p.range,range));
   if((old||expected)&&(!old||!expected||!identical(old,expected)))throw Error('Đoạn đã thay đổi ở tab khác. Mở lại tiến trình trước khi xử lý.');
   const action=secureResumeAction(old,plan,hasMask);
   if(action==='block')throw Error('Không thể thay đoạn đã che bằng đoạn bỏ hết vùng che.');
   if(action==='confirm-replace'&&!confirmedReplace)throw Error('Cần xác nhận riêng trước khi thay đoạn đã lưu.');
   await validateReviewedRaster(blob,range.end-range.start,signal);
   const part:SecurePartMeta={range,plan,digest:await hashSecureBytes(blob,signal),bytes:blob.size,hasMask};checkAbort(signal);
   // Never overwrite bytes referenced by the current manifest. The new file
   // is committed first; the manifest is the only authoritative checkpoint.
   const name=key(part),next={...current,parts:[...current.parts.filter(p=>!sameRange(p.range,range)),part].sort((a,b)=>a.range.start-b.range.start)};
   try{
    if(!old||key(old)!==name)await backend.write(name,blob);
    const stored=await backend.read(name);
    if(!stored||stored.size!==part.bytes||await hashSecureBytes(stored,signal)!==part.digest)return bad();
    checkAbort(signal);await write(backend,next)
   }catch(error){
    if(!old||key(old)!==name)await backend.remove?.(name).catch(()=>{});
    throw error
   }
   if(old&&key(old)!==name)await backend.remove?.(key(old)).catch(()=>{});
   return {manifest:next,part}
  }),
  getPart:(manifest:SecureManifest,part:SecurePartMeta,plan:string,signal?:AbortSignal)=>store.transaction(async backend=>{
   checkAbort(signal);const current=requireCurrent(await read(backend),manifest);
   const saved=current.parts.find(p=>sameRange(p.range,part.range));
   if(!saved||!identical(saved,part)||plan!==saved.plan)return bad();
   const blob=await backend.read(key(saved));
   if(!blob||blob.size!==saved.bytes||await hashSecureBytes(blob,signal)!==saved.digest)return bad();
   await validateReviewedRaster(blob,part.range.end-part.range.start,signal);checkAbort(signal);return blob.type==='application/pdf'?blob:blob.slice(0,blob.size,'application/pdf')
  })
 }
}
export type SecureStageStore=ReturnType<typeof createSecureStageStore>;
let opened:Promise<SecureStageStore>|undefined;
export function openSecureStageStore(){return opened??=import('./pdf-local-jobs.ts').then(m=>m.openSecureJobStore()).then(createSecureStageStore).catch(e=>{opened=undefined;throw e})}
