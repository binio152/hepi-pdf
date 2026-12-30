/** Separate, local page utilities. Never use an editor draft or a privacy mask.
 * Reconstructive output cannot preserve interactive document structures;
 * fail closed when those are detected rather than silently drop them. */
import {PDFDocument,PDFPage,PDFName,PDFNumber,PDFArray,PDFNull,degrees} from 'pdf-lib';
import {loadPdfDocument,validatePdfBudget,PdfEngineError,PDF_MAX_PAGES,type PdfBytes} from './pdf-engine.ts';
import {assertPdfModifiable} from './pdf-common.ts';
import {formFlags} from './pdf-document-flags.ts';

export const PAGE_UTILITY_INPUT_LIMIT=120*1024**2, PAGE_UTILITY_LAYOUT_INPUT_LIMIT=60*1024**2;
export const PAGE_UTILITY_SOURCE_PAGES=500, PAGE_UTILITY_LAYOUT_PAGES=250, PAGE_UTILITY_OUTPUT_LIMIT=100*1024**2, PAGE_UTILITY_MAX_FILES=20;
export const PAGE_UTILITY_TOOLS=[
 {id:'duplicate',name:'Nhân đôi nhiều trang',group:'order',hint:'Nhân các trang đã chọn ngay sau bản gốc.'},
 {id:'reverse',name:'Đảo thứ tự',group:'order',hint:'Đảo toàn bộ thứ tự từ cuối về đầu.'},
 {id:'duplex',name:'Ghép scan hai mặt',group:'order',hint:'Xen kẽ tập mặt trước và tập mặt sau.'},
 {id:'insertBlank',name:'Chèn trang trắng định kỳ',group:'order',hint:'Chèn trang trắng sau mỗi nhóm N trang.'},
 {id:'breakpoints',name:'Tách tại mốc trang',group:'split',hint:'Tạo nhiều PDF tại các mốc tự chọn.'},
 {id:'oddEven',name:'Tách trang lẻ/chẵn',group:'split',hint:'Tạo riêng hai PDF mặt lẻ và mặt chẵn.'},
 {id:'normalize',name:'Chuẩn hóa khổ giấy',group:'print',hint:'Đồng nhất A4 hoặc Letter, giữ tỷ lệ nội dung.'},
 {id:'margins',name:'Thêm lề giấy',group:'print',hint:'Mở rộng khổ trang, không cắt nội dung đang hiển thị.'},
 {id:'nup',name:'Gộp nhiều trang trên một tờ',group:'print',hint:'In tiết kiệm 2 hoặc 4 trang trên mỗi mặt giấy.'},
 {id:'booklet',name:'Dàn trang sách gấp',group:'print',hint:'Sắp xếp cặp trang để in hai mặt và gấp sách.'},
] as const;
export type PageUtilityId=typeof PAGE_UTILITY_TOOLS[number]['id'];
export type PageUtilityOptions={
 tool:PageUtilityId; selection?:string;copies?:number;reverseBacks?:boolean;interval?:number;includeLast?:boolean;
 breakpoints?:string;paper?:'a4'|'letter';insetMm?:number;topMm?:number;rightMm?:number;bottomMm?:number;leftMm?:number;nup?:2|4;
};
export type UtilityPageInfo={width:number;height:number;rotation:number};
export type UtilityInputInfo={name:string;byteLength:number;pages:UtilityPageInfo[]};
export type UtilityInput={bytes:PdfBytes;name:string};
type Ref={source:number;page:number};
type Blank={blank:{width:number;height:number}};
type CopyRef=Ref|Blank;
type Size={width:number;height:number};
type Placement={ref:Ref;x:number;y:number;width:number;height:number};
type LayoutPage={size:Size;placements:Placement[]};
export type UtilityOutputPlan={suffix:string;kind:'copy';pages:CopyRef[]}|{suffix:string;kind:'layout';pages:LayoutPage[]};
export type UtilityResult={filename:string;bytes:Uint8Array;pageCount:number};
const name=(s:string)=>PDFName.of(s);
const mm=(n:number)=>n*72/25.4;
const fail=(code:string,message:string):never=>{throw new PdfEngineError(code,message)};
const present=(v:unknown)=>v!==undefined&&v!==null&&v!==PDFNull;
const int=(v:unknown,min:number,max:number,label:string):number=>{if(typeof v!=='number'||!Number.isInteger(v)||v<min||v>max)fail('invalid_input',label+' không hợp lệ.');return v as number};
function measurement(v:unknown,label:string,max=50){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max)fail('invalid_input',label+' cần từ 0 đến '+max+' mm.');return mm(v as number)}
function sizeValid(w:number,h:number){if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1||w>20_000||h>20_000)fail('invalid_geometry','Khổ trang nằm ngoài giới hạn an toàn.');return {width:w,height:h}}
function inputBudget(inputs:readonly {byteLength:number}[],layout=false){
 if(inputs.length<1||inputs.length>2||inputs.some(p=>!Number.isSafeInteger(p.byteLength)||p.byteLength<=0))fail('file_limit','Cần 1 hoặc 2 tệp PDF không rỗng.');
 const total=inputs.reduce((acc,p)=>acc+p.byteLength,0);validatePdfBudget(total);
 if(total>(layout?PAGE_UTILITY_LAYOUT_INPUT_LIMIT:PAGE_UTILITY_INPUT_LIMIT))fail('file_limit','Tổng dung lượng vượt '+(layout?'60':'120')+' MiB cho công cụ này. Hãy xử lý theo đoạn nhỏ.');
}
function sourceGeometry(page:PDFPage){
 const media=page.getMediaBox(),crop=page.getCropBox();
 const x=Math.max(media.x,crop.x),y=Math.max(media.y,crop.y),r=Math.min(media.x+media.width,crop.x+crop.width),t=Math.min(media.y+media.height,crop.y+crop.height);
 // Refuse malformed intersections; do not select a different visible region.
 if(![x,y,r,t].every(Number.isFinite)||r<=x||t<=y)fail('invalid_geometry','Trang có CropBox/MediaBox không hợp lệ.');
 const raw=page.getRotation().angle;if(!Number.isFinite(raw)||raw%90!==0)fail('invalid_geometry','Góc xoay trang không được hỗ trợ.');
 const rotation=((raw%360)+360)%360;
 const u=page.node.lookupMaybe(name('UserUnit'),PDFNumber)?.asNumber()??1;
 if(!Number.isFinite(u)||u<=0)fail('invalid_geometry','UserUnit của trang không hợp lệ.');
 const w=(r-x)*u,h=(t-y)*u;sizeValid(w,h);
 return {x,y,right:r,top:t,rawWidth:r-x,rawHeight:t-y,unit:u,rotation,width:rotation%180?h:w,height:rotation%180?w:h};
}
/** The copy/embed APIs do not preserve catalog navigation or interactive
 * features. Detect and refuse them conservatively (including arbitrary
 * annotations/widgets) before any output. Never flatten a form silently. */
