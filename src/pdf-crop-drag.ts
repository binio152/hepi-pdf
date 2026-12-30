/** Percent margins, relative to the visible base page (including its
 * committed crop/rotation). Draft handle motion never changes PDF geometry. */
export type CropMargins={left:number;top:number;right:number;bottom:number};
export type CropSide=keyof CropMargins;
export type CropHandle=CropSide|'top-left'|'top-right'|'bottom-left'|'bottom-right'|'move';
const opposite:Record<CropSide,CropSide>={left:'right',right:'left',top:'bottom',bottom:'top'};
type CropLimits={x:number;y:number};
const round=(n:number)=>Math.round(n*100)/100;
export function cropLimits(width:number,height:number):CropLimits{
 // Keep at least 10% of each base dimension, and >=1 visible PDF point.
 const minimum=(n:number)=>Math.max(10,Math.min(100,Math.ceil(10000/Math.max(1,n))/100));
 return {x:minimum(width),y:minimum(height)};
}
export function maxCropMargin(m:CropMargins,side:CropSide,limits:CropLimits){
 const min=side==='left'||side==='right'?limits.x:limits.y;
 return Math.max(0,round(100-min-m[opposite[side]]));
}
export function setCropMargin(m:CropMargins,side:CropSide,value:number,limits:CropLimits):CropMargins{
 if(!Number.isFinite(value))return m;
 const clamped=Math.max(0,Math.min(maxCropMargin(m,side,limits),round(value)));
 return {...m,[side]:clamped};
}
/** Delta is physical pointer movement as % of unchanged preview width/height. */
export function dragCropMargins(start:CropMargins,handle:CropHandle,dx:number,dy:number,limits:CropLimits):CropMargins{
 if(!Number.isFinite(dx)||!Number.isFinite(dy))return start;
 if(handle==='move'){
  const x=round(Math.max(-start.left,Math.min(start.right,dx))),y=round(Math.max(-start.top,Math.min(start.bottom,dy)));
  return {left:round(start.left+x),right:round(start.right-x),top:round(start.top+y),bottom:round(start.bottom-y)};
 }
 let next=start;
 if(handle.includes('left'))next=setCropMargin(next,'left',start.left+dx,limits);
 if(handle.includes('right'))next=setCropMargin(next,'right',start.right-dx,limits);
 if(handle.includes('top'))next=setCropMargin(next,'top',start.top+dy,limits);
 if(handle.includes('bottom'))next=setCropMargin(next,'bottom',start.bottom-dy,limits);
 return next;
}
