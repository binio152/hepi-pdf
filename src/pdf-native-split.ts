/** Native PDF page-copy batches. No rasterization, no source persistence.
 * pdf-lib parses a full source graph, therefore the source cap is deliberately
 * lower than the PDF.js range-reading/raster paths. */
import {PDFDocument,PDFName,PDFNull,PDFArray} from 'pdf-lib';
import {formFlags} from './pdf-document-flags.ts';
import {NativeSplitPartBudgetError,nativeSplitSourceLimit} from './pdf-native-split-policy.ts';
const MiB=1024*1024;
const name=(s:string)=>PDFName.of(s);
const present=(v:unknown)=>v!==undefined&&v!==null&&v!==PDFNull;
function assertNativeSource(doc:PDFDocument){
 if(doc.isEncrypted)throw Error('PDF được mã hóa hoặc giới hạn quyền. Không tách theo đoạn.');
 const flags=formFlags(doc);
 if(flags.hasDigitalSignature||flags.hasXfa)throw Error('Không tách PDF ký số, có quyền chứng thực hoặc XFA.');
 if(flags.acro||present(doc.catalog.get(name('AcroForm'))))throw Error('Không tách PDF có biểu mẫu, để tránh làm mất trường dữ liệu.');
 // Native page copies do not preserve aliases, bookmarks, documents embedded
 // in the catalog, or structure/navigation across separately exported parts.
 for(const key of ['Outlines','Names','Dests','OpenAction','AA','Collection','AF','StructTreeRoot','PageLabels','OCProperties','Threads','Requirements','SpiderInfo','Permissions'])
  if(present(doc.catalog.get(name(key))))throw Error('PDF có dấu trang, cấu trúc hoặc dữ liệu tương tác. Không tách theo đoạn để tránh mất dữ liệu.');
 for(const page of doc.getPages()){
  if(present(page.node.get(name('Annots')))){
   const a=page.node.lookupMaybe(name('Annots'),PDFArray);
   if(!a||a.size()>0)throw Error('PDF có chú thích, liên kết hoặc trường tương tác. Không tách theo đoạn.');
  }
  for(const key of ['AA','AF','StructParents','PresSteps'])if(present(page.node.get(name(key))))throw Error('PDF có cấu trúc trang đặc biệt. Không tách theo đoạn.');
 }
}
export async function openNativeSplit(source:Blob,constrained:boolean){
 if(!source.size||source.size>nativeSplitSourceLimit(constrained))throw Error('Tách PDF gốc: tối đa '+(nativeSplitSourceLimit(constrained)/MiB)+' MiB trên thiết bị này; PDF gốc phải đọc toàn bộ vào bộ nhớ.');
 let doc;
 try{doc=await PDFDocument.load(await source.arrayBuffer(),{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true})}
 catch(e){throw Error(e instanceof Error&&/encrypt/i.test(e.message)?'PDF được mã hóa hoặc giới hạn quyền. Không tách theo đoạn.':'Không thể đọc PDF gốc an toàn.')}
 const count=doc.getPageCount();if(count<1||count>1500)throw Error('Cần 1 đến 1.500 trang PDF.');
 assertNativeSource(doc);
 return {pageCount:count,async part(indices:readonly number[],maxPartBytes:number){
  if(!Number.isSafeInteger(maxPartBytes)||maxPartBytes<1||maxPartBytes>48*MiB)throw Error('Ngân sách đoạn không hợp lệ.');
  if(!indices.length||indices.length>50||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0||i>=count))throw Error('Trang không còn hợp lệ với tệp gốc.');
  const output=await PDFDocument.create({updateMetadata:false});
  // One copyPages per batch lets pdf-lib deduplicate shared fonts/images
  // inside this output; never accumulate multiple output documents.
  const copied=await output.copyPages(doc,Array.from(indices));
  for(const page of copied)output.addPage(page);
  if(output.getPageCount()!==indices.length)throw Error('Số trang đoạn không khớp.');
  const bytes=await output.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
  if(bytes.byteLength>maxPartBytes)throw new NativeSplitPartBudgetError();
  return bytes;
 }}
}
