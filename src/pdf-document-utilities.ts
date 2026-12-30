/** Bounded, local inspection and conversion helpers. These utilities operate
 * on a deliberate independent file, never an editor draft or a redaction. */
import {PDFDict,PDFName,PDFDocument} from 'pdf-lib';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {loadPdfDocument,type PdfBytes} from './pdf-engine.ts';
import {assertPdfModifiable,inspectPdfForm,fillPdfForm,type FormInspection,type FormValue} from './pdf-common.ts';
import {formFlags} from './pdf-document-flags.ts';
import {checkAbort,PdfTextAssembler} from './pdf-render-math.ts';

export const UTILITY_MAX_BYTES=60*1024*1024;
export const UTILITY_MAX_PAGES=500;
const MAX_TEXT=4_000_000,MAX_PAGE_TEXT=500_000,MAX_ITEMS=80_000,MAX_ROWS=5_000,MAX_FIELD_COUNT=500,MAX_CELL=32_000;
const fail=(s:string):never=>{throw Error(s)};
export function validateUtilityBudget(bytes:number,pages?:number){
 if(!Number.isSafeInteger(bytes)||bytes<1||bytes>UTILITY_MAX_BYTES)fail('Tệp cần lớn hơn 0 và tối đa 60 MiB (tổng hai tệp khi so sánh).');
 if(pages!==undefined&&(!Number.isSafeInteger(pages)||pages<1||pages>UTILITY_MAX_PAGES))fail('Công cụ này hỗ trợ từ 1 đến 500 trang mỗi tệp.');
}
export const META_KEYS=['title','author','subject','keywords','creator','producer'] as const;
export type MetadataKey=typeof META_KEYS[number];
export type MetadataValues=Record<MetadataKey,string>;
export type DocumentMetadata={values:MetadataValues;created:string;modified:string;pages:number;hasXmp:boolean;modifiable:boolean;warnings:string[]};
const textValue=(val:unknown,max=MAX_CELL)=>{const s=typeof val==='string'?val:'';if(s.length>max)fail('Trường văn bản vượt giới hạn an toàn.');return s};
const name=(x:string)=>PDFName.of(x);
const metadataNames:Record<MetadataKey,string>={title:'Title',author:'Author',subject:'Subject',keywords:'Keywords',creator:'Creator',producer:'Producer'};
async function utilityLoad(bytes:PdfBytes){validateUtilityBudget(bytes.byteLength);const doc=await loadPdfDocument(bytes);validateUtilityBudget(bytes.byteLength,doc.getPageCount());return doc}
function getDate(read:()=>Date|undefined){try{const val=read();return val&&Number.isFinite(val.getTime())?val.toISOString():''}catch{return ''}}
function readMetadata(doc:PDFDocument):DocumentMetadata{
 const flags=formFlags(doc),warnings:string[]=[];
 if(flags.hasDigitalSignature)warnings.push('Tệp có chữ ký số hoặc chứng thực. Không sửa thông tin tệp này.');
 if(flags.hasXfa)warnings.push('Không sửa tệp chứa biểu mẫu XFA động.');
 const hasXmp=doc.catalog.has(name('Metadata'));
 if(hasXmp)warnings.push('Tệp có metadata XMP riêng; công cụ này chỉ thao tác trên các trường chuẩn của /Info.');
 const values={title:textValue(doc.getTitle()),author:textValue(doc.getAuthor()),subject:textValue(doc.getSubject()),keywords:textValue(doc.getKeywords()),creator:textValue(doc.getCreator()),producer:textValue(doc.getProducer())};
 return {values,created:getDate(()=>doc.getCreationDate()),modified:getDate(()=>doc.getModificationDate()),pages:doc.getPageCount(),hasXmp,modifiable:!flags.hasDigitalSignature&&!flags.hasXfa,warnings};
}
export async function inspectDocumentMetadata(bytes:PdfBytes){return readMetadata(await utilityLoad(bytes))}
export async function editDocumentMetadata(bytes:PdfBytes,values:Partial<MetadataValues>,reset=false){
 const doc=await utilityLoad(bytes);assertPdfModifiable(doc);
 if(!values||typeof values!=='object'||Array.isArray(values))fail('Thông tin tài liệu không hợp lệ.');
 const entries=Object.entries(values);
 for(const [key,value] of entries){if(!META_KEYS.includes(key as MetadataKey)||typeof value!=='string'||value.length>4096||/[\u0000\u000b\u000c]/.test(value))fail('Trường thông tin không hợp lệ hoặc quá dài.')}
 if(reset){
  // Only specified common /Info keys. Never claim hidden metadata removal.
  const ref=doc.context.trailerInfo.Info,info=ref&&doc.context.lookupMaybe(ref,PDFDict);
  if(info)for(const key of [...Object.values(metadataNames),'CreationDate','ModDate'])info.delete(name(key));
 }else{
  for(const [key,v] of entries){
   switch(key as MetadataKey){case 'title':doc.setTitle(v);break;case 'author':doc.setAuthor(v);break;case 'subject':doc.setSubject(v);break;case 'keywords':doc.setKeywords([v]);break;case 'creator':doc.setCreator(v);break;case 'producer':doc.setProducer(v);break}
  }
 }
 const output=await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
 if(output.length>UTILITY_MAX_BYTES*2)fail('Bản PDF kết quả vượt giới hạn dung lượng.');return output;
}
export async function inspectUtilityForm(bytes:PdfBytes):Promise<FormInspection>{
 await utilityLoad(bytes);
 const result=await inspectPdfForm(bytes);
 if(result.fields.length>MAX_FIELD_COUNT)fail('Công cụ này hỗ trợ tối đa 500 trường biểu mẫu.');
 let total=0;for(const field of result.fields){
  total+=field.name.length+JSON.stringify(field.value??null).length+(field.options??[]).reduce((n,o)=>n+o.length,0);
  if(field.name.length>MAX_CELL||(field.options??[]).length>MAX_FIELD_COUNT||total>MAX_TEXT)fail('Biểu mẫu vượt giới hạn dữ liệu an toàn.');
 }
 return result;
}
export async function fillUtilityForm(bytes:PdfBytes,values:Record<string,FormValue>,flatten=false,options?:{fontBytes?:PdfBytes}){
 const form=await inspectUtilityForm(bytes);
 if(form.hasDigitalSignature||form.hasXfa)fail('Không sửa biểu mẫu có chữ ký số hoặc XFA.');
 const output=await fillPdfForm(bytes,values,{flatten,fontBytes:options?.fontBytes});
 if(output.length>UTILITY_MAX_BYTES*2)fail('Bản PDF kết quả vượt giới hạn dung lượng.');return output;
}
type Cell=string|number|boolean|null|undefined;
/** Prevent spreadsheet formula execution; CSV still retains visible text. */
export function safeCsvCell(value:Cell){
 let s=value==null?'':String(value);
 if(typeof value==='string'&&/^[\s\uFEFF\u0000-\u001F]*[=+\-@]/.test(s))s="'"+s;
 return '"'+s.replace(/"/g,'""')+'"';
}
export function utilityCsv(header:readonly Cell[],rows:readonly(readonly Cell[])[]){
 if(rows.length>MAX_ROWS)fail('Báo cáo vượt quá 5.000 dòng.');
 let total=0;const lines=[header,...rows].map(row=>{const line=row.map(safeCsvCell).join(',');total+=line.length+2;if(total>MAX_TEXT*3)fail('Tệp CSV vượt giới hạn dung lượng.');return line});
 return '\uFEFF'+lines.join('\r\n')+'\r\n';
}
export function formAsCsv(form:FormInspection){
 return utilityCsv(['name','type','value','options','read_only','required'],form.fields.map(f=>[f.name,f.type,f.value===null?'':Array.isArray(f.value)?JSON.stringify(f.value):f.value,JSON.stringify(f.options??[]),f.readOnly,f.required]));
}
export function formAsJson(form:FormInspection){const text=JSON.stringify(form,null,2);if(text.length>MAX_TEXT*3)fail('Tệp JSON vượt giới hạn dung lượng.');return text}
export type ReadOptions={signal?:AbortSignal;onProgress?:(done:number,total:number)=>void};
export async function assertReadableUtility(doc:PDFDocumentProxy){
 validateUtilityBudget(1,doc.numPages);
 // Even an empty user password may open an owner-encrypted PDF. Do not
 // bypass permissions or extract its content through a different parser.
 const permissions=await doc.getPermissions();
 if(permissions!==null)fail('PDF được mã hóa hoặc có giới hạn quyền. Hãy dùng bản được mở khóa hợp pháp.');
}
function finiteNumber(x:number){if(!Number.isFinite(x)||Math.abs(x)>1e7)fail('Kích thước trang không hợp lệ.');return Math.round(x*1000)/1000}
export type PageGeometry={page:number;width:number;height:number;rotation:number;orientation:string};
export async function pageGeometry(doc:PDFDocumentProxy,opts:ReadOptions={}):Promise<PageGeometry[]>{
 await assertReadableUtility(doc);const result:PageGeometry[]=[];
 for(let n=1;n<=doc.numPages;n++){
  checkAbort(opts.signal);const page=await doc.getPage(n);
  try{const v=page.getViewport({scale:1});const width=finiteNumber(v.width),height=finiteNumber(v.height);result.push({page:n,width,height,rotation:v.rotation,orientation:width===height?'square':width>height?'landscape':'portrait'});}
  finally{page.cleanup()}opts.onProgress?.(n,doc.numPages);
 }checkAbort(opts.signal);return result;
}
export function geometryCsv(rows:PageGeometry[]){return utilityCsv(['page','width_pt','height_pt','rotation_deg','orientation'],rows.map(v=>[v.page,v.width,v.height,v.rotation,v.orientation]))}
export type OutlineRow={depth:number;title:string;page:number|null;action:string;target:string};
async function destinationPage(doc:PDFDocumentProxy,value:unknown):Promise<number|null>{
 try{
  const dest=typeof value==='string'?await doc.getDestination(value):value;
  if(!Array.isArray(dest)||dest.length===0)return null;const first=dest[0];
  if(typeof first==='number')return Number.isInteger(first)&&first>=0&&first<doc.numPages?first+1:null;
  if(first&&typeof first==='object'&&Number.isInteger((first as {num?:number}).num)&&Number.isInteger((first as {gen?:number}).gen)){
   const index=await doc.getPageIndex(first as {num:number;gen:number});return index>=0&&index<doc.numPages?index+1:null;
  }
 }catch{/* keep unresolved destination, never navigate */}
 return null;
}
export async function outlineInventory(doc:PDFDocumentProxy,opts:ReadOptions={}):Promise<OutlineRow[]>{
 await assertReadableUtility(doc);checkAbort(opts.signal);
 const items=await doc.getOutline()??[];if(items.length>MAX_ROWS)fail('Mục lục quá lớn.');
 const result:OutlineRow[]=[],stack=items.map(item=>({item,depth:0})).reverse();let chars=0;
 while(stack.length){
  checkAbort(opts.signal);const {item,depth}=stack.pop()!;if(depth>64||result.length>=MAX_ROWS)fail('Mục lục quá lớn hoặc quá sâu.');
  const title=textValue(item.title),target=textValue(item.url||item.unsafeUrl||(typeof item.dest==='string'?item.dest:'')||'');
  chars+=title.length+target.length;if(chars>MAX_TEXT)fail('Mục lục vượt giới hạn dữ liệu.');
  const action=item.url||item.unsafeUrl?'url':item.dest?'destination':'none';
  result.push({depth,title,page:await destinationPage(doc,item.dest),action,target});
  if(stack.length+item.items.length>MAX_ROWS)fail('Mục lục quá lớn.');
  for(let i=item.items.length-1;i>=0;i--)stack.push({item:item.items[i],depth:depth+1});
 }
 checkAbort(opts.signal);return result;
}
export function outlineCsv(items:OutlineRow[]){return utilityCsv(['depth','title','page','action','target'],items.map(v=>[v.depth,v.title,v.page,v.action,v.target]))}
export type LinkRow={page:number;kind:string;destinationPage:number|null;target:string;annotationId:string};
type AnnotationShape={subtype?:string;url?:string;unsafeUrl?:string;dest?:unknown;action?:string;id?:string};
export async function linkInventory(doc:PDFDocumentProxy,opts:ReadOptions={}):Promise<LinkRow[]>{
 await assertReadableUtility(doc);const rows:LinkRow[]=[];let chars=0;
 for(let n=1;n<=doc.numPages;n++){
  checkAbort(opts.signal);const page=await doc.getPage(n);
  try{const annots=await page.getAnnotations({intent:'display'}) as AnnotationShape[];
   if(annots.length>MAX_ROWS)fail('Trang có quá nhiều chú giải.');
   for(const item of annots){
    if(item.subtype!=='Link')continue;
    if(rows.length>=MAX_ROWS)fail('Tài liệu có quá nhiều liên kết.');
    const target=textValue(item.unsafeUrl||item.url||(typeof item.dest==='string'?item.dest:'')||item.action||'');
    const annotationId=textValue(item.id,512);chars+=target.length+annotationId.length;if(chars>MAX_TEXT)fail('Liên kết vượt giới hạn dữ liệu.');
    rows.push({page:n,kind:item.unsafeUrl||item.url?'url':item.dest?'destination':item.action?'named-action':'unknown',destinationPage:await destinationPage(doc,item.dest),target,annotationId});
   }
  }finally{page.cleanup()}opts.onProgress?.(n,doc.numPages);
 }
 checkAbort(opts.signal);return rows;
}
export function linkCsv(items:LinkRow[]){return utilityCsv(['page','kind','destination_page','target','annotation_id'],items.map(v=>[v.page,v.kind,v.destinationPage,v.target,v.annotationId]))}
export type NativeTextPage={page:number;text:string;words:number;characters:number;hasText:boolean};
export function nativeTextStats(page:number,text:string):NativeTextPage{
 const normalized=text.normalize('NFC');const words=normalized.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’\-]*/gu)?.length??0;
 return {page,text:normalized,words,characters:Array.from(normalized).length,hasText:normalized.trim().length>0};
}
export async function nativeTextPages(doc:PDFDocumentProxy,opts:ReadOptions={}):Promise<NativeTextPage[]>{
 await assertReadableUtility(doc);let totalChars=0;const result:NativeTextPage[]=[];
 for(let n=1;n<=doc.numPages;n++){
  checkAbort(opts.signal);const page=await doc.getPage(n),assembler=new PdfTextAssembler(),reader=page.streamTextContent({includeMarkedContent:false}).getReader();
  const abort=()=>void reader.cancel().catch(()=>{});opts.signal?.addEventListener('abort',abort,{once:true});let count=0,items=0;
  try{while(true){const {done,value}=await reader.read();checkAbort(opts.signal);if(done)break;
    for(const item of value?.items??[]){if(!('str' in item))continue;count+=item.str.length;items++;if(count>MAX_PAGE_TEXT||items>MAX_ITEMS||totalChars+count>MAX_TEXT)fail('Lớp chữ vượt giới hạn an toàn. Hãy tách PDF trước.');assembler.push(item);}
   }
   const text=assembler.finish();totalChars+=text.length;if(totalChars>MAX_TEXT)fail('Lớp chữ vượt giới hạn an toàn.');
   result.push(nativeTextStats(n,text));opts.onProgress?.(n,doc.numPages);
  }finally{opts.signal?.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();page.cleanup()}
 }
 checkAbort(opts.signal);return result;
}
export function nativeStatsCsv(rows:NativeTextPage[]){return utilityCsv(['page','words','characters','has_native_text'],rows.map(v=>[v.page,v.words,v.characters,v.hasText]))}
export function nativeTextCsv(rows:NativeTextPage[]){return utilityCsv(['page','text'],rows.map(v=>[v.page,v.text]))}
export type CompareRow={page:number;status:'same_native_text'|'different_native_text'|'no_native_text'|'only_a'|'only_b';wordsA:number|null;wordsB:number|null;charsA:number|null;charsB:number|null};
export function compareNativeText(a:NativeTextPage[],b:NativeTextPage[]):CompareRow[]{
 if(a.length>UTILITY_MAX_PAGES||b.length>UTILITY_MAX_PAGES)fail('So sánh tối đa 500 trang mỗi tệp.');
 return Array.from({length:Math.max(a.length,b.length)},(_,i)=>{
  const x=a[i],y=b[i];const status=!x?'only_b':!y?'only_a':!x.hasText&&!y.hasText?'no_native_text':x.text===y.text?'same_native_text':'different_native_text';
  return {page:i+1,status,wordsA:x?.words??null,wordsB:y?.words??null,charsA:x?.characters??null,charsB:y?.characters??null};
 });
}
export function compareCsv(rows:CompareRow[]){return utilityCsv(['page','status','words_a','words_b','characters_a','characters_b'],rows.map(v=>[v.page,v.status,v.wordsA,v.wordsB,v.charsA,v.charsB]))}
