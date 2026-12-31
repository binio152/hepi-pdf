export type ExportCount={done:number;total:number};
/** Display current raster work separately from durable, checkpointed pages.
 * No percentages are calculated from time, estimates or unverified output. */
export function displayedSecurePages(total:number,verified:number,rendered:number|null,working:boolean):ExportCount|undefined{
 if(!Number.isInteger(total)||total<1)return undefined;
 const bounded=(count:number)=>Math.max(0,Math.min(total,Number.isFinite(count)?Math.floor(count):0));
 const saved=bounded(verified);
 if(working&&rendered===null&&saved===0)return undefined;
 return {done:working?Math.max(saved,bounded(rendered??0)):saved,total};
}
export function exportPercentage({done,total}:ExportCount){
 const value=Math.max(0,Math.min(100,done/Math.max(1,total)*100));
 return (value>0&&value<1?value.toFixed(1):Math.floor(value).toString())+'%';
}
