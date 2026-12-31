import type {DeviceBudget,LargeKind} from './pdf-large-plan.ts';
import {secureStageSize} from './pdf-secure-job-identity.ts';
const MiB=1024*1024;
/** Prefer durable jobs before a direct export hits its hard limit. Whole-document
 * transforms are deliberately excluded: splitting can lose forms/navigation. */
export type AutoStageRequest={mode:string;format?:string;compression?:string;splitMode?:string;pages:number;bytes:number;device:DeviceBudget;pristineNative?:boolean};
export function automaticStageKind(r:AutoStageRequest):LargeKind|null{
 const constrained=r.device.mobile||(r.device.memory??8)<=4;
 const large=r.pages>(constrained?40:75)||r.bytes>(constrained?32:64)*MiB;
 if(r.mode==='toimage')return 'pdf-images';
 // Explicit split-all automatically produces every part even for a small PDF.
 // Keep the conservative original-source memory cap; edited page plans use
 // the existing copy safety checks rather than replaying raw source pages.
 if(r.mode==='split'&&r.splitMode==='chunks'&&r.bytes<=(constrained?40:100)*MiB&&r.pages<=(constrained?500:1500))return 'native-split';
 if(!large)return null;
 if(r.mode==='ocr'&&r.format==='txt')return 'ocr-txt';
 if(r.mode==='textout'&&r.format==='txt')return 'native-txt';
 if(r.mode==='compress'&&['low','medium','high','scan'].includes(r.compression??''))return 'raster-pdf';
 if(r.mode==='images'&&r.compression==='scan')return 'raster-pdf';
 return null;
}
export function automaticSecureStage(bytes:number,pages:number,device:DeviceBudget,mixedEdits=false){
 const size=secureStageSize(bytes,pages,device.memory,device.mobile,mixedEdits);
 // Beyond one comfortable raster part, use durable stages instead of a
 // direct export that could exhaust its in-memory output budget.
 return pages>size||bytes>(device.mobile||(device.memory??8)<=4?40:80)*MiB;
}
