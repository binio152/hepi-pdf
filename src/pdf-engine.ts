/** Local PDF engine: no uploads, no passwords bypassed. Page/overlay coordinates
 * are zero-based and relative to the visible, rotated PDF crop box.
 * Visual covers are ordinary overlays, NOT secure redactions. */
import {PDFDocument,PDFPage,PDFArray,PDFDict,PDFName,PDFNumber,StandardFonts,degrees,rgb,type PDFFont,type RGB} from 'pdf-lib';
import {formFlags} from './pdf-document-flags.ts';
import fontkit from '@pdf-lib/fontkit';
export type PdfBytes=Uint8Array|ArrayBuffer;
export type PageInfo={index:number;width:number;height:number;rotation:number;userUnit?:number;crop:{x:number;y:number;width:number;height:number}};
export type PageSource={bytes:PdfBytes;pageIndex:number;rotation?:number}|{blank:{width:number;height:number};rotation?:number};
type Base={page:number;color?:string;opacity?:number};
type Variants<K extends string,T>={[P in K]:Base&{kind:P}&T}[K];
export type Overlay=
 |(Base&{kind:'text';x:number;y:number;text:string;size:number})
 |Variants<'rect'|'highlight'|'cover',{x:number;y:number;width:number;height:number;strokeColor?:string;strokeWidth?:number}>
 |Variants<'ink'|'signature',{points:{x:number;y:number}[];width?:number}>
 |(Base&{kind:'image';x:number;y:number;width:number;height:number;data:PdfBytes;mime:'image/png'|'image/jpeg'});
export type ImageSource={bytes:PdfBytes;mime:'image/png'|'image/jpeg'};
export type ImagePdfOptions={pageSize?:'a4'|'letter'|'original'|{width:number;height:number};orientation?:'portrait'|'landscape'|'auto';margin?:number};
export type PageNumberOptions={start?:number;position?:'top-left'|'top-center'|'top-right'|'bottom-left'|'bottom-center'|'bottom-right';size?:number;color?:string;margin?:number;prefix?:string;suffix?:string;fontBytes?:PdfBytes};
export type WatermarkOptions={text:string;size?:number;color?:string;opacity?:number;angle?:number;fontBytes?:PdfBytes};
export class PdfEngineError extends Error{code:string;constructor(code:string,message:string){super(message);this.code=code;this.name='PdfEngineError'}}
export const PDF_MAX_INPUT_BYTES=500*1024*1024;
export const PDF_MOBILE_WARNING_BYTES=250*1024*1024;
export const PDF_MAX_PAGES=1500;
const MAX_BYTES=PDF_MAX_INPUT_BYTES,MAX_IMAGE_BYTES=32*1024*1024,MAX_PAGES=PDF_MAX_PAGES,MAX_OVERLAYS=20_000;
const fail=(code:string,msg:string):never=>{throw new PdfEngineError(code,msg)};
function assertEditable(doc:PDFDocument){const flags=formFlags(doc);if(flags.hasDigitalSignature)fail('signed_pdf','PDF có chữ ký số hoặc quyền chứng thực. Không sửa để tránh làm mất hiệu lực chữ ký.');if(flags.hasXfa)fail('xfa_unsupported','Không hỗ trợ chỉnh sửa biểu mẫu XFA động.');}
/** Page-copy operations do not copy the catalog's AcroForm field tree.
 * Preserve editable form fields on whole-document edits, but refuse a page
 * copy that would silently detach its widgets. An empty form catalogue is
 * harmless; orphan widgets are rejected as well. */
