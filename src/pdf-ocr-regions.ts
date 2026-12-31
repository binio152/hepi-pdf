import type {Rect} from './pdf-text-geometry.ts';
type Matrix=[number,number,number,number,number,number];
type Ops=Record<'save'|'restore'|'transform'|'paintImageXObject'|'paintInlineImageXObject'|'paintImageMaskXObject'|'paintImageMaskXObjectGroup'|'paintInlineImageXObjectGroup'|'paintImageXObjectRepeat'|'paintImageMaskXObjectRepeat'|'paintSolidColorImageMask'|'paintFormXObjectBegin'|'paintFormXObjectEnd'|'beginGroup'|'endGroup'|'beginAnnotation'|'endAnnotation'|'paintXObject',number>;
const identity:Matrix=[1,0,0,1,0,0];
const multiply=(a:Matrix,b:Matrix):Matrix=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
type Viewport={width:number;height:number;convertToViewportPoint:(x:number,y:number)=>number[]};
export type OcrRegionPlan={kind:'none'|'full'|'regions';regions:Rect[]};
const full:OcrRegionPlan={kind:'full',regions:[]};
export function planImageOcr(letters:number,fnArray:readonly number[],argsArray:readonly unknown[],ops:Ops,viewport:Viewport):OcrRegionPlan{
 if(letters===0)return full;
 const simple=[ops.paintImageXObject,ops.paintInlineImageXObject,ops.paintImageMaskXObject];
 const complex=[ops.paintImageMaskXObjectGroup,ops.paintInlineImageXObjectGroup,ops.paintImageXObjectRepeat,ops.paintImageMaskXObjectRepeat,ops.paintSolidColorImageMask,ops.paintXObject];
 const hasImage=fnArray.some(op=>simple.includes(op)||complex.includes(op));
 if(!hasImage)return {kind:'none',regions:[]};
 if(fnArray.some(op=>complex.includes(op)||[ops.paintFormXObjectBegin,ops.paintFormXObjectEnd,ops.beginGroup,ops.endGroup,ops.beginAnnotation,ops.endAnnotation].includes(op)))return full;
 let matrix=identity;const stack:Matrix[]=[],regions:Rect[]=[];
 for(let i=0;i<fnArray.length;i++){
  const op=fnArray[i];if(op===ops.save)stack.push(matrix);else if(op===ops.restore){const prior=stack.pop();if(!prior)return full;matrix=prior}
  else if(op===ops.transform){const args=argsArray[i];if(!Array.isArray(args)||args.length!==6||args.some(n=>!Number.isFinite(n)))return full;matrix=multiply(matrix,args as Matrix)}
  else if(simple.includes(op)){
   const points=[[0,0],[1,0],[1,1],[0,1]].map(([x,y])=>viewport.convertToViewportPoint(matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]));
   const xs=points.map(p=>p[0]/viewport.width),ys=points.map(p=>p[1]/viewport.height);
   if([...xs,...ys].some(n=>!Number.isFinite(n)))return full;
   const l=Math.max(0,Math.min(...xs)-.015),t=Math.max(0,Math.min(...ys)-.015),r=Math.min(1,Math.max(...xs)+.015),b=Math.min(1,Math.max(...ys)+.015);
   if(r>l&&b>t){let q={x:l,y:t,width:r-l,height:b-t};for(let j=regions.length-1;j>=0;j--){const p=regions[j];if(q.x<=p.x+p.width&&p.x<=q.x+q.width&&q.y<=p.y+p.height&&p.y<=q.y+q.height){const x=Math.min(q.x,p.x),y=Math.min(q.y,p.y);q={x,y,width:Math.max(q.x+q.width,p.x+p.width)-x,height:Math.max(q.y+q.height,p.y+p.height)-y};regions.splice(j,1)}}regions.push(q)}
  }
 }
 if(!regions.length||regions.length>6||regions.reduce((s,r)=>s+r.width*r.height,0)>.65)return full;
 return {kind:'regions',regions};
}
