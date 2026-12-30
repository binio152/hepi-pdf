export const MAX_CANVAS_PIXELS=12_000_000;
export const MAX_CANVAS_SIDE=8192;
export type RenderBounds={scale?:number;maxWidth?:number;maxHeight?:number;maxPixels?:number};
const finitePositive=(value:number|undefined,fallback:number)=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:fallback;
/** PDF dimensions are physical viewport points. Bound both total pixels and
 * each side, including unusually wide/long pages. */
export function calculateRenderSize(pageWidth:number,pageHeight:number,options:RenderBounds={}){
 if(!Number.isFinite(pageWidth)||!Number.isFinite(pageHeight)||pageWidth<=0||pageHeight<=0)throw Error('Kích thước trang PDF không hợp lệ.');
 const maxWidth=Math.max(1,Math.min(MAX_CANVAS_SIDE,Math.floor(finitePositive(options.maxWidth,MAX_CANVAS_SIDE))));
 const maxHeight=Math.max(1,Math.min(MAX_CANVAS_SIDE,Math.floor(finitePositive(options.maxHeight,MAX_CANVAS_SIDE))));
 const maxPixels=Math.max(1,Math.min(MAX_CANVAS_PIXELS,Math.floor(finitePositive(options.maxPixels,MAX_CANVAS_PIXELS))));
 const requested=finitePositive(options.scale,1.5);
 // Divide individually before square-root to avoid overflowing multiplication.
 let scale=Math.min(requested,maxWidth/pageWidth,maxHeight/pageHeight,Math.sqrt(maxPixels/pageWidth/pageHeight));
 if(!Number.isFinite(scale)||scale<=0)throw Error('Không thể hiển thị kích thước trang này.');
 let width=Math.max(1,Math.min(maxWidth,Math.floor(pageWidth*scale)));
 let height=Math.max(1,Math.min(maxHeight,Math.floor(pageHeight*scale)));
 // Extremely narrow pages may floor one dimension to 1 even when the
 // theoretical area is lower; cap the other side as well.
 if(width*height>maxPixels){if(width>=height){width=Math.max(1,Math.floor(maxPixels/height));scale=Math.min(scale,width/pageWidth)}else{height=Math.max(1,Math.floor(maxPixels/width));scale=Math.min(scale,height/pageHeight)}}
 return {width,height,scale,pageWidth,pageHeight};
}
export function normalizeRotation(rotation=0){
 if(!Number.isInteger(rotation)||rotation%90!==0)throw Error('Góc xoay phải là bội số của 90°.');
 return ((rotation%360)+360)%360;
}
export function checkAbort(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Đã hủy thao tác.','AbortError')}

export type PdfTextFragment={str:string;hasEOL?:boolean;transform?:readonly number[];width?:number;height?:number;dir?:string};
/** Preserve PDF.js source order while distinguishing a contiguous styled run
 * from a physical gap. Never invent characters; whitespace is reconstructed
 * only from explicit text/EOL and measurable glyph-run positions. */
export class PdfTextAssembler{
 private parts:string[]=[];
 private previous:PdfTextFragment|null=null;
 private lastChar='';
 private append(value:string){if(!value)return;this.parts.push(value);this.lastChar=value.slice(-1)}
 push(item:PdfTextFragment){
  if(item.str){
   const previous=this.previous;
   if(previous&&this.lastChar&&!/\s/.test(this.lastChar)&&!/^\s/.test(item.str)){
    const a=previous.transform,b=item.transform;
    if(a&&b&&a.length>=6&&b.length>=6&&Number.isFinite(previous.width)){
     const norm=Math.hypot(a[0],a[1]),nextNorm=Math.hypot(b[0],b[1]);
     if(norm>0&&nextNorm>0){
      const ux=a[0]/norm,uy=a[1]/norm,orientation=ux*b[0]/nextNorm+uy*b[1]/nextNorm;
      const dx=b[4]-a[4],dy=b[5]-a[5],along=dx*ux+dy*uy,perp=Math.abs(-dx*uy+dy*ux);
      const height=Math.max(1,Math.abs(previous.height??norm),Math.abs(item.height??nextNorm));
      if(orientation<.85)this.append(' ');
      else if(perp>height*.7)this.append('\n');
      else if(previous.dir==='rtl'||item.dir==='rtl'){
       if(Math.abs(along)>Math.abs(previous.width!)+height*.16)this.append(' ');
      }else if(along-Math.abs(previous.width!)>height*.16)this.append(' ');
      // Adjacent styled text runs do not create a false word break.
     }else this.append(' ');
    }else this.append(' ');
   }
   this.append(item.str);this.previous=item;
  }
  if(item.hasEOL){
   // Trimming trailing spaces before the newline is done once at finish.
   if(this.lastChar!=='\n')this.append('\n');
   this.previous=null;
  }
 }
 finish(){return this.parts.join('').replace(/[ \t]+\n/g,'\n').trim()}
}