function assertPageCopySafe(doc:PDFDocument){
 assertEditable(doc);
 const acro=doc.catalog.getAcroForm(),key=(name:string)=>PDFName.of(name);
 const annotations=doc.getPages().flatMap(page=>{
  const annots=page.node.Annots(),items:PDFDict[]=[];
  if(annots)for(let i=0;i<annots.size();i++){const annotation=annots.lookupMaybe(i,PDFDict);if(annotation)items.push(annotation)}
  return items;
 });
 if(acro?.getAllFields().length||annotations.some(a=>a.get(key('Subtype'))?.toString()==='/Widget'))
  fail('form_copy_unsupported','PDF có trường biểu mẫu. Hãy tạo bản PDF đã làm phẳng biểu mẫu trước khi đổi thứ tự, nhân đôi, tách hoặc gộp để tránh mất dữ liệu trường.');
 // pdf-lib copies page dictionaries, not the document's destination tree.
 // It can leave cross-page link targets detached from the new page tree.
 const outline=doc.catalog.lookupMaybe(key('Outlines'),PDFDict),destinations=doc.catalog.lookupMaybe(key('Dests'),PDFDict),named=doc.catalog.lookupMaybe(key('Names'),PDFDict);
 // Copying pages also discards data/visibility-affecting catalog structures.
 // Reject on actual page copies only; intact whole-document operations retain them.
 if(named?.has(key('EmbeddedFiles'))||['AF','Collection','OCProperties','PageLabels'].some(name=>doc.catalog.has(key(name))))
  fail('catalog_copy_unsupported','PDF có tệp đính kèm, lớp hiển thị hoặc nhãn trang. Không thể sao chép trang mà vẫn bảo toàn dữ liệu; giữ nguyên tài liệu gốc.');
 const hasInternalLink=annotations.some(a=>a.get(key('Subtype'))?.toString()==='/Link'&&(a.has(key('Dest'))||a.lookupMaybe(key('A'),PDFDict)?.get(key('S'))?.toString()==='/GoTo'));
 if(outline?.has(key('First'))||!!destinations?.keys().length||named?.has(key('Dests'))||hasInternalLink)
  fail('navigation_copy_unsupported','PDF có dấu trang hoặc liên kết nội bộ. Không thể đổi thứ tự, nhân đôi, tách hoặc gộp mà vẫn bảo toàn điều hướng; hãy tạo bản PDF không cần điều hướng trước.');
}
const bytesOf=(value:PdfBytes)=>value instanceof Uint8Array?value:new Uint8Array(value);
/** Validate the absolute file/page budget before UI allocates large buffers.
 * These are safety limits, not a capacity guarantee on every phone/browser. */
export function validatePdfBudget(totalBytes:number,pageCount?:number){
 if(!Number.isSafeInteger(totalBytes)||totalBytes<0||totalBytes>PDF_MAX_INPUT_BYTES)fail('file_limit','Tổng dung lượng đầu vào vượt quá 500 MiB.');
 if(pageCount!==undefined&&(!Number.isSafeInteger(pageCount)||pageCount<1||pageCount>PDF_MAX_PAGES))fail('page_limit','Cần từ 1 đến 1.500 trang.');
 return {mobileWarning:totalBytes>PDF_MOBILE_WARNING_BYTES};
}
function finite(v:number,min:number,max:number,label:string){if(!Number.isFinite(v)||v<min||v>max)fail('invalid_input',label+' không hợp lệ.');return v}
function integer(v:number,min:number,max:number,label:string){finite(v,min,max,label);if(!Number.isInteger(v))fail('invalid_input',label+' không hợp lệ.');return v}
function quarter(value:number){if(!Number.isFinite(value)||value%90!==0)fail('invalid_rotation','Góc xoay phải là bội số của 90°.');
 return ((value%360)+360)%360}
