/** Structural PDF optimization, not a scan/image recompressor. It does not
 * intentionally rasterize pages or degrade image quality. PDF signatures are
 * not preserved by reserialization; refuse known forms with signature fields
 * or catalog permissions. Keep the input if reserialization is not smaller. */
import {PDFDocument,PDFName,PDFSignature} from 'pdf-lib';
import {formFlags} from './pdf-document-flags.ts';
import {validatePdfBudget,type PdfBytes} from './pdf-engine.ts';
export type StructureOptimization={bytes:Uint8Array;originalBytes:number;outputBytes:number;smaller:boolean};
export async function optimizePdfStructure(input:PdfBytes):Promise<StructureOptimization>{
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 validatePdfBudget(bytes.byteLength);
 if(!bytes.length)throw Error('Tệp PDF rỗng.');
 let doc:PDFDocument;
 try{doc=await PDFDocument.load(bytes,{ignoreEncryption:false,updateMetadata:false,throwOnInvalidObject:true})}
 catch(error){throw Error(error instanceof Error&&/encrypt/i.test(error.message)?'PDF được bảo vệ hoặc mã hóa. Hãy mở khóa hợp pháp trước.':'Không thể đọc PDF để tối ưu.');}
 validatePdfBudget(bytes.byteLength,doc.getPageCount());
 const flags=formFlags(doc);
 if(flags.hasXfa)throw Error('Không tối ưu biểu mẫu XFA động.');
 if(flags.hasDigitalSignature||doc.catalog.has(PDFName.of('Perms'))||
   (doc.catalog.has(PDFName.of('AcroForm'))&&doc.getForm().getFields().some(field=>field instanceof PDFSignature)))throw Error('PDF có trường chữ ký số hoặc quyền chứng thực. Không tối ưu cấu trúc để tránh làm mất hiệu lực.');
 const candidate=await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
 const smaller=candidate.byteLength<bytes.byteLength;
 return {bytes:smaller?candidate:bytes,originalBytes:bytes.byteLength,outputBytes:smaller?candidate.byteLength:bytes.byteLength,smaller};
}
