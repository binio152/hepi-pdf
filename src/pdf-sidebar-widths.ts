export type Side='left'|'right';
export type SidebarWidths={left:number;right:number};
export const CENTER_MIN=400, LEFT_MIN=120, RIGHT_MIN=220;
const ceil=(value:number,min:number,max:number)=>Math.round(Math.max(min,Math.min(value,max)));
export function sidebarDefaults(width:number,advanced:boolean):SidebarWidths{
 return advanced?(width<=1100?{left:128,right:Math.round(248*1.4)}:{left:156,right:Math.round(272*1.4)}):
 width<=930?{left:125,right:Math.round(220*1.4)}:{left:172,right:Math.round(260*1.4)};
}
export function sidebarLimits(width:number,widths:SidebarWidths,side:Side){
 const min=side==='left'?LEFT_MIN:RIGHT_MIN;
 return {min,max:Math.max(min,Math.min(side==='left'?360:640,width-CENTER_MIN-widths[side==='left'?'right':'left']))};
}
/** Clamp preferred widths on narrow desktop resize without mutating preferences. */
export function resolveSidebarWidths(width:number,preferred:SidebarWidths):SidebarWidths{
 const budget=Math.max(LEFT_MIN+RIGHT_MIN,width-CENTER_MIN);
 let left=ceil(preferred.left,LEFT_MIN,Math.min(360,budget-RIGHT_MIN));
 const right=ceil(preferred.right,RIGHT_MIN,Math.min(640,budget-left));
 left=ceil(left,LEFT_MIN,Math.min(360,budget-right));
 return {left,right};
}
export function resizeSidebar(width:number,widths:SidebarWidths,side:Side,value:number):SidebarWidths{
 const {min,max}=sidebarLimits(width,widths,side);
 return {...widths,[side]:ceil(value,min,max)};
}