function dimensions(width:number,height:number){return {width:finite(width,1,20_000,'Chiều rộng'),height:finite(height,1,20_000,'Chiều cao')}}
function checkImage(source:ImageSource){
 const bytes=bytesOf(source.bytes);
 if(!bytes.length||bytes.byteLength>MAX_IMAGE_BYTES)fail('image_limit','Ảnh quá lớn (tối đa 32 MB).');
 // Check actual pixel dimensions before PNG decompression/JPEG embedding,
 // not merely compressed file size (a tiny PNG can declare billions of pixels).
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let w=0,h=0;
 if(source.mime==='image/png'&&bytes.length>=24&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)&&
  bytes[12]===73&&bytes[13]===72&&bytes[14]===68&&bytes[15]===82){
  w=view.getUint32(16);h=view.getUint32(20);
 }else if(source.mime==='image/jpeg'&&bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255){
  let i=2;
  while(i+4<bytes.length&&bytes[i]===255){
   while(i<bytes.length&&bytes[i]===255)i++;
   const marker=bytes[i++];
   if(marker===0xd9||marker===0xda)break;
   if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
   if(i+2>bytes.length)break;const len=view.getUint16(i);
   if(len<2||i+len>bytes.length)break;
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=8){h=view.getUint16(i+3);w=view.getUint16(i+5);break;}
   i+=len;
  }
 }
 if(!w||!h)return fail('invalid_image','Chỉ hỗ trợ ảnh PNG/JPG hợp lệ.');
 if(w>20000||h>20000||w*h>24_000_000)fail('image_limit','Ảnh vượt giới hạn 24 megapixel; hãy thu nhỏ ảnh trước.');
 return bytes;
}
async function load(input:PdfBytes){
 const bytes=bytesOf(input);
 if(!bytes.length||bytes.byteLength>MAX_BYTES)fail('file_limit','PDF trống hoặc vượt quá 500 MiB.');
 let doc:PDFDocument;try{doc=await PDFDocument.load(bytes,{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true})}
 catch(error){if(error instanceof Error&&/encrypt/i.test(error.message))fail('encrypted_pdf','PDF được bảo vệ hoặc mã hóa. Hãy mở khóa hợp pháp bằng mật khẩu trước.');
  return fail('invalid_pdf','Không thể đọc PDF. Tệp có thể hỏng hoặc không đúng định dạng.')}
 if(doc.isEncrypted)fail('encrypted_pdf','PDF được bảo vệ hoặc mã hóa.');
 let count:number;
 try{count=doc.getPageCount()}catch{return fail('invalid_pdf','Không thể đọc PDF. Tệp có thể hỏng hoặc không đúng định dạng.')}
 if(!count||count>MAX_PAGES)fail('page_limit','PDF cần từ 1 đến 1.500 trang.');
 return doc;
}
async function save(doc:PDFDocument){if(doc.getPageCount()<1)fail('empty_pdf','PDF cần ít nhất một trang.');
 return doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});}
