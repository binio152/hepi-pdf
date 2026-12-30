import {useEffect,useRef,useState,type CSSProperties,type ReactNode,type PointerEvent} from 'react';
import {resolveSidebarWidths,resizeSidebar,sidebarDefaults,sidebarLimits,type Side,type SidebarWidths} from './pdf-sidebar-widths';
/** The existing 3-column editor uses CSS variables; drawers ignore them. */
export default function ResizableWorkspace({advanced,children}:{advanced:boolean;children:ReactNode}){
 const container=useRef<HTMLDivElement>(null),[width,setWidth]=useState(()=>window.innerWidth);
 const [preferred,setPreferred]=useState<SidebarWidths|null>(null);
 const [dragging,setDragging]=useState<Side|null>(null);
 const drag=useRef<{side:Side;pointer:number;x:number;start:SidebarWidths}|null>(null);
 useEffect(()=>{
  const element=container.current;if(!element)return;
  const observer=new ResizeObserver(entries=>{const w=entries[0]?.contentRect.width;if(w&&w>0){setWidth(w);if(w<901){drag.current=null;setDragging(null)}}});
  observer.observe(element);return()=>observer.disconnect()
 },[]);
 const widths=resolveSidebarWidths(width,preferred??sidebarDefaults(width,advanced));
 const adjust=(side:Side,value:number)=>setPreferred(resizeSidebar(width,widths,side,value));
 function start(e:PointerEvent<HTMLDivElement>,side:Side){
  if(e.button!==0||!e.isPrimary||width<901)return;
  e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
  drag.current={side,pointer:e.pointerId,x:e.clientX,start:widths};setDragging(side)
 }
 function move(e:PointerEvent<HTMLDivElement>){
  const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
  setPreferred(resizeSidebar(width,resolveSidebarWidths(width,d.start),d.side,d.start[d.side]+(e.clientX-d.x)*(d.side==='left'?1:-1)))
 }
 function stop(e:PointerEvent<HTMLDivElement>){
  if(drag.current?.pointer===e.pointerId){drag.current=null;setDragging(null)}
 }
 const style={'--pdf-left-width':widths.left+'px','--pdf-right-width':widths.right+'px'} as CSSProperties;
 return <div ref={container} className={'workspace resizable-workspace'+(dragging?' sidebar-resizing':'')} style={style}>{children}
 {(['left','right'] as const).map(side=>{const limits=sidebarLimits(width,widths,side);return <div key={side} className={'sidebar-resizer sidebar-resizer-'+side} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={side==='left'?'Đổi độ rộng bảng trang':'Đổi độ rộng bảng công cụ'} aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={widths[side]} aria-valuetext={widths[side]+' pixel'} onPointerDown={e=>start(e,side)} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onKeyDown={e=>{
  const amount=e.shiftKey?40:10;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();adjust(side,widths[side]+(e.key==='ArrowRight'?amount:-amount)*(side==='left'?1:-1))}
  else if(e.key==='Home'||e.key==='End'){e.preventDefault();adjust(side,e.key==='Home'?limits.min:limits.max)}
 }} />})}
 </div>
}
