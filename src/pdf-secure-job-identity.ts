/** Identity of a reviewed secure job. Never persist the original PDF, plan
 * coordinates, text, annotations, file names or unmasked render buffers. */
import type {Overlay} from './pdf-engine.ts';
import type {StageRange} from './pdf-redact-stages.ts';
import {checkAbort} from './pdf-render-math.ts';
const MiB=1024*1024,HASH_BLOCK=4*MiB;
export const SECURE_JOB_VERSION=1;
export type SecureIdentityPage={source?:{bytes:Uint8Array};index:number;rotation:number;width:number;height:number;crop?:{left:number;top:number;right:number;bottom:number};overlays:readonly (Overlay&{id?:string})[]};
export type SecurePartMeta={range:StageRange;plan:string;digest:string;bytes:number;hasMask:boolean};
export const digestPattern=/^[a-f0-9]{64}$/;
/** Conservative raster stage sizes: browser memory is only a coarse hint,
 * not available RAM. Dense sources and mixed edits use smaller, durable parts. */
const constrainedSecureDevice=(memory?:number,mobile=false)=>mobile||(typeof memory==='number'&&memory>0&&memory<=4);
export function secureStageSize(totalBytes:number,pages:number,memory?:number,mobile=false,mixedEdits=false){
 const bytes=Math.max(0,Number.isFinite(totalBytes)?totalBytes:500*MiB),avg=bytes/Math.max(1,pages);
 const low=constrainedSecureDevice(memory,mobile);
 if(low){
  if(avg>4*MiB||bytes>250*MiB)return 1;
  if(avg>1.5*MiB||bytes>140*MiB)return 2;
  if(mixedEdits||avg>.4*MiB||bytes>50*MiB)return 5;
  return 10;
 }
 if(avg>6*MiB||bytes>350*MiB)return 2;
 if(avg>2*MiB||bytes>200*MiB)return 5;
 if(mixedEdits||avg>.8*MiB||bytes>100*MiB)return 10;
 if(bytes>50*MiB)return 20;
 return 25;
}
function localSecureDevice(){return {
 memory:typeof navigator==='undefined'?undefined:(navigator as Navigator&{deviceMemory?:number}).deviceMemory,
 mobile:typeof matchMedia==='function'&&matchMedia('(max-width:900px), (pointer:coarse)').matches
}}
export function localSecureStageSize(totalBytes:number,pages:number,mixedEdits=false){
 const {memory,mobile}=localSecureDevice();
 return secureStageSize(totalBytes,pages,memory,mobile,mixedEdits)
}
export function secureMergeBudget(memory?:number,mobile=false){return (constrainedSecureDevice(memory,mobile)?30:80)*MiB}
export function localSecureStageBudget(){return localSecureMergeBudget()<=30*MiB?24*MiB:48*MiB}
export function localSecureMergeBudget(){const {memory,mobile}=localSecureDevice();return secureMergeBudget(memory,mobile)}
function hex(data:ArrayBuffer){return Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('')}
async function hash(data:Uint8Array<ArrayBuffer>){if(!globalThis.crypto?.subtle)throw Error('Trình duyệt không hỗ trợ kiểm tra dữ liệu đã lưu.');return hex(await crypto.subtle.digest('SHA-256',data))}
function canonical(value:unknown):string{
 if(value===null)return 'null';
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(typeof value==='object'){const v=value as Record<string,unknown>;return '{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'}
 if(typeof value==='number'&&!Number.isFinite(value))throw Error('Thông số vùng che không hợp lệ.');
 if(!['string','number','boolean'].includes(typeof value))throw Error('Thông số vùng che không hợp lệ.');
 return JSON.stringify(value)
}
async function hashValue(value:unknown){return hash(new TextEncoder().encode(canonical(value)))}
/** Chunked hash caps new input allocation at four MiB, including Blob files. */
export async function hashSecureBytes(bytes:Uint8Array|ArrayBuffer|Blob,signal?:AbortSignal){
 const length=bytes instanceof Blob?bytes.size:bytes.byteLength,parts:string[]=[];
 for(let offset=0;offset<length;offset+=HASH_BLOCK){
  checkAbort(signal);const end=Math.min(length,offset+HASH_BLOCK);
  const block=bytes instanceof Blob?new Uint8Array(await bytes.slice(offset,end).arrayBuffer()):bytes instanceof Uint8Array?new Uint8Array(bytes.subarray(offset,end)):new Uint8Array(bytes.slice(offset,end));
  parts.push(await hash(block))
 }
 checkAbort(signal);return hashValue(['secure-hash-v1',length,parts])
}
type Cache=Map<Uint8Array,string>;
async function pageIdentity(page:SecureIdentityPage,cache:Cache,signal?:AbortSignal){
 if(!page.source)return ['blank',page.width,page.height];
 let id=cache.get(page.source.bytes);
 if(!id){id=await hashSecureBytes(page.source.bytes,signal);cache.set(page.source.bytes,id)}
 return [id,page.index]
}
/** Initial plan order deliberately excludes mutable crop/rotation/masks; these
 * are recorded in the exact stage hash after each explicit review. */
export async function secureOrderIdentity(pages:readonly SecureIdentityPage[],cache:Cache=new Map(),signal?:AbortSignal){
 const identities=[];for(const page of pages){checkAbort(signal);identities.push(await pageIdentity(page,cache,signal))}
 return hashValue(['secure-order-v1',identities])
}
export async function securePlanIdentity(pages:readonly SecureIdentityPage[],range:StageRange,cache:Cache=new Map(),signal?:AbortSignal){
 const entries=[];
 for(const page of pages){
  checkAbort(signal);
  const overlays=[];
  for(const overlay of page.overlays){
   const {id:_id,page:_page,...content}=overlay;
   if(content.kind==='image'&&'data'in content){const {data,...rest}=content;overlays.push({...rest,dataHash:await hashSecureBytes(data,signal)})}
   else overlays.push(content);
  }
  entries.push({source:await pageIdentity(page,cache,signal),width:page.width,height:page.height,rotation:page.rotation,crop:page.crop??null,overlays})
 }
 return hashValue(['secure-reviewed-v1',range,entries])
}

export function secureResumeAction(previous:SecurePartMeta|undefined,plan:string,hasMask:boolean):'create'|'reuse'|'block'|'confirm-replace'{
 if(!previous)return 'create';
 if(previous.plan===plan&&previous.hasMask===hasMask)return 'reuse';
 if(previous.hasMask&&!hasMask)return 'block';
 return 'confirm-replace'
}