/** Internal document-level entrypoint for confirmed multi-step workflow. */
export const loadPdfDocument=load;
function info(page:PDFPage,index:number):PageInfo{
 const media=page.getMediaBox(),raw=page.getCropBox();
 const x=Math.max(media.x,raw.x),y=Math.max(media.y,raw.y),right=Math.min(media.x+media.width,raw.x+raw.width),top=Math.min(media.y+media.height,raw.y+raw.height);
 // Same visible area as PDF.js: intersect crop/media; if invalid intersection
 // fall back to media rather than place overlays outside the visible page.
 const crop=right>x&&top>y?{x,y,width:right-x,height:top-y}:media;
 const angle=page.getRotation().angle,rotation=angle%90===0?quarter(angle):0;
 const unit=page.node.lookupMaybe(PDFName.of('UserUnit'),PDFNumber)?.asNumber()??1;
 const userUnit=unit>0&&Number.isFinite(unit)?unit:1;
 dimensions(crop.width*userUnit,crop.height*userUnit);
 return {index,width:(rotation%180?crop.height:crop.width)*userUnit,height:(rotation%180?crop.width:crop.height)*userUnit,rotation,crop,...(userUnit===1?{}:{userUnit})};
}
export async function inspectPdf(input:PdfBytes):Promise<PageInfo[]>{return (await load(input)).getPages().map(info)}
function validateIndex(index:number,count:number){return integer(index,0,count-1,'Số trang')}
export async function assemblePdf(sources:PageSource[]):Promise<Uint8Array>{
 if(!sources.length||sources.length>MAX_PAGES)fail('page_limit','Cần chọn 1 đến 1.500 trang.');
 // Validate and group donors. A single copyPages call per donor lets
 // pdf-lib reuse shared fonts/images/resources rather than duplicating them
 // for every page. Output order is applied independently afterwards.
 const groups=new Map<PdfBytes,{doc:PDFDocument;indices:number[];positions:number[]}>();let totalBytes=0;
 for(const [position,source] of sources.entries()){
  if('blank' in source){dimensions(source.blank.width,source.blank.height);continue;}
  let group=groups.get(source.bytes);
  if(!group){totalBytes+=bytesOf(source.bytes).byteLength;if(totalBytes>MAX_BYTES)fail('file_limit','Tổng PDF đầu vào vượt quá 500 MiB.');
   group={doc:await load(source.bytes),indices:[],positions:[]};groups.set(source.bytes,group);}
  validateIndex(source.pageIndex,group.doc.getPageCount());group.indices.push(source.pageIndex);group.positions.push(position);
 }
 // No-change and simple rotation preserve document-level metadata, forms,
 // links, bookmarks and original resources rather than copying pages.
 if(groups.size===1){
  const [original,group]=groups.entries().next().value!;
  if(sources.length===group.doc.getPageCount()&&group.indices.length===sources.length&&group.indices.every((id,i)=>id===i)){
   if(sources.every(source=>quarter(source.rotation??0)===0))return new Uint8Array(bytesOf(original));
   assertEditable(group.doc);
   for(const [i,source] of sources.entries())if(source.rotation!==undefined){const p=group.doc.getPage(i);p.setRotation(degrees(quarter(p.getRotation().angle+quarter(source.rotation))))}
   return save(group.doc);
  }
 }
 const output=await PDFDocument.create({updateMetadata:false}),copied=new Map<number,PDFPage>();
 for(const group of groups.values()){
  assertPageCopySafe(group.doc);
  const pages=await output.copyPages(group.doc,group.indices);
  pages.forEach((page,i)=>copied.set(group.positions[i],page));
 }
 for(const [position,source] of sources.entries()){
  let page:PDFPage;
  if('blank' in source){page=output.addPage([source.blank.width,source.blank.height]);}
  else page=output.addPage(copied.get(position)!);
  if(source.rotation!==undefined)page.setRotation(degrees(quarter(page.getRotation().angle+quarter(source.rotation))));
 }

 return save(output);
}
export async function mergePdfs(files:PdfBytes[]):Promise<Uint8Array>{
 if(!files.length)fail('empty_pdf','Chưa chọn PDF.');
 const total=files.reduce((n,b)=>n+bytesOf(b).byteLength,0);if(total>MAX_BYTES)fail('file_limit','Tổng PDF đầu vào vượt quá 500 MiB.');
 const output=await PDFDocument.create({updateMetadata:false});
 for(const bytes of files){const source=await load(bytes),indices=source.getPageIndices();assertPageCopySafe(source);
  if(output.getPageCount()+indices.length>MAX_PAGES)fail('page_limit','Tổng số trang vượt quá 1.500.');
  for(const page of await output.copyPages(source,indices))output.addPage(page);
 }
 return save(output);
}
export const extractPages=(bytes:PdfBytes,indices:number[])=>assemblePdf(indices.map(pageIndex=>({bytes,pageIndex})));
/** Convert a point expressed in visible page points (top-left) to PDF user space. */
function toPdf(page:PageInfo,x:number,y:number){
 const c=page.crop,unit=page.userUnit??1; x/=unit;y/=unit;
 switch(page.rotation){case 90:return{x:c.x+y,y:c.y+x};case 180:return{x:c.x+c.width-x,y:c.y+y};case 270:return{x:c.x+c.width-y,y:c.y+c.height-x};default:return{x:c.x+x,y:c.y+c.height-y};}
}
function normalized(page:PageInfo,x:number,y:number){return toPdf(page,finite(x,0,1,'Tọa độ x')*page.width,finite(y,0,1,'Tọa độ y')*page.height)}
function box(page:PageInfo,x:number,y:number,w:number,h:number){
 finite(x,0,1,'Tọa độ x');finite(y,0,1,'Tọa độ y');finite(w,0,1,'Chiều rộng');finite(h,0,1,'Chiều cao');
 if(x+w>1+1e-6||y+h>1+1e-6||w<=0||h<=0)fail('invalid_input','Vùng chỉnh sửa nằm ngoài trang.');
 const a=normalized(page,x,y),b=normalized(page,Math.min(1,x+w),Math.min(1,y+h));
 return{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(b.x-a.x),height:Math.abs(b.y-a.y)};
}
function color(value:string|undefined,fallback:string):RGB{
 const c=value??fallback;if(!/^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(c))return fail('invalid_color','Màu cần định dạng #RRGGBB.');
 const hex=c.length===4?[...c.slice(1)].map(v=>v+v).join(''):c.slice(1);
 return rgb(parseInt(hex.slice(0,2),16)/255,parseInt(hex.slice(2,4),16)/255,parseInt(hex.slice(4,6),16)/255);
}
const opacity=(v:number|undefined,fallback:number)=>finite(v??fallback,0,1,'Độ trong suốt');
let fontCache:Promise<Uint8Array>|undefined;
async function localFont():Promise<Uint8Array>{
 // This is a shipped application asset, not an API or external font CDN.
 if(!fontCache)fontCache=fetch(new URL('./assets/NotoSans-Regular.ttf',import.meta.url)).then(async r=>{if(!r.ok)throw Error();return new Uint8Array(await r.arrayBuffer())}).catch(()=>{fontCache=undefined;return fail('font_unavailable','Không tải được phông chữ tiếng Việt tích hợp. Hãy thử lại.')});
 return fontCache;
}
async function fontFor(doc:PDFDocument,texts:string[],provided?:PdfBytes):Promise<PDFFont>{
 const standard=await doc.embedFont(StandardFonts.Helvetica);
 const charset=new Set(standard.getCharacterSet());
 if(!provided&&texts.every(text=>[...text.normalize('NFC').replace(/[\r\n\t]/g,'')].every(c=>charset.has(c.codePointAt(0)!))))return standard;
 try{doc.registerFontkit(fontkit);const embedded=await doc.embedFont(provided?bytesOf(provided):await localFont(),{subset:true});
  const support=new Set(embedded.getCharacterSet());
  for(const text of texts)for(const c of text.normalize('NFC').replace(/[\r\n\t]/g,''))if(!support.has(c.codePointAt(0)!))fail('unsupported_text','Phông chữ không hỗ trợ một hoặc nhiều ký tự.');
  return embedded;
 }catch(err){if(err instanceof PdfEngineError)throw err;return fail('font_unavailable','Không thể nhúng phông chữ.');}
}
function drawLineOfText(page:PDFPage,p:PageInfo,font:PDFFont,text:string,x:number,y:number,size:number,fill:RGB,alpha:number,angle=0){
 const point=toPdf(p,x,y);page.drawText(text,{...point,size:size/(p.userUnit??1),font,color:fill,opacity:alpha,rotate:degrees(p.rotation+angle)});
}
function isolatePageResources(page:PDFPage,doc:PDFDocument){
 const contents=page.node.Contents();
 if(contents instanceof PDFArray)page.node.set(PDFName.of('Contents'),contents.clone(doc.context));
 const original=page.node.Resources();
 if(original){
  const resources=original.clone(doc.context);
  for(const name of ['Font','XObject','ExtGState']){
   const key=PDFName.of(name),dict=resources.lookupMaybe(key,PDFDict);
   if(dict)resources.set(key,dict.clone(doc.context));
  }
  page.node.set(PDFName.of('Resources'),resources);
 }
}
async function embedImage(doc:PDFDocument,source:ImageSource){
 const bytes=checkImage(source);try{return source.mime==='image/png'?await doc.embedPng(bytes):await doc.embedJpg(bytes)}catch{return fail('invalid_image','Không đọc được ảnh PNG/JPG.')}
}
export async function applyOverlays(input:PdfBytes,overlays:Overlay[],options:{fontBytes?:PdfBytes}={}):Promise<Uint8Array>{
 if(overlays.length>MAX_OVERLAYS)fail('overlay_limit','Quá nhiều đối tượng chỉnh sửa.');
 validatePdfBudget(bytesOf(input).byteLength+overlays.reduce((sum,o)=>sum+(o.kind==='image'?bytesOf(o.data).byteLength:0),0));
 const doc=await load(input);
 if(!overlays.length)return new Uint8Array(bytesOf(input));
 assertEditable(doc);
 const texts=overlays.filter((o):o is Extract<Overlay,{kind:'text'}>=>o.kind==='text').map(o=>{if(typeof o.text!=='string'||o.text.length>20_000)fail('text_limit','Văn bản quá dài.');return o.text;});
 const font=texts.length?await fontFor(doc,texts,options.fontBytes):null;
 const pages=doc.getPages();let imageBytes=0;const isolated=new Set<number>();
 for(const overlay of overlays){
  validateIndex(overlay.page,pages.length);const page=pages[overlay.page],p=info(page,overlay.page);
  if(!isolated.has(overlay.page)){isolatePageResources(page,doc);isolated.add(overlay.page);}
  if(overlay.kind==='text'){
   const size=finite(overlay.size,1,300,'Cỡ chữ'),x=finite(overlay.x,0,1,'Tọa độ x')*p.width,y=finite(overlay.y,0,1,'Tọa độ y')*p.height;
   if(typeof overlay.text!=='string'||overlay.text.length>20_000)fail('text_limit','Văn bản quá dài.');
   const fill=color(overlay.color,'#202124'),alpha=opacity(overlay.opacity,1);
   for(const [i,line] of overlay.text.normalize('NFC').replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n').entries())if(line)drawLineOfText(page,p,font!,line,x,y+size+i*size*1.25,size,fill,alpha);
  }else if(overlay.kind==='rect'||overlay.kind==='highlight'||overlay.kind==='cover'){
   const rect=box(p,overlay.x,overlay.y,overlay.width,overlay.height);
   page.drawRectangle({...rect,color:color(overlay.color,overlay.kind==='highlight'?'#ffe34d':overlay.kind==='cover'?'#ffffff':'#dde7ff'),opacity:opacity(overlay.opacity,overlay.kind==='highlight'?.32:1),
    ...(overlay.strokeColor?{borderColor:color(overlay.strokeColor,'#202124'),borderWidth:finite(overlay.strokeWidth??1,.1,50,'Độ dày đường viền')/(p.userUnit??1),borderOpacity:opacity(overlay.opacity,1)}:{borderWidth:0})});
  }else if(overlay.kind==='ink'||overlay.kind==='signature'){
   if(overlay.points.length<1||overlay.points.length>10_000)fail('ink_limit','Nét vẽ quá dài hoặc trống.');
   const width=finite(overlay.width??2,.1,50,'Độ dày nét')/(p.userUnit??1),fill=color(overlay.color,'#202124'),alpha=opacity(overlay.opacity,1);
   const points=overlay.points.map(pt=>normalized(p,pt.x,pt.y));
   if(points.length===1)page.drawCircle({...points[0],size:width/2,color:fill,opacity:alpha});
   for(let i=1;i<points.length;i++)page.drawLine({start:points[i-1],end:points[i],thickness:width,color:fill,opacity:alpha,lineCap:1});
  }else if(overlay.kind==='image'){
   box(p,overlay.x,overlay.y,overlay.width,overlay.height);imageBytes+=bytesOf(overlay.data).byteLength;
   if(imageBytes>MAX_BYTES)fail('image_limit','Tổng ảnh chèn quá lớn.');
   const img=await embedImage(doc,{bytes:overlay.data,mime:overlay.mime});
   const anchor=toPdf(p,overlay.x*p.width,(overlay.y+overlay.height)*p.height);
   page.drawImage(img,{...anchor,width:overlay.width*p.width/(p.userUnit??1),height:overlay.height*p.height/(p.userUnit??1),rotate:degrees(p.rotation),opacity:opacity(overlay.opacity,1)});
  }
 }
 return save(doc);
}
export async function imageToPdf(images:ImageSource[],options:ImagePdfOptions={}):Promise<Uint8Array>{
 if(!images.length||images.length>MAX_PAGES)fail('page_limit','Chọn 1 đến 1.500 ảnh.');
 if(images.reduce((n,img)=>n+bytesOf(img.bytes).byteLength,0)>MAX_BYTES)fail('file_limit','Tổng ảnh đầu vào vượt quá 500 MiB.');
 const doc=await PDFDocument.create({updateMetadata:false}),margin=finite(options.margin??18,0,200,'Lề');
 for(const input of images){
  const img=await embedImage(doc,input),size=options.pageSize??'a4';
  let d=size==='original'?{width:img.width+2*margin,height:img.height+2*margin}:size==='a4'?{width:595.276,height:841.89}:size==='letter'?{width:612,height:792}:dimensions(size.width,size.height);
  const orientation=options.orientation??'auto',landscape=orientation==='landscape'||(orientation==='auto'&&img.width>img.height);
  if(size!=='original'&&(landscape!==(d.width>d.height)))d={width:d.height,height:d.width};
  dimensions(d.width,d.height);
  if(d.width<=2*margin||d.height<=2*margin)fail('invalid_input','Lề quá lớn so với trang.');
  const page=doc.addPage([d.width,d.height]),scale=Math.min((d.width-2*margin)/img.width,(d.height-2*margin)/img.height);
  const width=img.width*scale,height=img.height*scale;page.drawImage(img,{x:(d.width-width)/2,y:(d.height-height)/2,width,height});
 }
 return save(doc);
}
export async function addPageNumbersToDocument(doc:PDFDocument,options:PageNumberOptions={},signal?:AbortSignal):Promise<void>{
 assertEditable(doc);
 const pages=doc.getPages(),size=finite(options.size??12,1,100,'Cỡ chữ'),margin=finite(options.margin??18,0,200,'Lề'),start=integer(options.start??1,0,1_000_000,'Số bắt đầu');
 const texts=pages.map((_,i)=>(options.prefix??'')+(start+i)+(options.suffix??'')),font=await fontFor(doc,texts,options.fontBytes),fill=color(options.color,'#333333');
 const pos=options.position??'bottom-center';
 for(const [i,page] of pages.entries()){
  if(signal?.aborted)throw new DOMException("Đã hủy thao tác.","AbortError");
  isolatePageResources(page,doc);const p=info(page,i);
  const requestedWidth=font.widthOfTextAtSize(texts[i],size),requestedHeight=font.heightAtSize(size);
  // Keep a small safety inset on tightly cropped slips. Use requested
  // margins and size whenever possible; adapt only to avoid clipping.
  const insetX=Math.min(2,p.width*.025),insetY=Math.min(2,p.height*.025);
  const fittedSize=size*Math.min(1,(p.width-2*insetX)/requestedWidth,(p.height-2*insetY)/requestedHeight);
  if(!Number.isFinite(fittedSize)||fittedSize<Math.min(size,6))fail('page_number_fit','Trang '+(i+1)+' quá nhỏ để đánh số đầy đủ và dễ đọc. Hãy rút ngắn nội dung hoặc khôi phục lề trang.');
  const w=font.widthOfTextAtSize(texts[i],fittedSize),height=font.heightAtSize(fittedSize),ascent=font.heightAtSize(fittedSize,{descender:false}),descent=Math.max(0,height-ascent);
  const marginX=Math.max(insetX,Math.min(margin,(p.width-w)/2)),marginY=Math.max(insetY,Math.min(margin,(p.height-height)/2));
  const x=pos.endsWith('left')?marginX:pos.endsWith('right')?p.width-marginX-w:(p.width-w)/2;
  const preferredY=pos.startsWith('top')?marginY+fittedSize:p.height-marginY;
  const y=Math.max(insetY+ascent,Math.min(p.height-insetY-descent,preferredY));
  drawLineOfText(page,p,font,texts[i],x,y,fittedSize,fill,1);
 }
}
export async function addPageNumbers(input:PdfBytes,options:PageNumberOptions={}):Promise<Uint8Array>{
 const doc=await load(input);await addPageNumbersToDocument(doc,options);return save(doc);
}
export async function addWatermarkToDocument(doc:PDFDocument,options:WatermarkOptions,signal?:AbortSignal):Promise<void>{
 assertEditable(doc);
 if(!options.text?.trim()||options.text.length>200)fail('invalid_input','Nội dung dấu nước cần từ 1 đến 200 ký tự.');
 const font=await fontFor(doc,[options.text],options.fontBytes),fill=color(options.color,'#555555'),alpha=opacity(options.opacity,.22),size=finite(options.size??44,1,300,'Cỡ chữ'),angle=finite(options.angle??35,-360,360,'Góc xoay');
 const theta=angle*Math.PI/180,cos=Math.cos(theta),sin=Math.sin(theta);
 const requestedWidth=font.widthOfTextAtSize(options.text,size),requestedHeight=font.heightAtSize(size);
 const boxWidth=Math.abs(cos)*requestedWidth+Math.abs(sin)*requestedHeight,boxHeight=Math.abs(sin)*requestedWidth+Math.abs(cos)*requestedHeight;
 for(const [i,page] of doc.getPages().entries()){
  if(signal?.aborted)throw new DOMException("Đã hủy thao tác.","AbortError");
  isolatePageResources(page,doc);const p=info(page,i);
  // Keep the full rotated glyph box in the visible crop box, not merely
  // its baseline. Retain the chosen font size if it fits; scale on smaller
  // pages and fail explicitly rather than silently clipping readable text.
  const fittedSize=size*Math.min(1,p.width*.9/boxWidth,p.height*.9/boxHeight);
  if(!Number.isFinite(fittedSize)||fittedSize<Math.min(size,6))fail('watermark_fit','Trang '+(i+1)+' quá nhỏ để đặt dấu chìm đầy đủ và dễ đọc. Hãy rút ngắn nội dung.');
  const width=font.widthOfTextAtSize(options.text,fittedSize),ascent=font.heightAtSize(fittedSize,{descender:false}),height=font.heightAtSize(fittedSize);
  const centerY=(height-2*ascent)/2;
  drawLineOfText(page,p,font,options.text,p.width/2-cos*width/2-sin*centerY,p.height/2+sin*width/2-cos*centerY,fittedSize,fill,alpha,angle);
 }
 }
export async function addWatermark(input:PdfBytes,options:WatermarkOptions):Promise<Uint8Array>{
 const doc=await load(input);await addWatermarkToDocument(doc,options);return save(doc);
}
