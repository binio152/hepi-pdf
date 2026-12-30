import type {JobManifest} from './pdf-local-jobs.ts';
import {largePages,sameLargePages,type LargeKind} from './pdf-large-plan.ts';

/** The UI must not adopt an unrelated replacement created by another tab.
 * Compare the observed manifest before processing, not only the source hash.
 * The store itself still takes the exclusive lock and verifies every part. */
export function assertExpectedLargeJob(expected:JobManifest|null,current:JobManifest|null){
 const same=expected===null&&current===null||!!expected&&!!current
  &&expected.id===current.id&&expected.createdAt===current.createdAt&&expected.kind===current.kind
  &&expected.source===current.source&&expected.params===current.params
  &&JSON.stringify(expected.units)===JSON.stringify(current.units)
  &&expected.parts.length===current.parts.length
  &&expected.parts.every((part,i)=>part.size===current.parts[i].size&&part.sha256===current.parts[i].sha256&&part.type===current.parts[i].type);
 if(!same)throw Error('Tiến trình đã thay đổi ở tab khác. Hãy kiểm tra lại công việc đang hiển thị trước khi tiếp tục.');
}

export function savedLargeJobPresentation(job:JobManifest|null,sourceHash:string|null,initialKind?:LargeKind,draft?:{count:number;range:string;format:'jpeg'|'png';kind?:LargeKind;options?:{language?:string;enhance?:string;quality?:string}},savedFormat?:'jpeg'|'png',savedOptions?:{language?:string;enhance?:string;quality?:string}){
 if(!job)return {matched:false,mismatched:false,requestedConflict:false,oldResult:false};
 const matched=sourceHash!==null&&sourceHash===job.source;
 const mismatched=sourceHash!==null&&!matched||!!draft&&job.kind!==(draft.kind??'pdf-images');
 let requestedConflict=!!initialKind&&job.kind!==initialKind;
 if(draft&&job.kind===(draft.kind??'pdf-images')){
  try{requestedConflict ||= (job.kind==='pdf-images'&&savedFormat!==draft.format)||!sameLargePages(job.units,largePages(draft.range,draft.count,1500))||Object.entries(draft.options??{}).some(([key,value])=>savedOptions?.[key as keyof typeof savedOptions]!==value)}
  catch{requestedConflict=true}
 }
 // Never present an unverified or differently configured saved output as
 // the result of the current selection/draft. It remains explicitly downloadable.
 return {matched,mismatched,requestedConflict,oldResult:!matched||requestedConflict};
}

/** Automatic download is foreground-only and never triggered on restoration. */
export function shouldAutoDownload(job:JobManifest,signal:AbortSignal,live:boolean,visibility:string){return live&&!signal.aborted&&visibility==='visible'&&job.units.length>0&&job.parts.length===job.units.length}

/** Paused and completed conflicts share the same explicit restart route. */
export function hasDraftRestartConflict(job:JobManifest|null,draft:boolean,loading:boolean,oldResult:boolean){return !!job&&draft&&!loading&&oldResult}
