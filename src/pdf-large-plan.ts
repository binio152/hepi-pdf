import {nativeSplitSourceLimit} from './pdf-native-split-policy.ts';
export const LARGE_SOURCE_MAX=500*1024*1024
export type LargeKind='ocr-txt'|'raster-pdf'|'pdf-images'|'native-txt'|'native-split'
export type DeviceBudget={mobile:boolean;memory?:number}
export function localLargeDevice():DeviceBudget{
 const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory;
 return {mobile:typeof matchMedia==='function'&&(matchMedia('(max-width:900px)').matches||matchMedia('(pointer:coarse)').matches),memory};
}
export function largeProfile(bytes:number,pages:number,kind:LargeKind,device:DeviceBudget){
 if(!Number.isFinite(bytes)||bytes<=0||bytes>LARGE_SOURCE_MAX||!Number.isInteger(pages)||pages<1||pages>1500)throw Error('Tài liệu vượt giới hạn 500 MiB / 1.500 trang.');
 const constrained=device.mobile||((device.memory??8)<=4),maxPages=constrained?500:1500;
 if(kind==='native-split'&&bytes>nativeSplitSourceLimit(constrained))throw Error('Tách PDF gốc: tối đa '+(constrained?40:100)+' MiB trên thiết bị này.');
 const avg=bytes/pages;
 const batchSize=constrained?(avg>400_000||kind==='pdf-images'?5:10):(avg>800_000||kind==='pdf-images'?10:25);
 return {batchSize,maxPages,maxPixels:constrained?4_500_000:7_000_000,maxPartBytes:(constrained?24:48)*1024*1024,constrained}
}
export function largePages(range:string,count:number,max:number){
 if(!Number.isInteger(count)||count<1||count>1500)throw Error('Số trang không hợp lệ.');
 const set=new Set<number>();
 if(!range.trim()){if(count>max)throw Error('Chọn tối đa '+max+' trang cho một công việc.');return Array.from({length:count},(_,i)=>i)}
 for(const token of range.split(',')){
  const m=token.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if(!m)throw Error('Nhập trang như 1, 3-5.');
  const a=Number(m[1]),b=Number(m[2]??m[1]);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<1||b<a||b>count)throw Error('Phạm vi nằm ngoài tài liệu.');
  for(let i=a;i<=b;i++)set.add(i-1);
 }
 if(!set.size||set.size>max)throw Error('Chọn tối đa '+max+' trang cho một công việc.');
 return [...set].sort((a,b)=>a-b)
}
export function makeLargeUnits(indices:readonly number[],size:number){
 if(!Number.isInteger(size)||size<1||size>50||!indices.length||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0))throw Error('Kế hoạch chia đoạn không hợp lệ.');
 return Array.from({length:Math.ceil(indices.length/size)},(_,i)=>indices.slice(i*size,(i+1)*size))
}
export function sameLargePages(units:readonly (readonly number[])[],indices:readonly number[]){
 return units.flat().length===indices.length&&units.flat().every((p,i)=>p===indices[i])
}
export function partFilename(kind:LargeKind,units:readonly (readonly number[])[],index:number){
 const page=units[index],extension=kind==='ocr-txt'||kind==='native-txt'?'txt':kind==='pdf-images'?'zip':'pdf';
 return 'hepi-'+(kind==='ocr-txt'?'ocr':kind==='native-txt'?'text':kind==='pdf-images'?'anh':kind==='native-split'?'tach':'nen')+'-'+String(index+1).padStart(3,'0')+'-trang-'+(page[0]+1)+'-'+(page.at(-1)!+1)+'.'+extension;
}

/** V0.10.10 could silently reorder/deduplicate a workspace OCR stage or
 * lose catalog data in an edited native split. Do not resume those old draft
 * identities as current. Stored outputs remain available under their old job. */
export function workspaceLargePlanTag(kind:LargeKind,pristineNative:boolean){
 if(kind==='pdf-images')return 'workspace-image-plan-v1';
 const version=kind==='ocr-txt'||kind==='native-split'&&!pristineNative?2:1;
 return 'workspace-'+kind+'-plan-v'+version;
}
