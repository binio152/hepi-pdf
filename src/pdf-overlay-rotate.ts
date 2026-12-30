import type {Overlay} from './pdf-engine.ts';
import {rotateDraftCrop,type DraftCrop} from './pdf-workspace-math.ts';
export type PageTurn=90|-90|180|270;
type Point={x:number;y:number};
type Rect=Point&{width:number;height:number};
const normalize=(turn:number)=>((turn%360)+360)%360;
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function rotateOverlayPoint(p:Point,turn:PageTurn):Point{
 switch(normalize(turn)){case 90:return{x:clamp(1-p.y),y:clamp(p.x)};case 180:return{x:clamp(1-p.x),y:clamp(1-p.y)};case 270:return{x:clamp(p.y),y:clamp(1-p.x)};default:return {...p}}
}
export function rotateOverlayRect(r:Rect,turn:PageTurn):Rect{
 if(![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1+1e-6||r.y+r.height>1+1e-6)throw Error('Có vùng chú thích không hợp lệ; chưa xoay trang.');
 const corners=[r,{x:r.x+r.width,y:r.y},{x:r.x,y:r.y+r.height},{x:r.x+r.width,y:r.y+r.height}].map(p=>rotateOverlayPoint(p,turn));
 const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
 return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}
}
export const canRotateOverlay=(o:Overlay)=>['cover','rect','highlight','ink','signature'].includes(o.kind);
export function rotateDraftPage<P extends {rotation:number;width:number;height:number;crop?:DraftCrop;overlays:Overlay[]}>(page:P,turn:PageTurn=90):P{
 if(page.overlays.some(a=>!canRotateOverlay(a)))throw Error('Trang có chữ hoặc ảnh đã thêm. Chưa hỗ trợ xoay cùng chữ/ảnh; hãy bỏ chú thích đó trước. Vùng che, tô sáng, khung và nét vẽ có thể xoay.');
 const rotation=normalize(page.rotation+turn),steps=normalize(turn)/90;let crop=page.crop;
 for(let i=0;i<steps;i++)crop=rotateDraftCrop(crop);
 const overlays=page.overlays.map(a=>'points'in a?{...a,points:a.points.map(p=>rotateOverlayPoint(p,turn))}:
  (a.kind==='cover'||a.kind==='rect'||a.kind==='highlight')?{...a,...rotateOverlayRect(a,turn)}:a);
 return {...page,rotation,crop,width:steps%2?page.height:page.width,height:steps%2?page.width:page.height,overlays} as P
}
