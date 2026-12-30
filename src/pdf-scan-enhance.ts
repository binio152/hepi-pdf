export type ScanEnhanceMode='none'|'contrast'|'grayscale'|'binary';
export const MAX_ENHANCE_PIXELS=7_000_000;
const TILE=128;
const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v));
function percentile(hist:Uint32Array,offset:number,count:number,p:number){
 const target=Math.max(1,Math.ceil(count*p));let sum=0;
 for(let value=0;value<256;value++){sum+=hist[offset+value];if(sum>=target)return value}
 return 255;
}
/** Local OCR-only enhancement. Interpolated local paper percentiles reduce
 * uneven lighting without rotating/cropping/resizing or inventing glyphs.
 * Binary is optional because it can erase faint ink. */
export function enhanceScanPixels(pixels:Uint8ClampedArray,width:number,height:number,mode:ScanEnhanceMode='none'){
 const count=width*height;
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||width>8192||height>8192||count>MAX_ENHANCE_PIXELS||pixels.length!==count*4)throw Error('Ảnh tối ưu OCR vượt kích thước cho phép.');
 if(mode==='none')return;
 if(mode!=='grayscale'&&mode!=='contrast'&&mode!=='binary')throw Error('Chế độ tối ưu ảnh không hợp lệ.');
 const tile=Math.max(TILE,Math.ceil(Math.max(width,height)/256));
 const cols=Math.ceil(width/tile),rows=Math.ceil(height/tile);
 const hist=mode==='grayscale'?undefined:new Uint32Array(cols*rows*256);
 const counts=hist?new Uint32Array(cols*rows):undefined;
 for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i+=4){
  const alpha=pixels[i+3]/255;
  const grey=Math.round((.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2])*alpha+255*(1-alpha));
  pixels[i]=pixels[i+1]=pixels[i+2]=grey;pixels[i+3]=255;
  if(hist&&counts){const k=Math.floor(y/tile)*cols+Math.floor(x/tile);hist[k*256+grey]++;counts[k]++}
 }
 if(!hist||!counts)return;
 const background=new Float32Array(cols*rows),range=new Float32Array(cols*rows);
 for(let k=0;k<counts.length;k++){
  const bright=percentile(hist,k*256,counts[k],.90),dark=percentile(hist,k*256,counts[k],.05);
  background[k]=bright;range[k]=clamp(bright-dark,32,180);
 }
 const lefts=new Uint16Array(width),rights=new Uint16Array(width),weights=new Float32Array(width);
 for(let x=0;x<width;x++){
  const pos=clamp((x+.5)/tile-.5,0,cols-1);lefts[x]=Math.floor(pos);rights[x]=Math.min(cols-1,lefts[x]+1);weights[x]=pos-lefts[x];
 }
 for(let y=0,i=0;y<height;y++){
  const pos=clamp((y+.5)/tile-.5,0,rows-1),top=Math.floor(pos)*cols,bottom=Math.min(rows-1,Math.floor(pos)+1)*cols,fy=pos-Math.floor(pos);
  for(let x=0;x<width;x++,i+=4){
   const l=lefts[x],r=rights[x],fx=weights[x];
   const bg=(background[top+l]*(1-fx)+background[top+r]*fx)*(1-fy)+(background[bottom+l]*(1-fx)+background[bottom+r]*fx)*fy;
   const spread=(range[top+l]*(1-fx)+range[top+r]*fx)*(1-fy)+(range[bottom+l]*(1-fx)+range[bottom+r]*fx)*fy;
   const delta=bg-pixels[i];
   const value=mode==='binary'?(delta>=Math.max(12,spread*.38)?0:255):Math.round(255-clamp((delta-2)*255/spread,0,255));
   pixels[i]=pixels[i+1]=pixels[i+2]=value;
  }
 }
}
/** Mutate only caller-owned temporary OCR render; no geometry changes. */
export function enhanceOcrCanvas(canvas:HTMLCanvasElement,mode:ScanEnhanceMode='none'){
 if(mode==='none')return;
 if(canvas.width*canvas.height>MAX_ENHANCE_PIXELS)throw Error('Ảnh tối ưu OCR quá lớn.');
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 if(!ctx)throw Error('Không thể tối ưu ảnh OCR.');
 const data=ctx.getImageData(0,0,canvas.width,canvas.height);
 enhanceScanPixels(data.data,canvas.width,canvas.height,mode);ctx.putImageData(data,0,0);
}
