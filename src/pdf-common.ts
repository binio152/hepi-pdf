/** Common local PDF workflows. Cropping/flattening are not privacy redaction.
 * No password bypass, digital-signature modification, XFA conversion, or
 * external services. Work on a separately loaded copy of the original PDF. */
import {PDFDocument,PDFName,PDFNumber,PDFAcroTerminal,PDFField,PDFTextField,PDFCheckBox,PDFRadioGroup,PDFDropdown,PDFOptionList,PDFSignature,StandardFonts,PDFBool,PDFArray,PDFDict,PDFRef,type PDFFont} from 'pdf-lib';
import {formFlags} from './pdf-document-flags.ts';
import fontkit from '@pdf-lib/fontkit';
import {PdfEngineError,validatePdfBudget,type PdfBytes} from './pdf-engine.ts';
export type PageCrop={page:number;left:number;top:number;right:number;bottom:number};
export type FormValue=string|boolean|string[]|null;
export type FormField={name:string;type:'text'|'checkbox'|'radio'|'dropdown'|'option-list'|'signature'|'unsupported';value:FormValue;options?:string[];readOnly:boolean;required:boolean;multiline?:boolean;multiSelect?:boolean;maxLength?:number;editable?:boolean};
export type FormInspection={fields:FormField[];hasXfa:boolean;hasDigitalSignature:boolean;canFill:boolean;warnings:string[]};
export type FillFormOptions={flatten?:boolean;fontBytes?:PdfBytes};
const MAX_FIELDS=5_000,MAX_TEXT=20_000;
const bytesOf=(value:PdfBytes)=>value instanceof Uint8Array?value:new Uint8Array(value);
const fail=(code:string,message:string):never=>{throw new PdfEngineError(code,message)};
async function load(input:PdfBytes){
 validatePdfBudget(input.byteLength);if(!input.byteLength)fail('invalid_pdf','Tệp PDF rỗng.');
 let doc:PDFDocument;
 try{doc=await PDFDocument.load(bytesOf(input),{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true})}
 catch(error){if(error instanceof Error&&/encrypt/i.test(error.message))fail('encrypted_pdf','PDF được bảo vệ bằng mật khẩu. Hãy mở khóa hợp pháp trước khi chỉnh sửa.');return fail('invalid_pdf','Không thể đọc PDF hoặc biểu mẫu này.')}
 if(doc.isEncrypted)fail('encrypted_pdf','PDF được bảo vệ bằng mật khẩu.');validatePdfBudget(input.byteLength,doc.getPageCount());return doc;
}
const name=(s:string)=>PDFName.of(s);
function ensureModifiable(flags:ReturnType<typeof formFlags>){
 if(flags.hasDigitalSignature)fail('signed_pdf','PDF có chữ ký số hoặc quyền chứng thực. Chỉnh sửa có thể làm chữ ký mất hiệu lực; không thực hiện trên tệp này.');
 if(flags.hasXfa)fail('xfa_unsupported','Biểu mẫu XFA động không được hỗ trợ. Hãy dùng biểu mẫu AcroForm thông thường.');
}
/** Reject document-changing workflows that would invalidate signatures or XFA. */
export function assertPdfModifiable(doc:PDFDocument){ensureModifiable(formFlags(doc))}
function visibleGeometry(page:ReturnType<PDFDocument['getPage']>){
 const media=page.getMediaBox(),raw=page.getCropBox();
 const x=Math.max(media.x,raw.x),y=Math.max(media.y,raw.y),r=Math.min(media.x+media.width,raw.x+raw.width),t=Math.min(media.y+media.height,raw.y+raw.height);
 const crop=r>x&&t>y?{x,y,width:r-x,height:t-y}:media;
 const angle=page.getRotation().angle,rotation=angle%90===0?((angle%360)+360)%360:0;
 const unit=page.node.lookupMaybe(name('UserUnit'),PDFNumber)?.asNumber()??1,userUnit=unit>0&&Number.isFinite(unit)?unit:1;
 return {crop,rotation,userUnit};
}
function cropPoint(c:ReturnType<typeof visibleGeometry>,u:number,v:number){
 const p=c.crop;
 switch(c.rotation){case 90:return{x:p.x+v*p.width,y:p.y+u*p.height};case 180:return{x:p.x+(1-u)*p.width,y:p.y+v*p.height};case 270:return{x:p.x+(1-v)*p.width,y:p.y+(1-u)*p.height};default:return{x:p.x+u*p.width,y:p.y+(1-v)*p.height};}
}
/** Calculate margins as fractions of the displayed page, including rotations.
 * Set only CropBox (user units); original MediaBox and other page contents
 * remain intact. Cropped-away text can still be recovered. */