function assertPlainDocument(doc:PDFDocument){
 assertPdfModifiable(doc);
 if(formFlags(doc).acro||present(doc.catalog.get(name('AcroForm'))))fail('interactive_pdf','PDF có biểu mẫu, không thể tái cấu trúc bằng công cụ trang này.');
 for(const key of ['Outlines','Names','Dests','OpenAction','AA','Collection','AF','StructTreeRoot','PageLabels','OCProperties','Threads','Requirements']){
  if(present(doc.catalog.get(name(key))))fail('interactive_pdf','PDF có cấu trúc tài liệu đặc biệt (liên kết, dấu trang hoặc dữ liệu tương tác). Công cụ này không làm mất cấu trúc đó.');
 }
 for(const page of doc.getPages()){
  const raw=page.node.get(name('Annots'));
  if(present(raw)){const annots=page.node.lookupMaybe(name('Annots'),PDFArray);if(!annots||annots.size()>0)fail('interactive_pdf','PDF có chú thích, liên kết hoặc trường tương tác trên trang. Không tái cấu trúc để tránh mất nội dung.');}
  for(const key of ['AA','AF','StructParents','PresSteps'])if(present(page.node.get(name(key))))fail('interactive_pdf','Trang có cấu trúc đặc biệt không thể sao chép an toàn.');
 }
}
async function readInputs(inputs:readonly UtilityInput[],layout=false){
 inputBudget(inputs.map(i=>({byteLength:i.bytes.byteLength})),layout);
 const docs:PDFDocument[]=[],infos:UtilityInputInfo[]=[];let count=0;
 for(const input of inputs){
  const doc=await loadPdfDocument(input.bytes);assertPlainDocument(doc);
  count+=doc.getPageCount();if(count>(layout?PAGE_UTILITY_LAYOUT_PAGES:PAGE_UTILITY_SOURCE_PAGES))fail('page_limit','Tổng số trang nguồn vượt '+(layout?'250':'500')+' trang cho công cụ này.');
  const pages=doc.getPages().map(p=>{const q=sourceGeometry(p);return {width:q.width,height:q.height,rotation:q.rotation}});
  docs.push(doc);infos.push({name:input.name,byteLength:input.bytes.byteLength,pages});
 }
 return {docs,infos};
}
export async function inspectPageUtilityInputs(inputs:readonly UtilityInput[]){return (await readInputs(inputs)).infos}
/** Strict one-based unique selection, preserving user ordering only for parse;
 * output duplication itself remains in original document order. */
