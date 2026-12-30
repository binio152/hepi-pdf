/** The toolbar changes tool context or opens a file picker; it never replaces
 * the active PDF. Export operations still use the existing engine. */
export const workspaceExtraGroups=[
 {label:'Quản lý trang',items:[{id:'merge',name:'Gộp PDF · thêm tệp'},{id:'split',name:'Tách PDF'},{id:'numbers',name:'Đánh số trang'},{id:'watermark',name:'Dấu chìm'}]},
 {label:'Chuyển đổi',items:[{id:'images',name:'Ảnh sang PDF · thêm trang'},{id:'toimage',name:'PDF sang ảnh'},{id:'textout',name:'Trích xuất văn bản'},{id:'ocr',name:'Nhận dạng chữ (OCR)'},{id:'compress',name:'Nén PDF'}]},
] as const
export const workspaceOutputModes=['split','numbers','watermark','toimage','textout','ocr','compress'] as const;
export type WorkspaceOutputMode=typeof workspaceOutputModes[number];
export function isWorkspaceOutputMode(mode:string):mode is WorkspaceOutputMode{
 return (workspaceOutputModes as readonly string[]).includes(mode)
}
type Action={kind:'none'}|{kind:'error';message:string}|{kind:'appendPdf'}|{kind:'appendImages'}|{kind:'showTool';mode:WorkspaceOutputMode};
export function workspaceExtraAction(next:string,context:{busy:boolean;cropPending:boolean;secureJob:boolean}):Action{
 if(context.busy||!next)return {kind:'none'};
 if(context.cropPending)return {kind:'error',message:'Lề đang xem trước chưa được áp dụng. Áp dụng hoặc đặt lại lề trước khi đổi công cụ.'};
 if(next==='merge')return {kind:'appendPdf'};
 if(next==='images')return context.secureJob?{kind:'error',message:'Hoàn tất hoặc dọn kế hoạch xuất theo đoạn trước khi thêm ảnh.'}:{kind:'appendImages'};
 return isWorkspaceOutputMode(next)?{kind:'showTool',mode:next}:{kind:'none'}
}
export function isImageInput(selectedMode:string,append:boolean,appendImages:boolean){
 return append?appendImages:selectedMode==='images'
}

/** All normal home actions open the same complete editor. Viewport size is
 * deliberately not part of this routing policy; it controls layout only. */
export type WorkspaceEntryMode='edit'|'merge'|'organize'|'split'|'images'|'toimage'|'textout'|'compress'|'numbers'|'watermark'|'ocr'|'phone'|'crop'|'search'|'workflow';
export function workspaceEntryPlan(mode:WorkspaceEntryMode,mainImport=false,utility?:'pages'|'documents'){return {mode,workspace:true as const,accept:mode==='images'?'image/png,image/jpeg':'application/pdf,.pdf',multiple:!utility&&(mainImport||mode==='merge'||mode==='images'),openTools:!mainImport,utility:utility??null}}

/** Page insertion and duplication share the absolute editor/export limit. */
export function canAddWorkspacePages(count:number,added=1){return Number.isSafeInteger(count)&&count>=0&&Number.isSafeInteger(added)&&added>0&&count+added<=1500}

/** Some native scan/render helpers sort or deduplicate requested source
 * indexes. Reuse a reader only for an unmodified, strictly ordered source
 * slice. Reordered/duplicate logical draft pages must be materialized. */
export function canReuseRawDraftPages(pages:readonly {source?:object;index:number;rotation:number;crop?:unknown;overlays:readonly unknown[]}[]){
 const source=pages[0]?.source;
 return !!source&&pages.every((page,i)=>page.source===source&&page.rotation===0&&!page.crop&&!page.overlays.length&&(!i||pages[i-1].index<page.index));
}

/** Clearing/applying a pending crop resolves only related guard messages. */
export function withoutPendingCropError(error:string){
 return ['Lề đang xem trước chưa được áp dụng.','Áp dụng hoặc đặt lại khung cắt đang xem trước','Áp dụng hoặc đặt lại lề đang xem trước.','Khung cắt chưa áp dụng.'].some(prefix=>error.startsWith(prefix))?'':error;
}