export function cropDocumentPages(doc:PDFDocument,crops:readonly PageCrop[]):boolean{
 if(!crops.length)return false;
 assertPdfModifiable(doc);
 const seen=new Set<number>(),updates:{page:ReturnType<PDFDocument['getPage']>;x:number;y:number;width:number;height:number}[]=[];
 for(const item of crops){
  const {page,left,top,right,bottom}=item;
  if(!Number.isInteger(page)||page<0||page>=doc.getPageCount()||seen.has(page)||![left,top,right,bottom].every(v=>Number.isFinite(v)&&v>=0&&v<1)||left+right>=1||top+bottom>=1)fail('invalid_crop','Lề cắt không hợp lệ hoặc trang bị lặp.');
  seen.add(page);if(left===0&&top===0&&right===0&&bottom===0)continue;
  const target=doc.getPage(page),geometry=visibleGeometry(target),a=cropPoint(geometry,left,top),b=cropPoint(geometry,1-right,1-bottom);
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),width=Math.abs(b.x-a.x),height=Math.abs(b.y-a.y);
  if(!Number.isFinite(width)||!Number.isFinite(height)||width*geometry.userUnit<1||height*geometry.userUnit<1)fail('invalid_crop','Vùng giữ lại quá nhỏ.');
  updates.push({page:target,x,y,width,height});
 }
 if(!updates.length)return false;
 for(const {page,x,y,width,height} of updates)page.setCropBox(x,y,width,height);
 return true;
}
export async function cropPdfPages(input:PdfBytes,crops:readonly PageCrop[]):Promise<Uint8Array>{
 const doc=await load(input);if(!cropDocumentPages(doc,crops))return new Uint8Array(bytesOf(input));
 return doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
}
function descriptor(field:PDFField):FormField{
 const base={name:field.getName(),readOnly:field.isReadOnly(),required:field.isRequired()};
 if(field instanceof PDFSignature)return {...base,type:'signature',value:null,readOnly:true};
 if(field instanceof PDFTextField){
  // Password/file-picker/rich text fields have special semantics that this
  // basic AcroForm editor must not silently flatten or convert.
  if(field.isPassword()||field.isFileSelector()||field.isRichFormatted())return {...base,type:'unsupported',value:null,readOnly:true};
  return {...base,type:'text',value:field.getText()??'',multiline:field.isMultiline(),maxLength:field.getMaxLength()};
 }
 if(field instanceof PDFCheckBox)return {...base,type:'checkbox',value:field.isChecked()};
 if(field instanceof PDFRadioGroup)return {...base,type:'radio',value:field.getSelected()??null,options:field.getOptions()};
 if(field instanceof PDFDropdown)return {...base,type:'dropdown',value:field.isMultiselect()?field.getSelected():field.getSelected()[0]??null,options:field.getOptions(),multiSelect:field.isMultiselect(),editable:field.isEditable()};
 if(field instanceof PDFOptionList)return {...base,type:'option-list',value:field.isMultiselect()?field.getSelected():field.getSelected()[0]??null,options:field.getOptions(),multiSelect:field.isMultiselect()};
 return {...base,type:'unsupported',value:null,readOnly:true};
}
function formFields(doc:PDFDocument,flags:ReturnType<typeof formFlags>){
 if(!flags.acro||flags.hasXfa)return {form:null,fields:[] as FormField[],byName:new Map<string,PDFField>()};
 const form=doc.getForm(),all=form.getFields(),fields=all.map(descriptor),byName=new Map(all.map(f=>[f.getName(),f]));
 // pdf-lib skips unknown terminal field types. Expose them as unsupported
 // rather than say all fields are safe to flatten.
 const known=new Set(all.map(f=>f.ref.toString()));
 for(const [raw,ref] of flags.acro.getAllFields()){
  if(raw instanceof PDFAcroTerminal&&!known.has(ref.toString())){
   const n=raw.getFullyQualifiedName()??('field-'+ref.objectNumber);
   fields.push({name:n,type:'unsupported',value:null,readOnly:true,required:raw.hasFlag(2)});
  }
 }
 if(fields.length>MAX_FIELDS)fail('form_limit','Biểu mẫu có quá nhiều trường (tối đa 5.000).');
 // Ambiguous duplicate field names should not be silently targeted.
 if(new Set(fields.map(f=>f.name)).size!==fields.length)fail('unsupported_form','Biểu mẫu có tên trường trùng, không thể chỉnh sửa an toàn.');
 return {form,fields,byName};
}
export async function inspectPdfForm(input:PdfBytes):Promise<FormInspection>{
 const doc=await load(input),flags=formFlags(doc);
 const {fields}=formFields(doc,flags),warnings:string[]=[];
 if(flags.hasXfa)warnings.push('Biểu mẫu XFA động không được hỗ trợ.');
 if(flags.hasDigitalSignature)warnings.push('Tệp có chữ ký số/quyền chứng thực, không chỉnh sửa vì có thể làm mất hiệu lực.');
 if(!flags.acro)warnings.push('Không tìm thấy biểu mẫu AcroForm có thể điền.');
 if(fields.some(f=>f.type==='unsupported'||f.type==='signature'))warnings.push('Một số trường đặc biệt hoặc chữ ký không thể chỉnh sửa hoặc làm phẳng.');
 if(fields.some(f=>f.readOnly))warnings.push('Các trường chỉ đọc không được chỉnh sửa.');
 return {fields:flags.hasDigitalSignature?fields.map(f=>({...f,readOnly:true})):fields,hasXfa:flags.hasXfa,hasDigitalSignature:flags.hasDigitalSignature,canFill:!flags.hasXfa&&!flags.hasDigitalSignature&&fields.some(f=>!f.readOnly&&f.type!=='unsupported'&&f.type!=='signature'),warnings};
}
let localFontPromise:Promise<Uint8Array>|undefined;
async function localFont(){
 if(!localFontPromise)localFontPromise=fetch(new URL('./assets/NotoSans-Regular.ttf',import.meta.url)).then(async response=>{if(!response.ok)throw Error();return new Uint8Array(await response.arrayBuffer())}).catch(()=>{localFontPromise=undefined;return fail('font_unavailable','Không tải được phông chữ tiếng Việt tích hợp.')});
 return localFontPromise;
}
async function chooseFont(doc:PDFDocument,strings:string[],provided?:PdfBytes):Promise<PDFFont>{
 const standard=await doc.embedFont(StandardFonts.Helvetica),supported=new Set(standard.getCharacterSet());
 const chars=strings.flatMap(s=>[...s.replace(/[\r\n\t]/g,'')]);
 if(!provided&&chars.every(c=>supported.has(c.codePointAt(0)!)))return standard;
 try{doc.registerFontkit(fontkit);const font=await doc.embedFont(provided?bytesOf(provided):await localFont(),{subset:true}),map=new Set(font.getCharacterSet());
  if(chars.some(c=>!map.has(c.codePointAt(0)!)))fail('unsupported_text','Phông chữ tích hợp không hỗ trợ một hoặc nhiều ký tự.');
  return font;
 }catch(e){if(e instanceof PdfEngineError)throw e;return fail('font_unavailable','Không thể nhúng phông chữ vào biểu mẫu.')}
}
function validText(value:unknown,field:FormField){
 if(typeof value!=='string')fail('invalid_form_value','Giá trị trường văn bản không hợp lệ: '+field.name);
 const str=(value as string).normalize('NFC');
 if(str.length>Math.min(MAX_TEXT,field.maxLength??MAX_TEXT)||(/[\r\n]/.test(str)&&field.type==='text'&&!field.multiline)||/[\u0000\u000b\u000c]/.test(str))fail('invalid_form_value','Văn bản quá dài hoặc xuống dòng không hợp lệ: '+field.name);
 return str;
}
function validateValue(value:FormValue,field:FormField):FormValue{
 if(field.readOnly||field.type==='unsupported'||field.type==='signature')fail('field_readonly','Không thể chỉnh sửa trường: '+field.name);
 if(field.type==='text')return value===null?null:validText(value,field);
 if(field.type==='checkbox'){if(value!==null&&typeof value!=='boolean')fail('invalid_form_value','Ô chọn cần giá trị đúng/sai: '+field.name);return value??false;}
 if(field.type==='radio'){
  if(value!==null&&(typeof value!=='string'||!field.options?.includes(value)))fail('invalid_form_value','Lựa chọn không hợp lệ: '+field.name);
  return value;
 }
 if(value===null)return null;
 const choices=typeof value==='string'?[value]:Array.isArray(value)?value:null;
 if(!choices||choices.length>MAX_FIELDS||(!field.multiSelect&&choices.length>1)||new Set(choices).size!==choices.length||choices.some(v=>typeof v!=='string'||(!field.options?.includes(v)&&!field.editable)))fail('invalid_form_value','Lựa chọn không hợp lệ: '+field.name);
 // Preserve exact option labels (including decomposed Unicode) instead of
 // normalizing an existing option into a value absent from the PDF.
 const checked=choices!.map(v=>{const normalized=validText(v,field);return field.options?.includes(v)?v:normalized});
 return field.multiSelect?checked:checked[0]??null;
}
function updateField(field:PDFField,value:FormValue){
 if(field instanceof PDFTextField){field.setText(value===null?undefined:value as string);return;}
 if(field instanceof PDFCheckBox){value?field.check():field.uncheck();return;}
 if(field instanceof PDFRadioGroup){if(value===null){if(field.getSelected()&&!field.isOffToggleable())fail('invalid_form_value','Nhóm radio không cho phép bỏ lựa chọn: '+field.getName());field.clear()}else field.select(value as string);return;}
 if(field instanceof PDFDropdown||field instanceof PDFOptionList){value===null||(Array.isArray(value)&&!value.length)?field.clear():field.select(value as string|string[]);return;}
 fail('field_readonly','Không thể chỉnh sửa trường: '+field.getName());
}
function appearanceText(field:PDFField):string[]{
 if(field instanceof PDFTextField)return [field.getText()??''];
 if(field instanceof PDFOptionList)return [...field.getOptions(),...field.getSelected()];
 if(field instanceof PDFDropdown)return field.getSelected();
 return [];
}
function appearance(field:PDFField,font:PDFFont){
 if(field instanceof PDFTextField||field instanceof PDFDropdown||field instanceof PDFOptionList)field.updateAppearances(font);
 else if(field instanceof PDFCheckBox||field instanceof PDFRadioGroup)field.updateAppearances();
}
export async function fillPdfForm(input:PdfBytes,values:Record<string,FormValue>,options:FillFormOptions={}):Promise<Uint8Array>{
 const doc=await load(input),flags=formFlags(doc);ensureModifiable(flags);
 const {form,fields,byName}=formFields(doc,flags);if(!form||!fields.length)fail('no_form','Không tìm thấy biểu mẫu AcroForm.');
 if(!values||typeof values!=='object'||Array.isArray(values))fail('invalid_form_value','Giá trị biểu mẫu không hợp lệ.');
 const edits=Object.entries(values),descriptors=new Map(fields.map(f=>[f.name,f]));
 if(!edits.length&&!options.flatten)return new Uint8Array(bytesOf(input));
 if(options.flatten&&fields.some(f=>f.type==='unsupported'||f.type==='signature'))fail('flatten_unsupported','Không làm phẳng biểu mẫu chứa trường đặc biệt hoặc chữ ký.');
 // Validate all requested fields before any mutations. Conflicting and
 // unknown choices cannot silently modify PDF field options/flags.
 const validated=edits.map(([key,value])=>{const d=descriptors.get(key);if(!d||!byName.has(key))fail('unknown_form_field','Không tìm thấy trường: '+key);return {field:byName.get(key)!,value:validateValue(value,d!)}});
 try{
  for(const {field,value} of validated)updateField(field,value);
  const changed=validated.map(v=>v.field);
  // Flatten only compatible fields with valid widget appearances. Missing
  // appearances are generated before flattening; existing unchanged layouts
  // remain as authored whenever possible.
  const toUpdate=options.flatten?[...new Set([...changed,...form!.getFields().filter(f=>f.needsAppearancesUpdate())])]:changed;
  const font=await chooseFont(doc,toUpdate.flatMap(appearanceText),options.fontBytes);
  for(const field of toUpdate)appearance(field,font);
  if(options.flatten){
   // PDF-lib's flatten removes field child objects but can leave their
   // now-dangling widget refs in page /Annots. Capture ONLY the widgets of
   // the fields the caller explicitly requested to flatten, before mutation.
   const widgetObjects=new Set(form!.getFields().flatMap(f=>f.acroField.getWidgets().map(w=>w.dict)));
   const widgetRefs=new Set([...widgetObjects].map(w=>doc.context.getObjectRef(w)).filter(ref=>ref!==undefined));
   form!.flatten({updateFieldAppearances:false});
   if(form!.getFields().length||flags.acro!.getAllFields().length)fail('flatten_unsupported','Biểu mẫu vẫn còn trường tương tác; chưa thể làm phẳng an toàn.');
   for(const page of doc.getPages()){
    const raw=page.node.get(name('Annots'));
    if(!raw)continue;
    const annots=page.node.lookupMaybe(name('Annots'),PDFArray);
    if(!annots)throw new PdfEngineError('flatten_unsupported','Không thể xác minh chú thích sau khi làm phẳng.');
    for(let i=annots.size()-1;i>=0;i--){
     const entry=annots.get(i),resolved=doc.context.lookup(entry);
     if(entry instanceof PDFRef&&widgetRefs.has(entry)||widgetObjects.has(entry as PDFDict)||widgetObjects.has(resolved as PDFDict)){annots.remove(i);continue}
     if(!(resolved instanceof PDFDict))fail('flatten_unsupported','Có chú thích không xác định sau khi làm phẳng.');
     if((resolved as PDFDict).get(name('Subtype'))?.toString()==='/Widget')fail('flatten_unsupported','Biểu mẫu vẫn còn vùng nhập liệu chưa làm phẳng.');
    }
   }
   doc.catalog.delete(name('AcroForm'));
  }
  // The generated appearances carry embedded fonts, and source catalog,
  // page geometry, unedited fields and metadata remain in this document.
  // Do not ask PDF-lib to auto-regenerate appearances using Helvetica.
  return await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
 }catch(error){if(error instanceof PdfEngineError)throw error;return fail('form_unsupported','Không thể điền hoặc làm phẳng biểu mẫu này một cách an toàn.')}
}
