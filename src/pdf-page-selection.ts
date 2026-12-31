export type Point={x:number;y:number};
export type SelectionBox={left:number;top:number;right:number;bottom:number};
export function selectionBox(a:Point,b:Point):SelectionBox{return {left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)}}
export function selectedByBox(box:SelectionBox,items:readonly {id:string;rect:SelectionBox}[]):Set<string>{return new Set(items.filter(({rect})=>box.left<rect.right&&box.right>rect.left&&box.top<rect.bottom&&box.bottom>rect.top).map(item=>item.id))}
export function selectedByClick(ids:readonly string[],old:ReadonlySet<string>,current:string,anchor:string|undefined,target:string,modifiers:{toggle:boolean;range:boolean},inMode:boolean):Set<string>{
 if(modifiers.range){const a=ids.indexOf(anchor??'')>=0?ids.indexOf(anchor!):ids.indexOf(current),b=ids.indexOf(target);if(a>=0&&b>=0)return new Set([...(modifiers.toggle?old:[]),...ids.slice(Math.min(a,b),Math.max(a,b)+1)])}
 const next=new Set(inMode?old:[current]);if(next.has(target))next.delete(target);else next.add(target);return next;
}
