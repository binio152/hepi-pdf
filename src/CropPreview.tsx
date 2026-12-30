import React,{useRef,type PointerEvent as ReactPointerEvent,type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {cropLimits,dragCropMargins,type CropMargins,type CropHandle} from './pdf-crop-drag';
type Props={margins:CropMargins;onChange:(next:CropMargins)=>void;width:number;height:number;disabled?:boolean};
const handles:readonly {id:CropHandle;label:string}[]=[
 {id:'top',label:'Kéo lề trên'},{id:'bottom',label:'Kéo lề dưới'},{id:'left',label:'Kéo lề trái'},{id:'right',label:'Kéo lề phải'},
 {id:'top-left',label:'Kéo góc trên trái'},{id:'top-right',label:'Kéo góc trên phải'},{id:'bottom-left',label:'Kéo góc dưới trái'},{id:'bottom-right',label:'Kéo góc dưới phải'},
 {id:'move',label:'Di chuyển khung cắt'}
];
const clampedPosition=(p:number)=>'clamp(12px, '+p+'%, calc(100% - 12px))';
export function CropPreview({margins,onChange,width,height,disabled=false}:Props){
 const root=useRef<HTMLDivElement>(null),active=useRef<{id:number;handle:CropHandle;x:number;y:number;w:number;h:number;start:CropMargins}|null>(null);
 const limits=cropLimits(width,height);
 function begin(e:ReactPointerEvent<HTMLButtonElement>,handle:CropHandle){
  if(disabled||e.button!==0||active.current||!root.current)return;
  const rect=root.current.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return;
  e.preventDefault();e.stopPropagation();
  active.current={id:e.pointerId,handle,x:e.clientX,y:e.clientY,w:rect.width,h:rect.height,start:{...margins}};
  e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
 }
 function move(e:ReactPointerEvent<HTMLButtonElement>){
  const a=active.current;if(!a||a.id!==e.pointerId)return;
  e.preventDefault();e.stopPropagation();
  if(!disabled)onChange(dragCropMargins(a.start,a.handle,(e.clientX-a.x)/a.w*100,(e.clientY-a.y)/a.h*100,limits));
 }
 function finish(e:ReactPointerEvent<HTMLButtonElement>,cancel=false){
  const a=active.current;if(!a||a.id!==e.pointerId)return;e.stopPropagation();
  if(cancel||disabled)onChange(a.start);else move(e);
  active.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
 }
 function key(e:ReactKeyboardEvent<HTMLButtonElement>,handle:CropHandle){
  if(disabled)return;
  if(e.key==='Escape'&&active.current){onChange(active.current.start);const id=active.current.id;active.current=null;if(e.currentTarget.hasPointerCapture(id))e.currentTarget.releasePointerCapture(id);e.preventDefault();e.stopPropagation();return}
  const step=e.shiftKey?5:1,dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;
  if(!dx&&!dy)return;e.preventDefault();e.stopPropagation();onChange(dragCropMargins(margins,handle,dx,dy,limits));
 }
 const midX=(margins.left+100-margins.right)/2,midY=(margins.top+100-margins.bottom)/2;
 return <div className="crop-overlay" ref={root} role="group" aria-label="Khung cắt lề, dùng phím mũi tên để chỉnh">
  <div className="crop-preview" aria-hidden="true" style={{left:margins.left+'%',top:margins.top+'%',right:margins.right+'%',bottom:margins.bottom+'%'}}/>
  {handles.map(({id,label})=>{
   const x=id.includes('left')?margins.left:id.includes('right')?100-margins.right:midX,y=id.includes('top')?margins.top:id.includes('bottom')?100-margins.bottom:midY;
   return <button key={id} type="button" className={'crop-handle crop-handle-'+id} aria-label={label} title={label+' (mũi tên; Shift = 5%)'} style={{left:clampedPosition(x),top:clampedPosition(y)}} disabled={disabled}
    onPointerDown={e=>begin(e,id)} onPointerMove={move} onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)}
    onLostPointerCapture={e=>{if(active.current?.id===e.pointerId)active.current=null}}
    onKeyDown={e=>key(e,id)}><span aria-hidden="true">{id==='move'?'✥':''}</span></button>
  })}
 </div>
}
