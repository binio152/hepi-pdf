export type TextRun={str:string;transform:readonly number[];width:number;height:number;dir?:string;hasEOL?:boolean;fontName?:string};
export type TextStyle={ascent?:number;descent?:number;fontFamily?:string};
type RunSegment={run:TextRun;start:number;end:number};
export type TextLine={text:string;segments:RunSegment[]};
export type Rect={x:number;y:number;width:number;height:number};
export type Viewport={width:number;height:number;convertToViewportPoint:(x:number,y:number)=>number[]};
const finite=(n:number)=>Number.isFinite(n);
const norm=(a:number,b:number)=>Math.hypot(a,b);
const fontHeight=(run:TextRun)=>Math.max(.1,Math.abs(run.height)||0,norm(run.transform[2],run.transform[3]));
function lineContinuation(a:TextRun,b:TextRun):{join:boolean;space:boolean}{
 if(a.hasEOL||a.dir==='rtl'||b.dir==='rtl'||a.dir==='ttb'||b.dir==='ttb')return {join:false,space:false};
 const [ax,ay,,,x,y]=a.transform,[bx,by,,,xx,yy]=b.transform;
 const len=norm(ax,ay),next=norm(bx,by);if(len<.01||next<.01)return {join:false,space:false};
 const ux=ax/len,uy=ay/len,alignment=(ux*bx+uy*by)/next;
 const dx=xx-x,dy=yy-y,along=dx*ux+dy*uy,perp=Math.abs(-dx*uy+dy*ux);
 const h=Math.max(fontHeight(a),fontHeight(b)),gap=along-Math.abs(a.width);
 // Same physical baseline, compatible orientation and tightly adjacent runs.
 // A large gap means a separate column/field rather than a continuation.
 if(alignment<.98||perp>h*.42||gap>h*1.6||gap< -h*.55)return {join:false,space:false};
 return {join:true,space:gap>h*.12&&!/\s$/.test(a.str)&&!/^\s/.test(b.str)};
}
export function groupTextRuns(runs:TextRun[]):TextLine[]{
 const lines:TextLine[]=[];let line:TextLine={text:'',segments:[]};let previous:TextRun|null=null;
 const flush=()=>{if(line.segments.length)lines.push(line);line={text:'',segments:[]};previous=null};
 for(const run of runs){
  if(!run.str){if(run.hasEOL)flush();continue}
  if(run.transform.length<6||!run.transform.slice(0,6).every(finite)||!finite(run.width)||!finite(run.height)){flush();continue}
  if(previous){const relation=lineContinuation(previous,run);if(!relation.join)flush();else if(relation.space)line.text+=' '}
  const start=line.text.length;line.text+=run.str;line.segments.push({run,start,end:line.text.length});previous=run;
  if(run.hasEOL)flush();
 }
 flush();return lines;
}
export function union(rects:Rect[]):Rect|null{
 if(!rects.length)return null;
 const x=Math.min(...rects.map(r=>r.x)),y=Math.min(...rects.map(r=>r.y)),right=Math.max(...rects.map(r=>r.x+r.width)),bottom=Math.max(...rects.map(r=>r.y+r.height));
 return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:null;
}
export function normalizeRect(r:Rect,viewport:Viewport,pad=1.5):Rect|null{
 const left=Math.max(0,r.x-pad),top=Math.max(0,r.y-pad),right=Math.min(viewport.width,r.x+r.width+pad),bottom=Math.min(viewport.height,r.y+r.height+pad);
 if(right<=left||bottom<=top||![left,top,right,bottom].every(finite))return null;
 return {x:left/viewport.width,y:top/viewport.height,width:(right-left)/viewport.width,height:(bottom-top)/viewport.height};
}
let measureContext:CanvasRenderingContext2D|null|undefined;
function fractionByFont(run:TextRun,start:number,end:number,style?:TextStyle,conservative=true){
 if(start<=0&&end>=run.str.length)return {start:0,end:1};
 // PDF.js publishes one width per run, not per glyph. Approximate the
 // selected substring using canvas font metrics; allow conservative extra
 // coverage where exact glyph advances are unavailable. RTL/vertical and
 // very long runs prefer the entire run rather than risking missed digits.
 if(run.dir==='rtl'||run.dir==='ttb'||conservative&&run.str.length>95)return {start:0,end:1};
 let left=start/run.str.length,right=end/run.str.length;
 try{
  if(typeof document!=='undefined'){
   const ctx=measureContext??(measureContext=document.createElement('canvas').getContext('2d'));
   if(ctx){ctx.font='16px '+(style?.fontFamily||'sans-serif');const total=ctx.measureText(run.str).width;
    if(total>0){left=ctx.measureText(run.str.slice(0,start)).width/total;right=ctx.measureText(run.str.slice(0,end)).width/total}}
  }
 }catch{/* Conservative proportional fallback below. */}
 const uncertainty=conservative?Math.max(.018,Math.min(.12,fontHeight(run)*.45/Math.max(.1,Math.abs(run.width)))):Math.min(.025,fontHeight(run)*.08/Math.max(.1,Math.abs(run.width)));
 return {start:Math.max(0,left-uncertainty),end:Math.min(1,right+uncertainty)};
}
function textRect(run:TextRun,start:number,end:number,viewport:Viewport,style?:TextStyle,conservative=true):Rect|null{
 const [a,b,c,d,e,f]=run.transform,baseline=norm(a,b),vertical=norm(c,d);
 if(baseline<.001||vertical<.001)return null;
 const ux=a/baseline,uy=b/baseline,vx=c/vertical,vy=d/vertical;
 const h=fontHeight(run),width=Math.abs(run.width);
 if(width<.001)return null;
 const fraction=fractionByFont(run,start,end,style,conservative);
 // PDF font data can report unusual ascent/descent. Cover at least normal
 // digit height and descender region, with extra padding for uncertainty.
 const ascent=Math.min(1.55,Math.max(.95,style?.ascent??.95))*h,descent=Math.max(-.65,Math.min(-.25,style?.descent??-.25))*h;
 const points:number[][]=[];
 for(const along of [fraction.start*width,fraction.end*width])for(const up of [descent,ascent]){
  points.push(viewport.convertToViewportPoint(e+ux*along+vx*up,f+uy*along+vy*up));
 }
 if(points.some(p=>!p.slice(0,2).every(finite)))return null;
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 return {x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)};
}

/** Union of matched substring boxes across a physical line. Phone covers
 * use conservative geometry; search highlights use narrower padding. */
export function textRangeRect(line:TextLine,startOffset:number,endOffset:number,styles:Record<string,TextStyle>,viewport:Viewport,conservative=true):Rect|null{
 const boxes:Rect[]=[];
 for(const segment of line.segments){
  const start=Math.max(startOffset,segment.start),end=Math.min(endOffset,segment.end);
  if(end<=start)continue;
  const box=textRect(segment.run,start-segment.start,end-segment.start,viewport,styles[segment.run.fontName??''],conservative);
  if(box)boxes.push(box);
 }
 const complete=union(boxes);
 return complete?normalizeRect(complete,viewport,conservative?1.8:.75):null;
}
export const isTextRun=(item:unknown):item is TextRun=>!!item&&typeof item==='object'&&'str' in item&&typeof item.str==='string'&&'transform' in item&&Array.isArray(item.transform)&&'width' in item&&typeof item.width==='number'&&'height' in item&&typeof item.height==='number';