export function parseUtilitySelection(value:unknown,count:number):number[]{
 if(typeof value!=='string'||!value.trim()||value.length>5000)fail('invalid_range','Nhập số trang, ví dụ 1, 3-5.');
 const seen=new Set<number>();
 for(const segment of (value as string).split(',')){
  const m=/^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(segment);
  if(!m)fail('invalid_range','Phạm vi không hợp lệ. Ví dụ 1, 3-5.');
  const a=Number(m![1]),b=Number(m![2]??m![1]);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<1||b<a||b>count)fail('invalid_range','Trang nằm ngoài tệp hoặc phạm vi bị đảo.');
  for(let i=a;i<=b;i++){if(seen.has(i-1))fail('invalid_range','Một trang được chọn nhiều lần.');seen.add(i-1);}
 }
 return Array.from(seen);
}
function refs(n:number,source=0):Ref[]{return Array.from({length:n},(_,page)=>({source,page}))}
function paperSize(paper:unknown,landscape=false):Size{
 if(paper!=='a4'&&paper!=='letter')fail('invalid_input','Chọn A4 hoặc Letter.');
 const [width,height]=paper==='a4'?[mm(210),mm(297)]:[612,792];return landscape?{width:height,height:width}:{width,height};
}
function fitted(ref:Ref,x:number,y:number,w:number,h:number):Placement{
 if(![x,y,w,h].every(Number.isFinite)||w<1||h<1)fail('invalid_geometry','Không còn đủ diện tích nội dung sau khi thêm lề.');
 return {ref,x,y,width:w,height:h};
}
function fitGrid(pages:Ref[],paper:unknown,n:2|4,inset:number):LayoutPage[]{
 const size=paperSize(paper,n===2),cols=2,rows=n===2?1:2;
 const w=(size.width-inset*(cols+1))/cols,h=(size.height-inset*(rows+1))/rows;const out:LayoutPage[]=[];
 for(let i=0;i<pages.length;i+=n){
  const placements=pages.slice(i,i+n).map((r,index)=>fitted(r,inset+(index%cols)*(w+inset),size.height-inset-h-Math.floor(index/cols)*(h+inset),w,h));
  out.push({size,placements});
 }
 return out;
}
function booklet(pages:Ref[],paper:unknown,inset:number):LayoutPage[]{
 const size=paperSize(paper,true),w=(size.width-inset*3)/2,h=size.height-inset*2,padded=Math.ceil(pages.length/4)*4;
 const out:LayoutPage[]=[];
 for(let i=0;i<padded/4;i++){
  for(const pair of [[padded-1-i*2,i*2],[i*2+1,padded-2-i*2]]){
   const placements=pair.flatMap((idx,side)=>idx<pages.length?[fitted(pages[idx],inset+side*(w+inset),inset,w,h)]:[]);
   out.push({size,placements});
  }
 }
 return out;
}
export function planPageUtility(infos:readonly UtilityInputInfo[],opts:PageUtilityOptions):UtilityOutputPlan[]{
 if(!opts||!PAGE_UTILITY_TOOLS.some(x=>x.id===opts.tool))fail('invalid_input','Công cụ không hợp lệ.');
 const layout=['normalize','margins','nup','booklet'].includes(opts.tool);
 inputBudget(infos,layout);
 if(infos.length!==(opts.tool==='duplex'?2:1))fail('file_limit',opts.tool==='duplex'?'Cần chọn PDF mặt trước và mặt sau.':'Cần chọn một PDF.');
 const count=infos.reduce((n,i)=>n+i.pages.length,0);
 if(infos.some(i=>!i.pages.length)||count>(layout?PAGE_UTILITY_LAYOUT_PAGES:PAGE_UTILITY_SOURCE_PAGES))fail('page_limit','Tổng trang nguồn vượt giới hạn công cụ.');
 for(const i of infos)for(const p of i.pages)sizeValid(p.width,p.height);
 const pages=refs(infos[0].pages.length),n=pages.length;
 const copy=(suffix:string,items:CopyRef[]):UtilityOutputPlan=>({kind:'copy',suffix,pages:items});
 const lay=(suffix:string,items:LayoutPage[]):UtilityOutputPlan=>({kind:'layout',suffix,pages:items});
 let result:UtilityOutputPlan[];
 switch(opts.tool){
  case 'duplicate':{
   const selected=new Set(parseUtilitySelection(opts.selection,n)),copies=int(opts.copies,1,5,'Số bản sao');
   if(n+selected.size*copies>PDF_MAX_PAGES)fail('page_limit','Số trang sau nhân đôi vượt 1.500.');
   result=[copy('nhan-doi',pages.flatMap(p=>selected.has(p.page)?Array.from({length:copies+1},()=>p):[p]))];break;
  }
  case 'reverse':if(n<2)fail('page_limit','Cần ít nhất hai trang để đảo thứ tự.');result=[copy('dao-thu-tu',[...pages].reverse())];break;
  case 'duplex':{
   const back=refs(infos[1].pages.length,1);
   if(back.length!==n&&back.length!==n-1)fail('page_limit','Số mặt sau phải bằng mặt trước hoặc ít hơn đúng một trang.');
   if(typeof opts.reverseBacks!=='boolean')fail('invalid_input','Chọn đúng chiều tập mặt sau.');
   if(opts.reverseBacks)back.reverse();
   result=[copy('scan-hai-mat',pages.flatMap((p,i)=>back[i]?[p,back[i]]:[p]))];break;
  }
  case 'insertBlank':{
   const interval=int(opts.interval,1,n,'Khoảng chèn');
   if(typeof opts.includeLast!=='boolean')fail('invalid_input','Chọn cách chèn ở cuối.');
   const withBlanks=pages.flatMap(p=>{
    const pos=p.page+1;if(pos%interval!==0||(pos===n&&!opts.includeLast))return [p];
    const {width,height}=infos[0].pages[p.page];return [p,{blank:{width,height}}];
   });
   if(withBlanks.length===n)fail('invalid_input','Không có vị trí chèn trang trắng. Hãy giảm khoảng chèn hoặc bật chèn cuối.');
   result=[copy('chen-trang-trang',withBlanks)];break;
  }
  case 'breakpoints':{
   const points=parseUtilitySelection(opts.breakpoints,n-1).map(x=>x+1).sort((a,b)=>a-b);
   if(points.length+1>PAGE_UTILITY_MAX_FILES)fail('file_limit','Tối đa 20 tệp kết quả mỗi lượt.');
   const ends=[...points,n];let start=0;
   result=ends.map(end=>{const from=start;start=end;return copy('trang-'+(from+1)+'-'+end,pages.slice(from,end))});break;
  }
  case 'oddEven':{
   if(n<2)fail('page_limit','Cần ít nhất hai trang.');
   result=[copy('trang-le',pages.filter(p=>p.page%2===0)),copy('trang-chan',pages.filter(p=>p.page%2===1))];break;
  }
  case 'normalize':{
   const inset=measurement(opts.insetMm,'Lề');
   result=[lay('dong-kho-giay',pages.map(ref=>{
    const p=infos[0].pages[ref.page],size=paperSize(opts.paper,p.width>p.height);
    return {size,placements:[fitted(ref,inset,inset,size.width-2*inset,size.height-2*inset)]};
   }))];break;
  }
  case 'margins':{
   const top=measurement(opts.topMm,'Lề trên',100),right=measurement(opts.rightMm,'Lề phải',100),bottom=measurement(opts.bottomMm,'Lề dưới',100),left=measurement(opts.leftMm,'Lề trái',100);
   if(top+right+bottom+left===0)fail('invalid_input','Nhập ít nhất một lề lớn hơn 0.');
   result=[lay('them-le',pages.map(ref=>{
    const p=infos[0].pages[ref.page],size=sizeValid(p.width+left+right,p.height+top+bottom);
    return {size,placements:[fitted(ref,left,bottom,p.width,p.height)]};
   }))];break;
  }
  case 'nup':{
   if(opts.nup!==2&&opts.nup!==4)fail('invalid_input','Chọn 2 hoặc 4 trang mỗi mặt.');
   result=[lay('in-'+opts.nup+'-trang',fitGrid(pages,opts.paper,opts.nup!,measurement(opts.insetMm,'Lề',25)))];break;
  }
  case 'booklet':result=[lay('sach-gap',booklet(pages,opts.paper,measurement(opts.insetMm,'Lề',25)))];break;
 }
 const all=result.reduce((s,p)=>s+p.pages.length,0);validatePdfBudget(0,all);
 if(result.some(p=>!p.pages.length)||result.length>PAGE_UTILITY_MAX_FILES)fail('page_limit','Kế hoạch kết quả không hợp lệ.');
 return result;
}
function suffixName(filename:string,suffix:string){
 const base=filename.replace(/\.pdf$/i,'').replace(/[\u0000-\u001f<>:"/\\|?*]/g,'_').slice(0,80).trim()||'hepi-pdf';return base+'-'+suffix+'.pdf';
}
async function outputCopy(docs:PDFDocument[],planned:CopyRef[]){
 const out=await PDFDocument.create({updateMetadata:false});
 const groups=new Map<number,{indices:number[];positions:number[]}>();
 planned.forEach((r,position)=>{if('blank' in r)return;const group=groups.get(r.source)??{indices:[],positions:[]};group.indices.push(r.page);group.positions.push(position);groups.set(r.source,group);});
 const copied=new Map<number,PDFPage>();
 for(const [source,g] of groups){const ps=await out.copyPages(docs[source],g.indices);ps.forEach((p,i)=>copied.set(g.positions[i],p));}
 for(const [i,r] of planned.entries())if('blank' in r)out.addPage([r.blank.width,r.blank.height]);else out.addPage(copied.get(i)!);
 return out;
}
async function outputLayout(docs:PDFDocument[],planned:LayoutPage[]){
 const out=await PDFDocument.create({updateMetadata:false});
 for(const p of planned){
  const dest=out.addPage([p.size.width,p.size.height]);
  for(const placement of p.placements){
   const page=docs[placement.ref.source].getPage(placement.ref.page),g=sourceGeometry(page);
   // A legally blank page has no /Contents. Preserve its blank placement.
   if(!present(page.node.get(name('Contents'))))continue;
   const embedded=await out.embedPage(page,{left:g.x,bottom:g.y,right:g.right,top:g.top});
   const scale=Math.min(placement.width/g.width,placement.height/g.height),w=g.rawWidth*g.unit*scale,h=g.rawHeight*g.unit*scale;
   const x=placement.x+(placement.width-g.width*scale)/2,y=placement.y+(placement.height-g.height*scale)/2;
   // The source's /Rotate is not part of the Form XObject. Apply the
   // viewer's clockwise quarter turn explicitly, preserving aspect ratio.
   const draw=g.rotation===90?{x,y:y+w,rotate:degrees(-90)}:g.rotation===180?{x:x+w,y:y+h,rotate:degrees(180)}:g.rotation===270?{x:x+h,y,rotate:degrees(90)}:{x,y,rotate:degrees(0)};
   dest.drawPage(embedded,{...draw,width:w,height:h});
  }
 }
 return out;
}
/** Create independent files, check saved page count and dimensions before
 * yielding any result. Worker cancellation discards the whole output. */
export async function runPageUtilities(inputs:readonly UtilityInput[],opts:PageUtilityOptions,onProgress?:(done:number,total:number)=>void):Promise<UtilityResult[]>{
 const layout=['normalize','margins','nup','booklet'].includes(opts.tool);
 const {docs,infos}=await readInputs(inputs,layout);
 const plans=planPageUtility(infos,opts),results:UtilityResult[]=[];let outputBytes=0;
 for(const [i,p] of plans.entries()){
  onProgress?.(i,plans.length);
  const output=p.kind==='copy'?await outputCopy(docs,p.pages):await outputLayout(docs,p.pages);
  const bytes=await output.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
  outputBytes+=bytes.byteLength;if(outputBytes>PAGE_UTILITY_OUTPUT_LIMIT)fail('file_limit','Kết quả vượt 100 MiB. Không tạo tệp; hãy chia nhỏ nguồn.');
  const verified=await loadPdfDocument(bytes);
  if(verified.getPageCount()!==p.pages.length)fail('invalid_output','Kết quả sai số trang.');
  verified.getPages().forEach((page,index)=>{
   const g=sourceGeometry(page),expected=p.kind==='layout'?p.pages[index].size:'blank' in p.pages[index]?(p.pages[index] as Blank).blank:infos[(p.pages[index] as Ref).source].pages[(p.pages[index] as Ref).page];
   if(Math.abs(g.width-expected.width)>.02||Math.abs(g.height-expected.height)>.02)fail('invalid_output','Kết quả sai kích thước trang.');
  });
  results.push({filename:suffixName(inputs[0].name,p.suffix),bytes,pageCount:p.pages.length});
 }
 onProgress?.(plans.length,plans.length);return results;
}
