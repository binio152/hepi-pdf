/** Shared conservative detection of PDF signatures/certification and dynamic XFA. */
import {PDFDocument,PDFDict,PDFName,PDFNull} from 'pdf-lib';
const name=(s:string)=>PDFName.of(s);
const present=(value:unknown)=>value!==undefined&&value!==null&&value!==PDFNull;
export function formFlags(doc:PDFDocument){
 const acro=doc.catalog.getAcroForm();
 const hasXfa=!!acro&&present(acro.dict.get(name('XFA')));
 // Any genuine signed field or signature dictionary with /ByteRange is
 // treated as signed. Do not rewrite even if a viewer says signature invalid.
 let hasDigitalSignature=present(doc.catalog.get(name('Perms')));
 if(!hasDigitalSignature){
  for(const [,object] of doc.context.enumerateIndirectObjects()){
   if(!(object instanceof PDFDict))continue;
   const ft=object.get(name('FT'))?.toString(),v=object.get(name('V'));
   if((ft==='/Sig'&&present(v))||(present(object.get(name('ByteRange')))&&present(object.get(name('Contents'))))){hasDigitalSignature=true;break;}
  }
 }
 if(!hasDigitalSignature&&acro&&!hasXfa){
  for(const [field] of acro.getAllFields()){
   if(field.getInheritableAttribute(name('FT'))?.toString()==='/Sig'&&present(field.V())){hasDigitalSignature=true;break;}
  }
 }
 return {acro,hasXfa,hasDigitalSignature};
}
