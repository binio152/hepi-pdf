import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
/** A local text-only, nonmodal help popover. Hover/focus previews; click pins;
 * tap works on touch. Portal keeps it inside the viewport, outside scroll rails. */
let lastDismissed=0;
export function HelpTip({title,children}:{title:string;children:ReactNode}){
 const id=useId(),anchor=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [open,setOpen]=useState(false),[pinned,setPinned]=useState(false),[pos,setPos]=useState({x:8,y:8});
 const cancel=()=>{if(timer.current){clearTimeout(timer.current);timer.current=null}};
 const hide=()=>{lastDismissed=performance.now();cancel();setOpen(false);setPinned(false)};
 const preview=()=>{cancel();setOpen(true)};
 const leave=()=>{cancel();if(!pinned)timer.current=setTimeout(()=>setOpen(false),200)};
 useEffect(()=>()=>{cancel()},[]);
 useLayoutEffect(()=>{if(!open||!anchor.current||!popup.current)return;
  const layout=()=>{const a=anchor.current?.getBoundingClientRect(),p=popup.current?.getBoundingClientRect();if(!a||!p)return;const width=document.documentElement.clientWidth,height=document.documentElement.clientHeight;const x=Math.max(8,Math.min(width-p.width-8,a.right-p.width));const below=a.bottom+8,above=a.top-p.height-8;setPos({x,y:Math.max(8,Math.min(height-p.height-8,below+p.height<=height-8?below:above))})};layout();
  window.addEventListener('resize',layout);window.addEventListener('scroll',layout,true);return()=>{window.removeEventListener('resize',layout);window.removeEventListener('scroll',layout,true)}
 },[open]);
 useEffect(()=>{if(!open)return;
  const outside=(e:PointerEvent)=>{if(!anchor.current?.contains(e.target as Node)&&!popup.current?.contains(e.target as Node))hide()};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();const inside=popup.current?.contains(document.activeElement);if(inside)anchor.current?.focus();hide()}};
  window.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',key,true);
  return()=>{window.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key,true)}
 },[open]);
 return <><button ref={anchor} type="button" className="help-icon" aria-label={'Trợ giúp: '+title} aria-expanded={open} aria-controls={open?id:undefined} aria-describedby={open?id+'-body':undefined} onFocus={preview} onBlur={e=>{if(!popup.current?.contains(e.relatedTarget as Node))leave()}} onPointerEnter={e=>{if(e.pointerType!=='touch'&&performance.now()-lastDismissed>250)preview()}} onPointerLeave={e=>{if(e.pointerType!=='touch')leave()}} onClick={()=>{cancel();if(pinned)hide();else{setPinned(true);setOpen(true)}}}><span aria-hidden="true">?</span></button>
 {open&&createPortal(<div ref={popup} id={id} role="dialog" aria-label={title} className="help-popover" style={{left:pos.x,top:pos.y}} onPointerEnter={cancel} onPointerLeave={leave} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node)&&e.relatedTarget!==anchor.current)leave()}}><div className="help-popover-head"><strong>{title}</strong><button type="button" aria-label="Đóng trợ giúp" onClick={()=>{hide();anchor.current?.focus();/* focus opens preview; close after that focus event */setOpen(false)}}>×</button></div><div id={id+'-body'}>{children}</div></div>,document.body)}</>
}
