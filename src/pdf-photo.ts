import {checkAbort} from './pdf-render-math.ts';
import {enhanceOcrCanvas,type ScanEnhanceMode} from './pdf-scan-enhance.ts';
type ImageMime='image/jpeg'|'image/png';
export type PhotoInfo={width:number;height:number;orientation:number};
const SOF=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
function exifOrientation(view:DataView,start:number,end:number){
 if(end-start<14||view.getUint32(start)!==0x45786966||view.getUint16(start+4)!==0)return 1;
 const base=start+6,order=view.getUint16(base),little=order===0x4949;
 if(!little&&order!==0x4d4d||view.getUint16(base+2,little)!==42)return 1;
 const ifd=base+view.getUint32(base+4,little);
 if(ifd<base+8||ifd+2>end)return 1;
 const count=view.getUint16(ifd,little);
 for(let i=0;i<count;i++){
  const p=ifd+2+i*12;if(p+12>end)break;
  if(view.getUint16(p,little)===0x112&&view.getUint16(p+2,little)===3&&view.getUint32(p+4,little)===1){
   const value=view.getUint16(p+8,little);if(value>=1&&value<=8)return value;
  }
 }
 return 1;
}
/** Inspect headers before allocating an image bitmap. JPEG APP1 can be before
 * or after SOF, so keep parsing to SOS. Reject dimensions beyond engine cap. */
export function inspectPhoto(bytes:Uint8Array,mime:ImageMime):PhotoInfo{
 if(!bytes.length||bytes.length>32*1024*1024)throw Error('Ảnh vượt giới hạn 32 MB.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let width=0,height=0,orientation=1;
 if(mime==='image/png'&&bytes.length>=24&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)&&view.getUint32(12)===0x49484452){
  width=view.getUint32(16);height=view.getUint32(20);
 }else if(mime==='image/jpeg'&&bytes.length>=4&&view.getUint16(0)===0xffd8){
  let i=2;
  while(i<bytes.length&&bytes[i]===0xff){
   while(i<bytes.length&&bytes[i]===0xff)i++;
   const marker=bytes[i++];if(marker===0xd9||marker===0xda)break;
   if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
   if(i+2>bytes.length)break;
   const len=view.getUint16(i);if(len<2||i+len>bytes.length)break;
   if(marker===0xe1&&orientation===1)orientation=exifOrientation(view,i+2,i+len);
   if(SOF.has(marker)&&len>=8){height=view.getUint16(i+3);width=view.getUint16(i+5)}
   i+=len;
  }
 }
 if(!width||!height)throw Error('Chỉ hỗ trợ ảnh PNG/JPG hợp lệ.');
 if(width>20000||height>20000||width*height>24_000_000)throw Error('Ảnh vượt 24 megapixel; hãy thu nhỏ ảnh trước.');
 return {width,height,orientation};
}
export async function imageForPdf(input:Uint8Array|ArrayBuffer,mime:ImageMime,options:{enhance?:ScanEnhanceMode;signal?:AbortSignal}={}):Promise<{bytes:Uint8Array;mime:ImageMime;reencoded:boolean}>{
 checkAbort(options.signal);
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 const info=inspectPhoto(bytes,mime),enhance=options.enhance??'none';
 if(info.orientation===1&&enhance==='none')return {bytes,mime,reencoded:false};
 const width=info.orientation>=5?info.height:info.width,height=info.orientation>=5?info.width:info.height;
 const ratio=Math.min(1,Math.sqrt(7_000_000/(width*height)),4096/Math.max(width,height));
 // Browser applies EXIF exactly once. Resize orientation-corrected pixels
 // only when needed. Source header validation caps decoder allocation.
 const blob=new Blob([new Uint8Array(bytes)],{type:mime});
 const bitmap=await createImageBitmap(blob,{imageOrientation:'from-image',resizeWidth:Math.max(1,Math.floor(width*ratio)),resizeHeight:Math.max(1,Math.floor(height*ratio)),resizeQuality:'high'});
 const canvas=document.createElement('canvas');
 try{
  checkAbort(options.signal);
  canvas.width=bitmap.width;canvas.height=bitmap.height;
  if(canvas.width*canvas.height>7_000_000)throw Error('Ảnh tối ưu vượt kích thước cho phép.');
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể dựng ảnh.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0);
  enhanceOcrCanvas(canvas,enhance);checkAbort(options.signal);
  const result=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Không thể xuất ảnh.')),mime,.94));
  checkAbort(options.signal);
  if(result.type!==mime)throw Error('Trình duyệt không hỗ trợ xuất định dạng ảnh này.');
  const out=new Uint8Array(await result.arrayBuffer());checkAbort(options.signal);
  return {bytes:out,mime,reencoded:true};
 }finally{bitmap.close();canvas.width=canvas.height=1}
}
