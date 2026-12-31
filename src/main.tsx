import {selectionBox,selectedByBox,selectedByClick,type Point,type SelectionBox} from './pdf-page-selection';
import {recolorDetectedCovers} from './pdf-cover-color';
import React,{useState,useRef,useEffect,useMemo,useCallback,type PointerEvent as ReactPointerEvent,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import ResizableWorkspace from './ResizableWorkspace'
import {Icon,Brand} from './icons'
import {PreviewDraftCache,type PdfPreviewDraft,type PreviewKey} from './pdf-preview-cache'
import {workflowDefault,workflowPresets,workflowKey,readWorkflowRecipe,type WorkflowSettings} from './workflow-settings'
import type {Overlay,PageSource} from './pdf-engine'
import {SENSITIVE_FIELDS,parseSensitiveTerms,hasUncoveredSensitiveHits,type SensitiveField} from './pdf-sensitive-patterns'
import {stageRanges,chunkCurrent,packetSize,reviewedFinalCurrent,STAGE_MAX_BYTES,type StageRange,type ReviewedChunk,type ReviewedChunkRef} from './pdf-redact-stages'
import {localSecureStageSize,localSecureMergeBudget,localSecureStageBudget,secureOrderIdentity,securePlanIdentity,secureResumeAction} from './pdf-secure-job-identity'
import {preflightAutomaticSecure,runAutomaticSecure,sameReviewContext} from './pdf-secure-auto'
import {openSecureStageStore,type SecureManifest,type SecureStageStore} from './pdf-secure-job-store'
import {cropSignature,composeDraftCrop,rotateDraftCrop,uncroppedSize,croppedSize,type DraftCrop} from './pdf-workspace-math'
type DocumentHandle=Awaited<ReturnType<typeof import('./pdf-render').openPdf>>
const getEngine=()=>import('./pdf-engine')
const getRender=()=>import('./pdf-render')
import fontUrl from './assets/NotoSans-Regular.ttf?url'
import {CropPreview} from './CropPreview'
import {SecurePagePreview} from './SecurePagePreview'
import {HelpTip} from './HelpTip'
import {OCR_PAGE_LIMIT,localScanProfile} from './pdf-scan-batches'
import {rotateDraftPage,type PageTurn} from './pdf-overlay-rotate'
import {cropLimits,maxCropMargin,setCropMargin} from './pdf-crop-drag'
import {isWorkspaceOutputMode,workspaceExtraAction,isImageInput,workspaceEntryPlan,canAddWorkspacePages,canReuseRawDraftPages,withoutPendingCropError} from './pdf-workspace-tools'
import {searchNavigation,sameSearchCoverage} from './pdf-search-navigation'
import type {LargeDraftInput} from './LargePdfWorkflow'
import {localLargeDevice,workspaceLargePlanTag,type LargeKind} from './pdf-large-plan'
import {automaticStageKind,automaticSecureStage} from './pdf-auto-stage'
import {displayedSecurePages} from './pdf-export-progress'
import ExportProgress from './ExportProgress'
import './style.css'
const PageUtilities=React.lazy(()=>import("./PageUtilities"))
const DocumentUtilities=React.lazy(()=>import("./DocumentUtilities"))
const BatchWorkflow=React.lazy(()=>import('./BatchWorkflow'))
const LargePdfWorkflow=React.lazy(()=>import('./LargePdfWorkflow'))
const PdfExportPreview=React.lazy(()=>import('./PdfExportPreview').then(m=>({default:m.PdfExportPreview})))

type Source={id:string;bytes:Uint8Array;doc:DocumentHandle;name:string}
type Annotation=Overlay & {id:string}
type Page={id:string;source?:Source;index:number;rotation:number;width:number;height:number;overlays:Annotation[];crop?:DraftCrop}
type SecureChunk=ReviewedChunk<Page>|ReviewedChunkRef<Page>;
type SecureJob={ranges:StageRange[];pageIds:string[];chunks:SecureChunk[];persisted?:{store:SecureStageStore;manifest:SecureManifest;hashes:Map<Uint8Array,string>}};
type Tool='pointer'|'text'|'ink'|'highlight'|'rect'|'cover'|'signature'|'image'
type Snapshot={pages:Page[];selected:string}
type PhoneHit={id:string;pageId:string;rotationAtScan:number;cropAtScan:string;x:number;y:number;width:number;height:number;label:string;field:SensitiveField;source:'text'|'ocr'}
type Region=Extract<Annotation,{kind:'rect'|'highlight'|'cover'}>
function isRegion(a:Annotation|null|undefined):a is Region{return !!a&&['rect','highlight','cover'].includes(a.kind)}
function resizedRegion(a:Region,dx:number,dy:number):Region{return {...a,width:Math.max(.004,Math.min(1-a.x,a.width+dx)),height:Math.max(.004,Math.min(1-a.y,a.height+dy))}}

type SearchHit={id:string;pageId:string;sourcePage:Page;rotationAtScan:number;x:number;y:number;width:number;height:number;label:string}
type Scope='current'|'range'|'all'|'odd'|'even'
type Mode='edit'|'merge'|'organize'|'split'|'images'|'toimage'|'textout'|'compress'|'numbers'|'watermark'|'ocr'|'phone'|'crop'|'search'|'workflow'
type ToolInfo={id:Mode;icon:string;title:string;description:string}
const tools:ToolInfo[]=[
{id:'workflow',icon:'layers',title:'Quy trình nhanh',description:'Ghép các thao tác thường dùng trong một lượt xuất.'},
{id:'edit',icon:'edit',title:'Chỉnh sửa PDF',description:'Viết chữ, vẽ, tô sáng và ký tên.'},
{id:'merge',icon:'layers',title:'Gộp PDF',description:'Kết hợp nhiều tệp theo thứ tự bạn chọn.'},
{id:'organize',icon:'grid',title:'Sắp xếp trang',description:'Di chuyển, xoay, chèn hoặc xóa trang.'},
{id:'crop',icon:'square',title:'Cắt lề PDF',description:'Kéo khung hoặc nhập lề từng cạnh.'},
{id:'search',icon:'text',title:'Tìm trong PDF',description:'Tìm chữ, chuyển đến những vị trí khớp.'},
{id:'split',icon:'split',title:'Tách PDF',description:'Chọn các trang cần lưu riêng.'},
{id:'images',icon:'image',title:'Ảnh sang PDF',description:'Ghép ảnh JPG, PNG thành tài liệu.'},
{id:'toimage',icon:'image',title:'PDF sang ảnh',description:'Xuất từng trang dưới dạng PNG hoặc JPG.'},
{id:'textout',icon:'text',title:'Trích xuất văn bản',description:'Lấy chữ có sẵn trong tài liệu PDF.'},
{id:'phone',icon:'shield',title:'Che thông tin nhạy cảm',description:'Dò điện thoại, email, mã số thuế hoặc chữ; rà vùng che rồi xuất bản mới.'},
{id:'ocr',icon:'text',title:'Nhận dạng chữ (OCR)',description:'Chuyển bản scan tiếng Việt hoặc Anh thành TXT.'},
{id:'compress',icon:'compress',title:'Nén PDF',description:'Giữ chữ, giảm dung lượng hoặc làm rõ bản scan.'},
{id:'numbers',icon:'number',title:'Đánh số trang',description:'Thêm số trang vào tài liệu.'},
{id:'watermark',icon:'stamp',title:'Dấu chìm',description:'Đóng dấu chữ trên các trang.'}]
const toolGroups=[
 {id:'edit',name:'Chỉnh sửa',icon:'edit',items:['edit','crop','search']},
 {id:'pages',name:'Trang',icon:'grid',items:['merge','organize','split','numbers','watermark']},
 {id:'secure',name:'Bảo mật',icon:'shield',items:['phone']},
 {id:'convert',name:'Chuyển đổi',icon:'image',items:['images','toimage','textout','ocr','compress']},
 {id:'advanced',name:'Nâng cao',icon:'layers',items:['workflow']},
] as const satisfies readonly {id:string;name:string;icon:string;items:readonly Mode[]}[];
type ToolGroup=typeof toolGroups[number]['id'];
function groupForMode(mode:Mode):ToolGroup{return toolGroups.find(g=>(g.items as readonly Mode[]).includes(mode))?.id??'edit'}
const sensitiveCards:{id:SensitiveField;title:string;description:string}[]=[{id:'phone',title:'Che số điện thoại',description:'Dò số Việt Nam phổ biến.'},{id:'email',title:'Che email',description:'Tìm địa chỉ email trong tài liệu.'},{id:'tax',title:'Che mã số thuế',description:'Dò mã số thuế Việt Nam có nhãn.'},{id:'address',title:'Che địa chỉ',description:'Dò cùng dòng sau nhãn địa chỉ.'},{id:'custom',title:'Tùy chỉnh',description:'Nhập chính xác chữ hoặc cụm từ cần che.'}]
const uid=()=>crypto.randomUUID()
let fontPromise:Promise<Uint8Array>|undefined
function getFont(){return fontPromise??=fetch(fontUrl).then(async r=>{if(!r.ok)throw new Error('Không thể tải phông chữ.');return new Uint8Array(await r.arrayBuffer())}).catch(e=>{fontPromise=undefined;throw e})}
const errorText=(e:unknown)=>e instanceof Error?e.message:'Một thao tác không thành công.'
const fmt=(n:number)=>n<1024*1024?Math.round(n/1024)+' KB':(n/(1024*1024)).toFixed(1)+' MB'
function downloadFile(data:Blob|Uint8Array|string,name:string,mime='application/pdf'){const blob=data instanceof Blob?data:new Blob([typeof data==='string'?data:new Uint8Array(data)],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60_000)}
function Btn({icon,label,children,onClick,disabled,primary,active,kind='button'}:{icon?:string;label?:string;children?:ReactNode;onClick?:()=>void;disabled?:boolean;primary?:boolean;active?:boolean;kind?:'button'|'submit'}){return <button type={kind} title={label} aria-label={label} aria-pressed={active===undefined?undefined:active} disabled={disabled} onClick={onClick} className={'btn '+(primary?'primary ':'')+(active?'active ':'')+(!children?'icon-only':'')}>{icon&&<Icon name={icon}/>} {children}</button>}
function ToolTile({title,description,icon,onClick,disabled}:{title:string;description:string;icon:string;onClick:()=>void;disabled:boolean}){
 return <div className="tool-tile"><button className="tool-card" disabled={disabled} onClick={onClick}><span className="tool-icon"><Icon name={icon} size={23}/></span><span><strong>{title}</strong></span></button><HelpTip title={title}>{description}</HelpTip></div>
}
const PageCanvas=React.memo(function PageCanvas({page,thumb=false,quality=1}:{page:Page;thumb?:boolean;quality?:number}){
 const ref=useRef<HTMLCanvasElement>(null),[failed,setFailed]=useState(false)
 useEffect(()=>{
  const canvas=ref.current;if(!canvas||!page.source)return;let disposed=false,active:AbortController|null=null,observer:IntersectionObserver|undefined,finished=false;setFailed(false)
  const start=()=>{
   if(disposed||active)return;const abort=new AbortController();active=abort;finished=false;setFailed(false);
   const limits={rotation:page.rotation,maxWidth:thumb?160:Math.round(1500*quality),maxHeight:thumb?200:Math.round(2000*quality),maxPixels:thumb?32_000:5_000_000,signal:abort.signal};
   void getRender().then(async({renderPdfPage,renderPageCanvas})=>{
    if(abort.signal.aborted)return;
    if(!page.crop){await renderPdfPage(page.source!.doc,page.index,canvas,limits);return}
    const {canvas:full}=await renderPageCanvas(page.source!.doc,page.index,limits);
    try{
     if(abort.signal.aborted||disposed||active!==abort)return;
     const c=page.crop,sw=full.width*(1-c.left-c.right),sh=full.height*(1-c.top-c.bottom);
     canvas.width=Math.max(1,Math.round(sw));canvas.height=Math.max(1,Math.round(sh));
     const ctx=canvas.getContext('2d');if(!ctx)throw Error('Không thể hiển thị trang.');
     ctx.drawImage(full,full.width*c.left,full.height*c.top,sw,sh,0,0,canvas.width,canvas.height)
    }finally{full.width=full.height=1}
   }).catch(()=>{if(!abort.signal.aborted&&!disposed&&active===abort)setFailed(true)}).finally(()=>{if(active===abort)finished=true;else if(!active&&thumb&&!disposed)canvas.width=canvas.height=1})
  };
  const stop=()=>{const wasFinished=finished;active?.abort();active=null;if(thumb&&wasFinished){canvas.width=canvas.height=1}}
  if(thumb&&typeof IntersectionObserver!=='undefined'){
   observer=new IntersectionObserver(entries=>entries.some(e=>e.isIntersecting)?start():stop(),{rootMargin:'160px'});observer.observe(canvas)
  }else start();
  return()=>{disposed=true;active?.abort();observer?.disconnect()}
 },[page.source,page.index,page.rotation,page.crop,thumb,quality])
 return page.source?<><canvas ref={ref} width={1} height={1} className="page-canvas" aria-label={thumb?'':'Trang PDF'}/>{failed&&<span role="alert" className="canvas-error">Không thể hiển thị trang.</span>}</>:<div className="blank-page"/>
},(a,b)=>a.thumb===b.thumb&&a.quality===b.quality&&a.page.source===b.page.source&&a.page.index===b.page.index&&a.page.rotation===b.page.rotation&&a.page.crop===b.page.crop)
function OverlayView({a,page}:{a:Annotation;page:Page}){
 const color=a.color||'#262525',opacity=a.opacity??1
 if('points' in a)return <svg className="annotation-svg" viewBox={'0 0 '+page.width+' '+page.height} style={{opacity}}><polyline points={a.points.map(p=>p.x*page.width+','+p.y*page.height).join(' ')} fill="none" stroke={color} strokeWidth={a.width||2} strokeLinecap="round" strokeLinejoin="round"/></svg>
 if(a.kind==='text')return <div className="annotation-text" style={{left:a.x*100+'%',top:a.y*100+'%',fontSize:(a.size/page.width)*100+'cqw',color,opacity}}>{a.text}</div>
 const style:React.CSSProperties={left:a.x*100+'%',top:a.y*100+'%',width:a.width*100+'%',height:a.height*100+'%',opacity}
 if(a.kind==='image')return <ImageOverlay annotation={a} style={style}/>
 return <div className="annotation-box" style={{...style,background:a.kind==='rect'?'transparent':color,border:a.kind==='rect'?((a.strokeWidth||2)/page.width*100)+'cqw solid '+(a.strokeColor||color):undefined}}/>
}
function ImageOverlay({annotation,style}:{annotation:Extract<Annotation,{kind:'image'}>;style:React.CSSProperties}){const [url,setUrl]=useState('');useEffect(()=>{const u=URL.createObjectURL(new Blob([new Uint8Array(annotation.data)],{type:annotation.mime}));setUrl(u);return()=>URL.revokeObjectURL(u)},[annotation.data,annotation.mime]);return <img className="annotation-box" style={style} src={url} alt=""/>}
function annotationBounds(a:Annotation,page:Page){
 if('points'in a){let x=1,y=1,X=0,Y=0;for(const p of a.points){x=Math.min(x,p.x);y=Math.min(y,p.y);X=Math.max(X,p.x);Y=Math.max(Y,p.y)}const px=Math.max(.008,(a.width||2)/page.width),py=Math.max(.008,(a.width||2)/page.height);return {x:Math.max(0,x-px),y:Math.max(0,y-py),width:Math.min(1-x,X-x+2*px),height:Math.min(1-y,Y-y+2*py)}}
 if(a.kind==='text'){const lines=a.text.split('\n'),w=Math.max(...lines.map(t=>Array.from(t).length))*.62*a.size/page.width;return {x:a.x,y:a.y,width:Math.max(.025,Math.min(1-a.x,w+.015)),height:Math.max(.025,Math.min(1-a.y,lines.length*1.2*a.size/page.height+.012))}}
 return {x:a.x,y:a.y,width:a.width,height:a.height}
}
function shiftedAnnotation(a:Annotation,page:Page,dx:number,dy:number):Annotation{const b=annotationBounds(a,page);dx=Math.max(-b.x,Math.min(1-b.x-b.width,dx));dy=Math.max(-b.y,Math.min(1-b.y-b.height,dy));return 'points' in a?{...a,points:a.points.map(p=>({x:p.x+dx,y:p.y+dy}))}:{...a,x:a.x+dx,y:a.y+dy}}
function parsePages(value:string,count:number){const set=new Set<number>();for(const token of value.split(',')){const m=token.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);if(!m)throw new Error('Nhập số trang như 1, 3-5.');const a=Number(m[1]),b=Number(m[2]||m[1]);if(a<1||b<a||b>count)throw new Error('Số trang phải nằm trong tài liệu.');for(let i=a;i<=b;i++)set.add(i-1)}return [...set]}
const scopeOptions:{id:Scope;label:string}[]=[{id:'current',label:'Trang hiện tại'},{id:'all',label:'Tất cả trang'},{id:'odd',label:'Trang lẻ'},{id:'even',label:'Trang chẵn'},{id:'range',label:'Khoảng trang'}]
function scopeIndices(scope:Scope,range:string,count:number,current:number):number[]{return scope==='current'?[current]:scope==='all'?Array.from({length:count},(_,i)=>i):scope==='odd'||scope==='even'?Array.from({length:count},(_,i)=>i).filter(i=>i%2===(scope==='odd'?0:1)):parsePages(range,count)}
function OptionButtons<T extends string>({label,value,options,onChange,disabled}:{label:string;value:T;options:readonly {id:T;label:string;disabled?:boolean}[];onChange:(v:T)=>void;disabled?:boolean}){
 return <div className="mode-options"><span className="scope-label">{label}</span><div className="mode-buttons" role="group" aria-label={label}>{options.map(o=><Btn key={o.id} disabled={disabled||o.disabled} active={value===o.id} onClick={()=>onChange(o.id)}>{o.label}</Btn>)}</div></div>
}
function RangeShortcuts({label,value,onChange,count,current,allValue='',limit,disabled}:{label:string;value:string;onChange:(v:string)=>void;count:number;current:number;allValue?:string;limit?:number;disabled?:boolean}){
 const [choice,setChoice]=useState<Scope>(!value||value===allValue?'all':'range')
 function select(scope:Scope){setChoice(scope);if(scope==='range'){onChange(value||'0')}else if(scope==='all'){onChange(allValue)}else{onChange(scopeIndices(scope,'',count,current).map(i=>i+1).join(',')||'0')}}
 useEffect(()=>{if(choice==='current')onChange(String(current+1));else if(choice==='all')onChange(allValue);else if(choice==='odd'||choice==='even')onChange(scopeIndices(choice,'',count,current).map(i=>i+1).join(',')||'0')},[choice,count,current,allValue])
 let n=0;try{n=choice==='all'?count:value.trim()?parsePages(value,count).length:0}catch{}
 return <div className="range-shortcuts"><span className="scope-label">{label}</span><div role="group" aria-label={label} className="scope-buttons">{scopeOptions.map(o=><Btn key={o.id} active={choice===o.id} disabled={disabled||(o.id==='even'&&count<2)} onClick={()=>select(o.id)}>{o.id==='current'?'Hiện tại':o.id==='all'?'Tất cả':o.id==='odd'?'Lẻ':o.id==='even'?'Chẵn':'Khoảng'}</Btn>)}</div>{choice==='range'&&<label className="range-value"><span>Khoảng trang</span><input aria-label={label+' – khoảng trang'} value={value==='0'?'':value} onChange={e=>onChange(e.target.value||'0')} placeholder="1, 3-5" disabled={disabled}/></label>}<small className={limit&&n>limit?'range-over-limit':''}>{n? n+' trang đã chọn':'Chọn khoảng trang hợp lệ'}{limit?' · tối đa '+limit+' trang/lượt':''}</small></div>
}
type EditTab='text'|'mark'|'media';
type PrivacyTab='manual'|'detect'|'stage';
type OrganizeTab='rotate'|'blank';type WorkflowTab='setup'|'review';
function annotationTab(kind:string):EditTab{return kind==='text'?'text':kind==='image'||kind==='signature'?'media':'mark'}
function ContextTabs<T extends string>({id,label,tabs,value,onChange,disabled=false}:{id:string;label:string;tabs:readonly {id:T;name:string;badge?:number}[];value:T;onChange:(v:T)=>void;disabled?:boolean}){
 return <div className="context-tabs" role="tablist" aria-label={label}>{tabs.map((t,i)=><button key={t.id} id={id+'-tab-'+t.id} type="button" role="tab" aria-selected={value===t.id} aria-controls={id+'-panel'} tabIndex={value===t.id?0:-1} disabled={disabled} onClick={()=>onChange(t.id)} onKeyDown={e=>{const next=e.key==='ArrowRight'?(i+1)%tabs.length:e.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;if(next<0)return;e.preventDefault();onChange(tabs[next].id);document.getElementById(id+'-tab-'+tabs[next].id)?.focus()}}>{t.name}{typeof t.badge==='number'&&t.badge>0&&<span className="tab-badge" title={String(t.badge)}>{t.badge>99?'99+':t.badge}</span>}</button>)}</div>
}
function App(){
 const [directExportVisible,setDirectExportVisible]=useState(false);
 const [derivedDraft,setDerivedDraft]=useState(false),[utilitySource,setUtilitySource]=useState<File|null>(null);
 const [batchOpen,setBatchOpen]=useState(false),[largeEntry,setLargeEntry]=useState<{kind?:LargeKind;draft?:LargeDraftInput;returnToDraft?:boolean}|null>(null);
 const [homeGroup,setHomeGroup]=useState<ToolGroup>("edit"),[utility,setUtility]=useState<"pages"|"documents"|null>(null);
 const [preview,setPreview]=useState<PdfPreviewDraft|null>(null),previewCache=useRef(new PreviewDraftCache()),activePreviewKey=useRef<PreviewKey|null>(null),running=useRef(false)
 const secureRunning=useRef(false),secureReviewedPages=useRef<readonly unknown[]|null>(null);
 const [secureExportView,setSecureExportView]=useState(false),[secureReviewRequired,setSecureReviewRequired]=useState(false);
 const [secureRasterDone,setSecureRasterDone]=useState<number|null>(null),[secureJob,setSecureJob]=useState<SecureJob|null>(null),[stageFinal,setStageFinal]=useState<PdfPreviewDraft|null>(null),stageFinalPages=useRef<Page[]|null>(null),secureContinueIntent=useRef(false),streamedSecureDownloads=useRef<{pages:WeakRef<Page[]>;url:string;name:string;dispose:()=>Promise<void>}[]>([]);
 const toolSidebar=useRef<HTMLElement>(null),pendingEntry=useRef<ReturnType<typeof workspaceEntryPlan>|null>(null);
 const [workspaceMode,setWorkspaceMode]=useState(false);const [editTab,setEditTab]=useState<EditTab>('text'),[privacyTab,setPrivacyTab]=useState<PrivacyTab>('manual'),[organizeTab,setOrganizeTab]=useState<OrganizeTab>('rotate'),[workflowTab,setWorkflowTab]=useState<WorkflowTab>('setup');
 // Workspace is an explicit editing mode, not a viewport breakpoint.
 // Resizing/orientation must not silently exit it or change output semantics.
 const [mode,setMode]=useState<Mode>('edit'),[snap,setSnap]=useState<Snapshot>({pages:[],selected:''}),[undo,setUndo]=useState<Snapshot[]>([]),[redo,setRedo]=useState<Snapshot[]>([])
 useEffect(()=>{if(toolSidebar.current)toolSidebar.current.scrollTop=0},[mode,editTab,privacyTab,organizeTab,workflowTab]);


 const [selectedAnnotation,setSelectedAnnotation]=useState(''),[editAnnotationText,setEditAnnotationText]=useState('');
 const moving=useRef<{a:Annotation;start:{x:number;y:number};next:Annotation;pointer:number;moved:boolean;resize?:boolean}|null>(null);
 const draggedPage=useRef<string|null>(null),[dropTarget,setDropTarget]=useState('');
 const [name,setName]=useState('Tài liệu.pdf'),[tool,setTool]=useState<Tool>('pointer'),[busy,setBusy]=useState(''),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[drag,setDrag]=useState(false),[panel,setPanel]=useState<'tools'|'pages'|null>(null)
 // Keep each selected contextual control in view on opening/resizing its
 // drawer. Change only horizontal scroll, never the inspector position.
 useEffect(()=>{
  const strips=Array.from(toolSidebar.current?.querySelectorAll<HTMLElement>('.mobile-tool-switcher,.context-tabs')??[]);
  const reveal=(strip:HTMLElement)=>{const active=strip.querySelector<HTMLElement>('.btn[aria-pressed="true"],button[aria-selected="true"]');if(!active||strip.clientWidth<=0)return;
   const bounds=strip.getBoundingClientRect(),item=active.getBoundingClientRect();
   if(item.left<bounds.left+6)strip.scrollLeft+=item.left-bounds.left-6;
   else if(item.right>bounds.right-6)strip.scrollLeft+=item.right-bounds.right+6;
  };
  strips.forEach(reveal);const observer=new ResizeObserver(entries=>entries.forEach(entry=>reveal(entry.target as HTMLElement)));strips.forEach(strip=>observer.observe(strip));return()=>observer.disconnect()
 },[mode,panel,workspaceMode,privacyTab,editTab,organizeTab,workflowTab,!!snap.pages.length,!!largeEntry,!!utility]);

 const [selectMode,setSelectMode]=useState(false),[selectedIds,setSelectedIds]=useState<Set<string>>(new Set()),[bulkScope,setBulkScope]=useState<Scope>('range'),[bulkRange,setBulkRange]=useState(''),[blankRange,setBlankRange]=useState(''),[blankWarnings,setBlankWarnings]=useState<string[]>([])
 const [workflow,setWorkflow]=useState<WorkflowSettings>(workflowDefault),[workflowText,setWorkflowText]=useState('NỘI BỘ'),[workflowScope,setWorkflowScope]=useState<Scope>('all'),[workflowRange,setWorkflowRange]=useState(''),[savedRecipe,setSavedRecipe]=useState<WorkflowSettings|null>(()=>readWorkflowRecipe())
 const [cropScope,setCropScope]=useState<Scope>('current'),[cropRange,setCropRange]=useState(''),[cropMargins,setCropMargins]=useState({left:0,top:0,right:0,bottom:0})
 const hasPendingCropMargins=Object.values(cropMargins).some(Boolean);
 useEffect(()=>{if(!hasPendingCropMargins)setErr(withoutPendingCropError)},[hasPendingCropMargins]);
 const [rotateScope,setRotateScope]=useState<Scope>('current'),[rotateRange,setRotateRange]=useState('')
 const [searchScan,setSearchScan]=useState<{pages:Page[];query:string;accent:boolean}|null>(null);
 const [searchQuery,setSearchQuery]=useState(''),[searchRange,setSearchRange]=useState(''),[searchAccent,setSearchAccent]=useState(false),[searchHits,setSearchHits]=useState<SearchHit[]>([]),[searchSelected,setSearchSelected]=useState(''),[searchWarnings,setSearchWarnings]=useState<string[]>([]),[searchDone,setSearchDone]=useState(false),[searchLimit,setSearchLimit]=useState(50)
 const [textFormat,setTextFormat]=useState<'txt'|'docx'>('txt')
 const [phoneHits,setPhoneHits]=useState<PhoneHit[]>([]),[phoneWarnings,setPhoneWarnings]=useState<string[]>([]),[phoneScanned,setPhoneScanned]=useState(false),[phoneScannedPages,setPhoneScannedPages]=useState<Record<string,{rotation:number;crop:string;settings:string;otherLayers:Annotation[]}>>({}),[phoneLimit,setPhoneLimit]=useState(50),[coverColor,setCoverColor]=useState<'#000000'|'#ffffff'>('#000000');
 const [sensitiveFields,setSensitiveFields]=useState<SensitiveField[]>(['phone','email','tax']),[customSensitive,setCustomSensitive]=useState('')
 const scanSettings=JSON.stringify([sensitiveFields.slice().sort(),sensitiveFields.includes('custom')?customSensitive.trim():null,'auto-image-regions-v1'])
 const [color,setColor]=useState('#1976ed'),[size,setSize]=useState(16),[stroke,setStroke]=useState(2),[text,setText]=useState(''),[pendingImage,setPendingImage]=useState<{data:Uint8Array;mime:'image/png'|'image/jpeg'}|null>(null)
 const [splitMode,setSplitMode]=useState<'range'|'chunks'>('range'),[chunkSize,setChunkSize]=useState(50),[chunkIndex,setChunkIndex]=useState(0);
 const [scanFinish,setScanFinish]=useState<import('./pdf-scan-enhance').ScanEnhanceMode>('none');
 const [ocrEnhance,setOcrEnhance]=useState<import('./pdf-scan-enhance').ScanEnhanceMode>('none');
 const [ocrOutput,setOcrOutput]=useState<'txt'|'searchable'>('txt');
 const ocrTextCache=useRef<{pages:Page[];key:string;results:Map<string,string>}|null>(null),[ocrResume,setOcrResume]=useState<{done:number;total:number}|null>(null);
 const [ocrLanguage,setOcrLanguage]=useState<'eng'|'vie'|'eng+vie'>('eng+vie'),ocrAbort=useRef<AbortController|null>(null),[ocrRange,setOcrRange]=useState(''),[compression,setCompression]=useState('structure'),[numberStart,setNumberStart]=useState(1),[numberPosition,setNumberPosition]=useState<'bottom-center'|'bottom-right'|'bottom-left'|'top-center'>('bottom-center');
 const [range,setRange]=useState(''),[imageFormat,setImageFormat]=useState<'png'|'jpeg'>('png'),[imageRange,setImageRange]=useState(''),[stamp,setStamp]=useState('CONFIDENTIAL'),[zoom,setZoom]=useState(100),[dark,setDark]=useState(false),[docSize,setDocSize]=useState(0),[draft,setDraft]=useState<Annotation|null>(null)
 const pendingSensitiveField=useRef<SensitiveField|undefined>(undefined);
 const fileRef=useRef<HTMLInputElement>(null),appendRef=useRef<HTMLInputElement>(null),appendImageRef=useRef<HTMLInputElement>(null),imageRef=useRef<HTMLInputElement>(null),sources=useRef(new Set<Source>()),stage=useRef<HTMLDivElement>(null),surface=useRef<HTMLDivElement>(null),draw=useRef<{start:{x:number;y:number};current:Annotation;pointer:number}|null>(null),[stageWidth,setStageWidth]=useState(720),[stageHeight,setStageHeight]=useState(720),[fit,setFit]=useState<'page'|'width'|'manual'>('page')
 const [jump,setJump]=useState('');
 const pages=snap.pages,current=pages.find(p=>p.id===snap.selected)||pages[0],currentIndex=current?pages.indexOf(current):0,selectedLayer=current?.overlays.find(a=>a.id===selectedAnnotation);
 useEffect(()=>{ocrTextCache.current=null;setOcrResume(null)},[ocrRange,ocrLanguage,ocrEnhance,ocrOutput,pages])
 useEffect(()=>{setSelectedAnnotation(id=>current?.overlays.some(a=>a.id===id)?id:'');setDraft(null);moving.current=null},[current?.id])
 const splitDevice=localLargeDevice(),splitAutoAvailable=!!pages.length&&automaticStageKind({mode:'split',splitMode:'chunks',pages:pages.length,bytes:docSize,device:splitDevice})==='native-split';
 const chunkTotal=Math.max(1,Math.ceil(pages.length/chunkSize)),safeChunk=Math.min(chunkIndex,chunkTotal-1),chunkStart=safeChunk*chunkSize,chunkEnd=Math.min(chunkStart+chunkSize,pages.length);
 useEffect(()=>{if((!secureJob?.chunks.length||secureJob.persisted)&&!stageFinal)return;const prevent=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',prevent);return()=>window.removeEventListener('beforeunload',prevent)},[secureJob?.chunks.length,!!secureJob?.persisted,stageFinal])
 useEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light'},[dark])
 const directExportActive=!!busy&&/^(Đang xuất|Đang tạo PDF đã che|Đang tạo bản che|Đang thực hiện quy trình|Quy trình:|Đang chuẩn bị OCR|OCR PDF:|OCR TXT:|Nén ảnh:|Làm rõ scan:|Đang ghép)/.test(busy);
 useEffect(()=>{if(!directExportActive){setDirectExportVisible(false);return}const timer=setTimeout(()=>setDirectExportVisible(true),180);return()=>clearTimeout(timer)},[directExportActive]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),4500);return()=>clearTimeout(t)},[notice])
 useEffect(()=>{
  const element=stage.current;if(!element)return;
  // Large-document and utility routes unmount and recreate the stage without changing
  // the active draft page. Reobserve the new element, never a detached one.
  const o=new ResizeObserver(entries=>{const box=entries[0]?.contentRect;if(stage.current!==element||!box||box.width<=0||box.height<=0)return;setStageWidth(Math.max(200,box.width));setStageHeight(Math.max(160,box.height))});
  o.observe(element);return()=>o.disconnect()
 },[!!current,!!largeEntry,!!utility])
 useEffect(()=>()=>{for(const s of sources.current)void s.doc.destroy()},[])
 function commit(next:Snapshot){if(secureRunning.current)return;setUndo(x=>[...x.slice(-39),snap]);setRedo([]);setSnap(next)}
 const undoAction=()=>{if(!undo.length||busy)return;setRedo(x=>[snap,...x]);setSnap(undo[undo.length-1]);setUndo(x=>x.slice(0,-1))}
 const redoAction=()=>{if(!redo.length||busy)return;setUndo(x=>[...x,snap]);setSnap(redo[0]);setRedo(x=>x.slice(1))}
 useEffect(()=>{function key(e:KeyboardEvent){if(preview||largeEntry)return;if((e.target as HTMLElement).matches('input,textarea,select,[contenteditable]'))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redoAction():undoAction()}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&pages.length&&!busy){e.preventDefault();switchEditorTool('search')}if(e.key==='Escape'){setTool('pointer');setPanel(null)}}
 window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[undo,redo,snap,busy,preview,mode,cropMargins,workspaceMode,largeEntry])
 async function run(label:string,fn:()=>Promise<void>,key:PreviewKey|null=null){if(busy||running.current)return;running.current=true;activePreviewKey.current=key;setErr('');setBusy(label);try{await fn()}catch(e){if(e instanceof Error&&e.name==='AbortError')setNotice('Đã hủy thao tác.');else setErr(errorText(e))}finally{running.current=false;activePreviewKey.current=null;setBusy('');ocrAbort.current=null}}
 async function runSecure(label:string,fn:()=>Promise<void>){await run(label,async()=>{secureRunning.current=true;try{await fn()}finally{secureRunning.current=false}})}
 function save(data:Blob|Uint8Array|string,filename:string,mime='application/pdf',pageCount?:number){if(mime==='application/pdf'&&data instanceof Uint8Array){const fullDocument=pageCount===undefined;const result:PdfPreviewDraft={bytes:data,filename,pageCount:pageCount??pages.length,initialPage:fullDocument?currentIndex:0,fullDocument};if(activePreviewKey.current)previewCache.current.put(activePreviewKey.current,result);setPreview(result);return}downloadFile(data,filename,mime)}
 function downloadPreview(){if(!preview)return;if(preview===stageFinal&&!secureFinalCurrent){setPreview(null);setErr('Bản PDF đã che không còn khớp bản thảo. Hãy tạo lại.');return}if(preview===stageFinal&&!ensureCurrentSecureReview())return;downloadFile(preview.bytes,preview.filename);if(preview===stageFinal){if(!secureJob?.persisted)setSecureJob(null);setNotice(secureJob?.persisted?'Đã yêu cầu tải PDF ghép. Kiểm tra tệp tải xuống rồi dọn tiến trình đã lưu.':'Đã yêu cầu tải PDF ghép. Các đoạn tạm đã dọn; có thể tải lại bản ghép trong phiên.')}else setNotice('Đã yêu cầu tải PDF.');setPreview(null)}
 function clearStageFinal(){const old=stageFinal;stageFinalPages.current=null;setStageFinal(null);if(old)setPreview(value=>value===old?null:value)}
  function resetCommon(){ocrTextCache.current=null;setOcrResume(null);setSecureJob(null);setSecureReviewRequired(false);clearStageFinal();secureContinueIntent.current=false;secureReviewedPages.current=null;setSecureExportView(false);setText('');setPendingImage(null);setEditAnnotationText('');setSelectedAnnotation('');setDraft(null);draw.current=null;moving.current=null;draggedPage.current=null;setDropTarget('');setStamp('CONFIDENTIAL');setSecureRasterDone(null);previewCache.current.clear();setScanFinish('none');setOcrEnhance('none');setSelectMode(false);setSelectedIds(new Set());setBulkScope('range');setBulkRange('');setBlankRange('');setBlankWarnings([]);setWorkflow(workflowDefault);setWorkflowTab('setup');setOrganizeTab('rotate');setWorkflowText('NỘI BỘ');setWorkflowScope('all');setWorkflowRange('');setOcrOutput('txt');setCropScope('current');setCropRange('');setCropMargins({left:0,top:0,right:0,bottom:0});setRotateScope('current');setRotateRange('');setSearchQuery('');setSearchRange('');setSearchHits([]);setSearchSelected('');setSearchWarnings([]);setSearchDone(false);setSearchScan(null);setSensitiveFields(['phone','email','tax']);setCustomSensitive('');}
 function disposeDocument(){pendingEntry.current=null;setDerivedDraft(false);setUtilitySource(null);setWorkspaceMode(false);setPreview(null);resetCommon();for(const s of sources.current)void s.doc.destroy();sources.current.clear();setSnap({pages:[],selected:''});setUndo([]);setRedo([]);setDraft(null);setPanel(null);setTool('pointer');setRange('');setImageRange('');setPhoneHits([]);setPhoneWarnings([]);setPhoneScanned(false);setPhoneScannedPages({});setErr('')}
 function goHome(){if((mode==='crop'&&Object.values(cropMargins).some(Boolean)||derivedDraft||undo.length||pages.some(p=>p.overlays.length)||secureJob?.chunks.length||stageFinal)&&!window.confirm(secureJob?.persisted?'Đóng tài liệu? Chỉ các đoạn đã rà và lưu trên thiết bị được giữ. Bản thảo và vùng che sẽ mất; cần khôi phục đúng kế hoạch để tiếp tục.':'Đóng tài liệu? Các thay đổi chưa tải xuống sẽ không được lưu.'))return;disposeDocument()}
 async function loadBytes(bytes:Uint8Array,filename:string):Promise<Page[]>{const [{inspectPdf},{openPdf}]=await Promise.all([getEngine(),getRender()]);const infos=await inspectPdf(bytes);const doc=await openPdf(bytes);const source:Source={id:uid(),bytes,doc,name:filename};sources.current.add(source);return infos.map((p,i)=>({id:uid(),source,index:i,rotation:0,width:p.width,height:p.height,overlays:[]}))}
 async function loadFiles(files:File[],append=false,selectedMode=mode,appendImages=false,derived=false){if(!files.length||running.current)return false;const rejectLoad=(reason:string)=>{setErr(reason);if(derived)throw Error(reason);return false};const imageInput=isImageInput(selectedMode,append,appendImages);if(!imageInput&&files.some(f=>!(/\.pdf$/i.test(f.name)||f.type==='application/pdf'))){return rejectLoad('Chỉ chọn tệp PDF. Không tệp nào trong lượt này được thêm.')}if(append&&secureJob){setErr('Hãy hoàn tất hoặc dọn kế hoạch xuất theo đoạn trước khi thêm PDF. Bản thảo vẫn được giữ.');return}const inputBytes=files.reduce((n,f)=>n+f.size,0),retainedBytes=append?[...sources.current].reduce((n,s)=>n+s.bytes.byteLength,0):0,totalBytes=inputBytes+retainedBytes;
  if(totalBytes>500*1024*1024)return rejectLoad('Tổng tệp vượt 500 MB. Chia thành các lượt nhỏ, xuất từng phần rồi gộp PDF kết quả.');
  if(totalBytes>250*1024*1024&&!window.confirm('Tài liệu lớn hơn 250 MB có thể chạy chậm hoặc làm trình duyệt hết bộ nhớ, nhất là điện thoại. Bạn muốn tiếp tục?'))return
  let loaded=false,failure:unknown;
  await run('Đang mở tài liệu…',async()=>{
  const made:Page[]=[];let total=0;const previously=new Set(sources.current)
  try{if(imageInput){if(files.length+(append?pages.length:0)>1500)throw new Error('Tài liệu vượt quá 1.500 trang.');const {imageForPdf}=await import('./pdf-photo');const images:{bytes:Uint8Array;mime:'image/png'|'image/jpeg'}[]=[];let rotated=0;for(const file of files){if(file.size>32*1024*1024)throw new Error('Mỗi ảnh tối đa 32 MB. Hãy giảm dung lượng ảnh.');if(file.type!=='image/png'&&file.type!=='image/jpeg')throw new Error('Chỉ hỗ trợ ảnh PNG/JPG.');const prepared=await imageForPdf(new Uint8Array(await file.arrayBuffer()),file.type);images.push(prepared);if(prepared.reencoded)rotated++}if(rotated)setNotice('Đã chỉnh hướng '+rotated+' ảnh theo dữ liệu hướng của ảnh chụp.');const {imageToPdf}=await getEngine();const bytes=await imageToPdf(images);if(append&&retainedBytes+bytes.byteLength>500*1024*1024)throw new Error('Tổng PDF vượt 500 MB sau khi chuyển ảnh. Không trang nào được thêm.');made.push(...await loadBytes(bytes,'anh.pdf'));total=bytes.byteLength}
   else for(const [i,file] of files.entries()){setBusy('Đang mở PDF '+(i+1)+'/'+files.length+'…');const bytes=new Uint8Array(await file.arrayBuffer());made.push(...await loadBytes(bytes,file.name));total+=file.size;if(made.length+(append?pages.length:0)>1500)throw new Error('Vượt 1.500 trang. Chia tài liệu thành các lượt và gộp bản đã xử lý. Không tệp nào trong lượt này được thêm.')}
   if(!made.length)throw new Error('Tài liệu không có trang.');if(made.length+(append?pages.length:0)>1500)throw new Error('Tài liệu vượt quá 1.500 trang.')
   if(append){const keepPage=appendImages||selectMode||mode==='crop'&&Object.values(cropMargins).some(Boolean);commit({pages:[...pages,...made],selected:keepPage?current.id:made[0].id});setDocSize(n=>n+total);setNotice('Đã thêm '+files.length+(appendImages?' ảnh thành PDF':' PDF')+' · '+made.length+' trang.'+(keepPage?' Giữ trang đang làm.':'')+(pages.length+made.length>250?' Tài liệu dài: cân nhắc xuất theo đoạn khi che.':''))}
   else{const entry=derived?null:pendingEntry.current;pendingEntry.current=null;resetCommon();setWorkspaceMode(true);setPanel(entry?.openTools?'tools':null);setDerivedDraft(derived);setEditTab('text');setPrivacyTab(selectedMode==='phone'&&pendingSensitiveField.current?'detect':'manual');if(selectedMode==='phone'&&pendingSensitiveField.current)setSensitiveFields([pendingSensitiveField.current]);pendingSensitiveField.current=undefined;for(const s of previously){void s.doc.destroy();sources.current.delete(s)}setUndo([]);setRedo([]);setSnap({pages:made,selected:made[0].id});setName(files.length===1&&selectedMode!=='images'?files[0].name:selectedMode==='images'?'Anh.pdf':'Tai-lieu-gop.pdf');setDocSize(total);setRange('1-'+made.length);setImageRange('');setOcrRange('');setPhoneHits([]);setPhoneWarnings([]);setPhoneScanned(false);setPhoneScannedPages({});setChunkIndex(0);setTool('pointer');setZoom(100);setFit('page');if(entry?.utility){const cap=(entry.utility==='pages'?120:60)*1024*1024;if(files.length===1&&total<=cap&&made.length<=500){setUtilitySource(files[0]);setUtility(entry.utility)}else setNotice('Đã mở bản thảo. Công cụ nâng cao cần PDF trong giới hạn dung lượng; chọn từ thanh công cụ khi phù hợp.')}}loaded=true;
  }catch(e){for(const s of sources.current)if(!previously.has(s)){void s.doc.destroy();sources.current.delete(s)}failure=e;throw e}
 });if(derived&&failure)throw Error(errorText(failure));return loaded}
 function openWorkspace(){if(busy||running.current)return;if(!pages.length){pendingEntry.current=null;pendingSensitiveField.current=undefined;}if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Lề đang xem trước chưa được áp dụng. Áp dụng hoặc đặt lại lề trước khi đổi không gian.');return}setWorkspaceMode(true);setMode('edit');setTool('pointer');setPanel(null);setFit('page');setEditTab('text');setPrivacyTab('manual');setErr('')}
 function openWorkspaceExtra(next:Mode){
  const action=workspaceExtraAction(next,{busy:!!busy||running.current,cropPending:mode==='crop'&&Object.values(cropMargins).some(Boolean),secureJob:!!secureJob});
  if(action.kind==='none')return;
  if(action.kind==='error'){setErr(action.message);return}
  setErr('');
  if(action.kind==='appendPdf'){addPdf();return}
  if(action.kind==='appendImages'){appendImageRef.current?.click();return}
  setMode(action.mode);setTool('pointer');setPanel('tools');setSelectedAnnotation('');
 }
 function switchEditorTool(next:Mode){
  if(busy||running.current)return;
  if(next===mode&&next!=='merge'&&next!=='images'){setPanel('tools');return}
  if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Lề đang xem trước chưa được áp dụng. Áp dụng hoặc đặt lại lề trước khi đổi công cụ.');return}
  if(next==='merge'||next==='images'){openWorkspaceExtra(next);return}
  if(workspaceMode&&isWorkspaceOutputMode(next)){openWorkspaceExtra(next);return}
  setErr('');setMode(next);setTool('pointer');setSelectedAnnotation('');
  setPanel('tools');
  if(next==='crop'){setFit('page');setCropScope('current');setCropMargins({left:0,top:0,right:0,bottom:0})}
 }
 function addPdf(){if(busy||running.current)return;if(secureJob){setErr('Hoàn tất hoặc dọn kế hoạch xuất theo đoạn trước khi thêm PDF.');return}appendRef.current?.click()}
 function pick(m:Mode,field?:SensitiveField,mainImport=false,utility?:'pages'|'documents'){const entry=workspaceEntryPlan(m,mainImport,utility);pendingEntry.current=entry;pendingSensitiveField.current=field;setMode(entry.mode);setPanel(null);setErr('');if(fileRef.current){fileRef.current.accept=entry.accept;fileRef.current.multiple=entry.multiple;fileRef.current.click()}}
 async function sample(){pendingEntry.current=null;pendingSensitiveField.current=undefined;setWorkspaceMode(true);setPanel(null);setFit('page');setMode('edit');setEditTab('text');setPrivacyTab('manual');await run('Đang tạo tài liệu mẫu…',async()=>{const {PDFDocument,StandardFonts,rgb}=await import('pdf-lib');const pdf=await PDFDocument.create(),bold=await pdf.embedFont(StandardFonts.HelveticaBold),regular=await pdf.embedFont(StandardFonts.Helvetica);for(let i=0;i<3;i++){const p=pdf.addPage([595,842]);p.drawRectangle({x:40,y:760,width:515,height:42,color:rgb(.96,.94,.92)});p.drawText('HEPI PDF  /  WORKSPACE NOTES',{x:55,y:776,size:12,font:bold,color:rgb(.1,.36,.72)});p.drawText(['A fresh document','A small project plan','Ideas worth keeping'][i],{x:50,y:695,size:29,font:bold,color:rgb(.15,.16,.17)});p.drawText('A sample document for trying the editor.',{x:50,y:660,size:13,font:regular});for(let j=0;j<4;j++){const y=590-j*85;p.drawText(['Start with a clear goal','Make room for the details','Review and annotate','Save a copy when finished'][j],{x:50,y,size:15,font:bold});p.drawText('Add your own note, highlight or signature here.',{x:50,y:y-25,size:12,font:regular});p.drawLine({start:{x:50,y:y-42},end:{x:545,y:y-42},thickness:.6,color:rgb(.8,.8,.8)})}p.drawText('Hepi PDF   |   Sample document   |   '+(i+1),{x:50,y:50,size:10,font:regular})}const bytes=await pdf.save();const p=await loadBytes(bytes,'Hepi-demo.pdf');setSnap({pages:p,selected:p[0].id});setName('Hepi-demo.pdf');setDocSize(bytes.byteLength);setRange('1-3')})}
 const patchPage=(fn:(p:Page)=>Page)=>{if(current)commit({pages:pages.map(p=>p.id===current.id?fn(p):p),selected:current.id})}
 function addAnnotation(a:Annotation){patchPage(p=>({...p,overlays:[...p.overlays,a]}));if(isRegion(a)){setTool('pointer');setSelectedAnnotation(a.id)}else setSelectedAnnotation('');setDraft(null)}
 function selectLayer(a:Annotation){setSelectedAnnotation(a.id);if(a.kind==='text')setEditAnnotationText(a.text);if(mode==='edit'||mode==='phone'){if(a.kind==='cover'){setMode('phone');setPrivacyTab('manual')}else{setMode('edit');setEditTab(annotationTab(a.kind))}}}
 function beginLayerMove(e:ReactPointerEvent<HTMLDivElement>,a:Annotation){if(tool!=='pointer'||busy||e.button!==0)return;e.stopPropagation();e.preventDefault();selectLayer(a);moving.current={a,start:coord(e),next:a,pointer:e.pointerId,moved:false};e.currentTarget.setPointerCapture(e.pointerId)}
 function beginLayerResize(e:ReactPointerEvent<HTMLButtonElement>,a:Region){if(tool!=='pointer'||busy||e.button!==0)return;e.stopPropagation();e.preventDefault();moving.current={a,start:coord(e),next:a,pointer:e.pointerId,moved:false,resize:true};e.currentTarget.setPointerCapture(e.pointerId)}
 function moveLayer(e:ReactPointerEvent<HTMLElement>){const d=moving.current;if(!d||d.pointer!==e.pointerId)return;const at=coord(e),dx=at.x-d.start.x,dy=at.y-d.start.y;if(Math.abs(dx)+Math.abs(dy)<.003&&!d.moved)return;d.moved=true;d.next=d.resize&&isRegion(d.a)?resizedRegion(d.a,dx,dy):shiftedAnnotation(d.a,current,dx,dy);setDraft(d.next)}
 function endLayerMove(e:ReactPointerEvent<HTMLElement>){const d=moving.current;if(!d||d.pointer!==e.pointerId)return;moving.current=null;if(d.moved)patchPage(p=>({...p,overlays:p.overlays.map(a=>a.id===d.a.id?d.next:a)}));setDraft(null)}
 function resizeByKeyboard(e:React.KeyboardEvent<HTMLButtonElement>,a:Region){const amount=e.shiftKey?.04:.01;const dx=e.key==='ArrowRight'?amount:e.key==='ArrowLeft'?-amount:0,dy=e.key==='ArrowDown'?amount:e.key==='ArrowUp'?-amount:0;if(!dx&&!dy)return;e.preventDefault();patchPage(p=>({...p,overlays:p.overlays.map(o=>o.id===a.id?resizedRegion(a,dx,dy):o)}))}
 function changeCoverColor(c:'#000000'|'#ffffff'){setCoverColor(c);if(selectedLayer?.kind==='cover')patchPage(p=>({...p,overlays:p.overlays.map(o=>o.id===selectedLayer.id?{...o,color:c,opacity:1}:o)}))}
 function deleteSelected(){if(!selectedLayer)return;patchPage(p=>({...p,overlays:p.overlays.filter(a=>a.id!==selectedLayer.id)}));setSelectedAnnotation('')}
 function updateSelectedText(){if(selectedLayer?.kind!=='text'||!editAnnotationText.trim())return;patchPage(p=>({...p,overlays:p.overlays.map(a=>a.id===selectedLayer.id?{...a,text:editAnnotationText}:a)}))}
 
 function movePage(n:number){const next=[...pages],to=currentIndex+n;if(to<0||to>=pages.length)return;[next[currentIndex],next[to]]=[next[to],next[currentIndex]];commit({pages:next,selected:current.id})}
 function reorderPage(from:string,to:string){const a=pages.findIndex(p=>p.id===from),b=pages.findIndex(p=>p.id===to);if(a<0||b<0||a===b)return;const next=[...pages];const [p]=next.splice(a,1);next.splice(b,0,p);commit({pages:next,selected:p.id})}
 function duplicatePage(){if(busy||!current)return;if(!canAddWorkspacePages(pages.length)){setErr('Tài liệu tối đa 1.500 trang.');return}const p={...current,id:uid(),overlays:current.overlays.map(a=>({...a,id:uid()}))};commit({pages:[...pages.slice(0,currentIndex+1),p,...pages.slice(currentIndex+1)],selected:p.id})}
 function scopedIndices(scope:Scope,range:string){const ids=scopeIndices(scope,range,pages.length,currentIndex);if(!ids.length)throw new Error('Chưa chọn trang nào.');return ids}
 const pageSelectionAnchor=useRef<string|undefined>(undefined),pageMarquee=useRef<{id:number;start:Point;end:Point;add:boolean}|null>(null),[pageMarqueeBox,setPageMarqueeBox]=useState<SelectionBox|null>(null);
 const bulkPages=pages.filter(p=>selectedIds.has(p.id)),bulkCount=bulkPages.length
 function toggleSelectMode(){if(busy)return;pageSelectionAnchor.current=undefined;setSelectMode(s=>!s);setSelectedIds(new Set());setBlankWarnings([])}
 function selectThumbnail(id:string,event:React.MouseEvent<HTMLButtonElement>){
  if(busy)return;
  const toggle=event.ctrlKey||event.metaKey,range=event.shiftKey;
  if(toggle||range||selectMode){
   const next=selectedByClick(pages.map(p=>p.id),selectedIds,current.id,pageSelectionAnchor.current,id,{toggle,range},selectMode);
   setSelectMode(true);setSelectedIds(next);setBlankWarnings([]);
   if(!range)pageSelectionAnchor.current=id;
  }else{pageSelectionAnchor.current=id;setPanel(null)}
  setSnap(s=>({...s,selected:id}));
 }
 function startPageMarquee(e:React.PointerEvent<HTMLDivElement>){
  if(busy||e.pointerType!=='mouse'||e.button!==0||e.target!==e.currentTarget)return;
  e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
  pageMarquee.current={id:e.pointerId,start:{x:e.clientX,y:e.clientY},end:{x:e.clientX,y:e.clientY},add:e.ctrlKey||e.metaKey};
 }
 function movePageMarquee(e:React.PointerEvent<HTMLDivElement>){
  const drag=pageMarquee.current;if(!drag||drag.id!==e.pointerId)return;
  drag.end={x:e.clientX,y:e.clientY};if(Math.abs(drag.end.x-drag.start.x)+Math.abs(drag.end.y-drag.start.y)<5)return;
  setPageMarqueeBox(selectionBox(drag.start,drag.end));
 }
 function finishPageMarquee(e:React.PointerEvent<HTMLDivElement>,cancel=false){
  const drag=pageMarquee.current;if(!drag||drag.id!==e.pointerId)return;
  pageMarquee.current=null;setPageMarqueeBox(null);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  if(cancel||busy||Math.abs(e.clientX-drag.start.x)+Math.abs(e.clientY-drag.start.y)<5)return;
  const rect=selectionBox(drag.start,{x:e.clientX,y:e.clientY}),bounds=e.currentTarget.getBoundingClientRect();
  const selected=selectedByBox({left:Math.max(rect.left,bounds.left),top:Math.max(rect.top,bounds.top),right:Math.min(rect.right,bounds.right),bottom:Math.min(rect.bottom,bounds.bottom)},Array.from(e.currentTarget.querySelectorAll<HTMLElement>('.thumb[data-page-id]')).map(el=>({id:el.dataset.pageId!,rect:el.getBoundingClientRect()})));
  if(!selected.size)return;
  setSelectMode(true);setSelectedIds(old=>new Set([...(drag.add?old:[]),...selected]));setBlankWarnings([]);pageSelectionAnchor.current=[...selected][0];
 }
 function selectBulk(scope:Scope){try{const ids=scopedIndices(scope,bulkRange);setSelectedIds(new Set(ids.map(i=>pages[i].id)));setNotice('Đã chọn '+ids.length+' trang.')}catch(e){setErr(errorText(e))}}
 const orderIds=selectMode?selectedIds:new Set([current?.id]),orderCount=selectMode?bulkCount:pages.length
 function canMoveSelected(dir:-1|1){return pages.some((p,i)=>orderIds.has(p.id)&&pages[i+dir]&&!orderIds.has(pages[i+dir].id))}
 function moveSelected(dir:-1|1){if(busy||!canMoveSelected(dir))return;const next=[...pages];if(dir<0){for(let i=1;i<next.length;i++)if(orderIds.has(next[i].id)&&!orderIds.has(next[i-1].id))[next[i],next[i-1]]=[next[i-1],next[i]]}else{for(let i=next.length-2;i>=0;i--)if(orderIds.has(next[i].id)&&!orderIds.has(next[i+1].id))[next[i],next[i+1]]=[next[i+1],next[i]]}commit({pages:next,selected:current.id})}
 function reverseOrder(){if(busy||orderCount<2)return;const ids=selectMode?selectedIds:new Set(pages.map(p=>p.id)),reversed=pages.filter(p=>ids.has(p.id)).reverse();let i=0;commit({pages:pages.map(p=>ids.has(p.id)?reversed[i++]:p),selected:current.id});setNotice('Đã đảo thứ tự '+orderCount+' trang.')}
 function commitRotate(ids:Set<string>,turn:PageTurn=90){
  if(!ids.size||busy)return;
  if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Áp dụng hoặc đặt lại khung cắt đang xem trước khi xoay.');return}
  try{const next=pages.map(p=>ids.has(p.id)?rotateDraftPage(p,turn):p);
   commit({pages:next,selected:current.id});setSelectedAnnotation('');setDraft(null);moving.current=null;setTool('pointer');
   setNotice('Đã xoay '+ids.size+' trang. Vùng che/nét vẽ xoay cùng trang; nếu đã dò thông tin, hãy dò lại để cập nhật kết quả.')
  }catch(e){setErr(errorText(e))}
 }
 function batchRotate(turn:PageTurn=90){commitRotate(selectedIds,turn)}
 function batchDelete(){if(!bulkCount||busy)return;if(bulkCount===pages.length){setErr('Tài liệu cần ít nhất một trang.');return}if(blankWarnings.length&&!window.confirm('Bạn đã xem lại các trang được gợi ý là trống? Xóa '+bulkCount+' trang đã chọn (có thể hoàn tác)?'))return;const next=pages.filter(p=>!selectedIds.has(p.id));commit({pages:next,selected:next.some(p=>p.id===current.id)?current.id:next[Math.min(currentIndex,next.length-1)].id});setSelectedIds(new Set());setBlankWarnings([]);setNotice('Đã xóa '+bulkCount+' trang. Có thể hoàn tác.')}
 function batchDuplicate(){if(!bulkCount||busy)return;if(!canAddWorkspacePages(pages.length,bulkCount)){setErr('Tài liệu tối đa 1.500 trang.');return}const ids=new Set<string>(),next=pages.flatMap(p=>{if(!selectedIds.has(p.id))return [p];const copy={...p,id:uid(),overlays:p.overlays.map(a=>({...a,id:uid()}))};ids.add(copy.id);return [p,copy]});commit({pages:next,selected:[...ids][0]});setSelectedIds(ids);setBlankWarnings([]);setNotice('Đã nhân đôi '+bulkCount+' trang.')}
 async function batchExtract(){if(!bulkCount||busy)return;if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Lề đang xem trước chưa được áp dụng. Áp dụng hoặc đặt lại lề trước khi tách trang.');return}if(coverCount||secureJob||secureReviewRequired){await exportSecure('Có vùng che nên xuất PDF an toàn toàn bộ tài liệu trước, không tách bản chưa che. ');return}if(hasUncoveredSensitiveHits(activePhoneHits,isApplied,selectedIds)&&!window.confirm('Các trang được chọn còn thông tin nghi nhạy cảm chưa che. Vẫn muốn xuất?'))return;await run('Đang xuất các trang đã chọn…',async()=>{save(await output(bulkPages),resultName('-trang-da-chon'),'application/pdf',bulkCount);setNotice('Đã xuất '+bulkCount+' trang đã chọn.')})}
 async function detectBlank(){await run('Đang kiểm tra trang trống…',async()=>{const indices=blankRange.trim()?parsePages(blankRange,pages.length):pages.map((_,i)=>i);if(indices.length>500)throw new Error('Mỗi lượt dò tối đa 500 trang. Chọn khoảng trang nhỏ hơn.');const chosen=indices.map(i=>pages[i]),controller=new AbortController();ocrAbort.current=controller;const [{detectBlankPages},{openPdf}]=await Promise.all([import('./pdf-blank-pages'),getRender()]);const bytes=await output(chosen);if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');const doc=await openPdf(bytes,{signal:controller.signal});try{const r=await detectBlankPages(doc,{signal:controller.signal,onProgress:(done,total)=>setBusy('Dò trang trống: '+done+'/'+total+' trang…')});if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');const hits=r.candidates.map(h=>chosen[h.pageIndex]).filter(Boolean);setSelectedIds(new Set(hits.map(p=>p.id)));setSelectMode(true);setPanel('pages');setBlankWarnings([hits.length+' trang có vẻ trống. Rà trước khi xóa.',...r.warnings]);if(hits.length)setSnap(s=>({...s,selected:hits[0].id}));setNotice(hits.length?'Đã chọn '+hits.length+' trang có vẻ trống.':'Không tìm thấy trang gần trống.')}finally{await doc.destroy()}})}
 function rotateSelectedPages(turn:PageTurn=90){try{commitRotate(new Set(scopedIndices(rotateScope,rotateRange).map(i=>pages[i].id)),turn)}catch(e){setErr(errorText(e))}}
 function rotatePage(turn:PageTurn=90){if(current)commitRotate(new Set([current.id]),turn)}
 function deletePage(){if(pages.length===1){setErr('Tài liệu phải có ít nhất một trang.');return}const p=pages.filter(p=>p!==current);commit({pages:p,selected:p[Math.min(currentIndex,p.length-1)].id})}
 function blankPage(){if(busy||!current)return;if(!canAddWorkspacePages(pages.length)){setErr('Tài liệu tối đa 1.500 trang.');return}const p:Page={id:uid(),index:0,width:595,height:842,rotation:0,overlays:[]};commit({pages:[...pages.slice(0,currentIndex+1),p,...pages.slice(currentIndex+1)],selected:p.id})}
 function coord(e:ReactPointerEvent){const box=surface.current!.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(e.clientX-box.left)/box.width)),y:Math.max(0,Math.min(1,(e.clientY-box.top)/box.height))}}
 function down(e:ReactPointerEvent<HTMLDivElement>){if(tool==='pointer'){setSelectedAnnotation('');return}if(busy||!current||e.button!==0)return;const at=coord(e);e.preventDefault()
  if(tool==='text'){if(!text.trim()){setErr('Nhập nội dung chữ trong thanh công cụ trước.');return}addAnnotation({id:uid(),kind:'text',page:0,...at,text,size,color});return}
  if(tool==='image'){if(!pendingImage){imageRef.current?.click();return}addAnnotation({id:uid(),kind:'image',page:0,...at,width:Math.min(.3,1-at.x),height:Math.min(.24,1-at.y),...pendingImage});return}
  const a:Annotation=tool==='ink'||tool==='signature'?{id:uid(),kind:tool,page:0,points:[at],width:stroke,color}: {id:uid(),kind:tool,page:0,...at,width:.001,height:.001,color:tool==='highlight'?'#ffe34c':tool==='cover'?coverColor:color,opacity:tool==='highlight'?.42:1}
  e.currentTarget.setPointerCapture(e.pointerId);draw.current={start:at,current:a,pointer:e.pointerId};setDraft(a)
 }
 function move(e:ReactPointerEvent<HTMLDivElement>){const d=draw.current;if(!d||e.pointerId!==d.pointer)return;const at=coord(e),a=d.current;if(a.kind==='ink'||a.kind==='signature')d.current={...a,points:[...a.points,at]};else if(a.kind==='highlight'||a.kind==='rect'||a.kind==='cover')d.current={...a,x:Math.min(at.x,d.start.x),y:Math.min(at.y,d.start.y),width:Math.abs(at.x-d.start.x),height:Math.abs(at.y-d.start.y)};setDraft(d.current)}
 function up(e:ReactPointerEvent<HTMLDivElement>){const d=draw.current;if(!d||e.pointerId!==d.pointer)return;draw.current=null;const a=d.current;if((a.kind==='ink'||a.kind==='signature')?a.points.length>1:('width'in a&&(a.width??0)>.003&&'height'in a&&a.height>.003))addAnnotation(a);else setDraft(null)}
 async function output(selected=pages){
  const {assemblePdf,applyOverlays}=await getEngine();
  const src:PageSource[]=selected.map(p=>{if(p.source)return {bytes:p.source.bytes,pageIndex:p.index,rotation:p.rotation};const full=uncroppedSize(p.width,p.height,p.crop);return {blank:{width:p.rotation%180?full.height:full.width,height:p.rotation%180?full.width:full.height},rotation:p.rotation}});
  const first=selected[0]?.source,unchanged=first&&selected.length===first.doc.numPages&&selected.every((p,i)=>p.source===first&&p.index===i&&p.rotation===0);
  let base=unchanged?first.bytes:await assemblePdf(src);
  const crops=selected.flatMap((p,i)=>p.crop?[{page:i,...p.crop}]:[]);
  if(crops.length){const {cropPdfPages}=await import('./pdf-common');base=await cropPdfPages(base,crops)}
  const overlays=selected.flatMap((p,i)=>p.overlays.map(({id,...a})=>({...a,page:i})));
  return overlays.length?applyOverlays(base,overlays,overlays.some(a=>a.kind==='text')?{fontBytes:await getFont()}:{}):base
 }
 function resultName(suffix=''){return name.replace(/\.pdf$/i,'')+suffix+'.pdf'}
 const pageById=new Map(pages.map(p=>[p.id,p])),activePhoneHits=phoneHits.filter(h=>pageById.get(h.pageId)?.rotation===h.rotationAtScan&&cropSignature(pageById.get(h.pageId)?.crop)===h.cropAtScan),scannedPageCount=pages.filter(p=>scannedForCurrent(p)).length,coverCount=pages.reduce((n,p)=>n+p.overlays.filter(a=>a.kind==='cover').length,0),hasPrivacyMasks=coverCount>0||secureReviewRequired||activePhoneHits.length>0
 useEffect(()=>{if(hasPrivacyMasks&&ocrOutput==='searchable')setOcrOutput('txt')},[hasPrivacyMasks,ocrOutput])
 // Cache only exact, non-privacy previews. UI-only navigation does not
 // invalidate a full document; current-page scope does.
 const previewSettings=hasPrivacyMasks||['phone','textout','toimage'].includes(mode)||mode==='ocr'&&ocrOutput!=='searchable'?null:JSON.stringify([mode,name,
  mode==='workflow'?[workflow,workflowText,workflowScope,workflowRange,workflowScope==='current'?currentIndex:null]:null,
  mode==='crop'?[cropScope,cropRange,cropMargins,cropScope==='current'?currentIndex:null]:null,
  mode==='split'?[splitMode,range,chunkSize,safeChunk]:null,
  mode==='ocr'?[ocrOutput,ocrRange,ocrLanguage,ocrEnhance]:null,
  mode==='compress'?[compression,scanFinish]:null,mode==='images'?scanFinish:null,
  mode==='numbers'?[numberStart,numberPosition]:null,mode==='watermark'?stamp:null]);
 const previewKey=useMemo<PreviewKey|null>(()=>previewSettings===null?null:{pages,settings:previewSettings},[pages,previewSettings]);
 useEffect(()=>{previewCache.current.invalidate(previewKey)},[previewKey]);
 function reopenDraft(){if(busy||running.current)return true;const saved=previewCache.current.get(previewKey,currentIndex);if(!saved)return false;setErr('');setPreview(saved);return true}

 const {hitsInOrder:validSearchHits,activeIndex:activeSearchIndex}=useMemo(()=>searchNavigation(pages,searchHits,searchSelected),[pages,searchHits,searchSelected]);
 const searchCoverageStale=useMemo(()=>{
  if(!searchDone||!searchScan)return false;
  if(searchScan.query!==searchQuery.trim()||searchScan.accent!==searchAccent)return true;
  try{const requested=searchRange.trim()?parsePages(searchRange,pages.length).map(i=>pages[i]):pages;return !sameSearchCoverage(searchScan.pages,requested)}catch{return true}
 },[searchDone,searchScan,searchQuery,searchAccent,searchRange,pages]);
 function navigateSearch(index:number,closeDrawer=false){const hit=validSearchHits[index];if(!hit)return;setSearchSelected(hit.id);setSnap(s=>({...s,selected:hit.pageId}));setTool('pointer');if(closeDrawer)setPanel(null);requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector('.search-match.active')?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})))}
 async function searchText(){await run('Đang tìm chữ…',async()=>{if(!searchQuery.trim())throw new Error('Nhập chữ cần tìm.');const indices=searchRange.trim()?parsePages(searchRange,pages.length):pages.map((_,i)=>i),selected=indices.map(i=>pages[i]);const controller=new AbortController();ocrAbort.current=controller
  const [{searchPdfText},{openPdf}]=await Promise.all([import('./pdf-search'),getRender()]);const bytes=await output(selected);if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');const doc=await openPdf(bytes,{signal:controller.signal})
  try{const r=await searchPdfText(doc,searchQuery,{accentInsensitive:searchAccent,signal:controller.signal,maxResults:1000,onProgress:(done,total)=>setBusy('Tìm chữ: '+done+'/'+total+' trang…')});if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError')
   const hits:SearchHit[]=r.matches.filter(m=>selected[m.pageIndex]).map(m=>({...m,id:uid(),pageId:selected[m.pageIndex].id,sourcePage:selected[m.pageIndex],rotationAtScan:selected[m.pageIndex].rotation}));setSearchHits(hits);setSearchScan({pages:selected,query:searchQuery.trim(),accent:searchAccent});setSearchSelected(hits[0]?.id||'');setSearchWarnings([...r.warnings,...(r.truncated?['Chỉ hiển thị 1.000 kết quả đầu. Chọn khoảng trang hẹp hơn.']:[])]);setSearchDone(true);setSearchLimit(50);if(hits.length)setSnap(s=>({...s,selected:hits[0].pageId}));setTool('pointer');setNotice(hits.length?'Tìm thấy '+hits.length+' vị trí.':'Không tìm thấy chữ.')
  }finally{await doc.destroy()}
 })}
 function cropIncludesCurrent(){try{return scopedIndices(cropScope,cropRange).includes(currentIndex)}catch{return false}}
 function resetPendingCropMargins(){setCropMargins({left:0,top:0,right:0,bottom:0});setErr(withoutPendingCropError)}
 function changeCropMargin(side:keyof typeof cropMargins,value:number){if(busy||!current)return;setCropMargins(m=>setCropMargin(m,side,value,cropLimits(current.width,current.height)))}
 function commitDraftCrop(indices?:number[]){
  if(busy)return;
  try{
   const chosen=indices??scopedIndices(cropScope,cropRange),ids=new Set(chosen.map(i=>pages[i]?.id).filter(Boolean));
   if(!ids.size)throw Error('Chọn ít nhất một trang.');
   if(pages.some(p=>ids.has(p.id)&&p.overlays.length))throw Error('Cắt lề trước khi thêm chú thích hoặc vùng che trên chính trang đó. Hoàn tác chú thích trước khi cắt.');
   if(!Object.values(cropMargins).some(Boolean))throw Error('Nhập lề cần cắt.');
   const relative={left:cropMargins.left/100,top:cropMargins.top/100,right:cropMargins.right/100,bottom:cropMargins.bottom/100};
   const next=pages.map(p=>ids.has(p.id)?{...p,...croppedSize(p.width,p.height,relative),crop:composeDraftCrop(p.crop,relative)}:p);
   commit({pages:next,selected:current.id});resetPendingCropMargins();setNotice('Đã áp dụng cắt lề vào '+ids.size+' trang của bản thảo.')
  }catch(e){setErr(errorText(e))}
 }
 function resetDraftCrop(){
  if(!current?.crop||busy)return;
  if(current.overlays.length){setErr('Bỏ chú thích trên trang trước khi khôi phục lề.');return}
  patchPage(p=>({...p,...uncroppedSize(p.width,p.height,p.crop),crop:undefined}));
  setCropMargins({left:0,top:0,right:0,bottom:0});setNotice('Đã khôi phục phần hiển thị trang.')
 }

  const linkedMask=(hit:PhoneHit)=>pageById.get(hit.pageId)?.overlays.find(a=>a.id===hit.id&&a.kind==='cover')
 const coverForHit=(hit:PhoneHit)=>pageById.get(hit.pageId)?.overlays.find(a=>a.kind==='cover'&&a.x<=hit.x+1e-9&&a.y<=hit.y+1e-9&&a.x+a.width>=hit.x+hit.width-1e-9&&a.y+a.height>=hit.y+hit.height-1e-9)
 const isApplied=(hit:PhoneHit)=>!!coverForHit(hit)
 function scannedForCurrent(p:Page){const record=phoneScannedPages[p.id],layers=p.overlays.filter(a=>a.kind!=='cover');return !!record&&record.rotation===p.rotation&&record.crop===cropSignature(p.crop)&&record.settings===scanSettings&&record.otherLayers.length===layers.length&&layers.every((a,i)=>a===record.otherLayers[i])}
 async function scanPhones(){await run('Đang chuẩn bị dò thông tin…',async()=>{
  if(!sensitiveFields.length)throw new Error('Chọn ít nhất một loại thông tin cần dò.');
  const customTerms=sensitiveFields.includes('custom')?parseSensitiveTerms(customSensitive):[];
  if(sensitiveFields.includes('custom')&&!customTerms.length)throw new Error('Nhập cụm chữ cần dò.');
  const requested=pages.map((_,i)=>i),pending=requested.filter(i=>!scannedForCurrent(pages[i]));
  const indices=pending.length?pending:requested,alreadyDone=pending.length?pages.length-pending.length:0;
  if(!indices.length)throw Error('Chưa có trang để dò.');
  if(!pending.length)setPhoneScannedPages({});
  const selected=indices.map(i=>pages[i]),controller=new AbortController();ocrAbort.current=controller;
  const [{detectSensitiveFields},{openPdf}]=await Promise.all([import('./pdf-phone-detect'),getRender()]);
  type Detection=Awaited<ReturnType<typeof detectSensitiveFields>>;type Candidate=Detection['candidates'][number];
  const completed=new Set<number>(),warnings=new Set<string>(),allHits=new Map<number,Candidate[]>(),order=new Map(pages.map((p,i)=>[p.id,i]));let firstHitId='';
  const scanOptions={scanImages:true,autoImageRegions:true,selection:{fields:sensitiveFields,customTerms},signal:controller.signal};
  const progress=(done?:number,total?:number)=>setBusy('Dò thông tin: '+(alreadyDone+completed.size)+'/'+pages.length+' trang hoàn tất'+(done!==undefined&&total!==undefined?' · lượt hiện tại '+done+'/'+total:'')+'…');
  const ocrStatus=(_status:string,fraction:number)=>setBusy('Dò thông tin: '+(alreadyDone+completed.size)+'/'+pages.length+' trang hoàn tất · OCR '+Math.round(fraction*100)+'%…');
  function commitPage(pos:number,candidates:Candidate[],complete:boolean){
   const p=selected[pos];if(!p)return;const existing=phoneHits.filter(h=>h.pageId===p.id);
   allHits.set(pos,candidates);if(complete)completed.add(pos);
   if(candidates.length&&!firstHitId)firstHitId=p.id;
   // Merge one actually inspected page. Preserve old masks and earlier candidates
   // on a failed/incomplete re-scan; never mark unprocessed pages as complete.
   setPhoneHits(old=>{
    const hits:PhoneHit[]=candidates.map(c=>{const previous=old.find(h=>h.pageId===p.id&&h.rotationAtScan===p.rotation&&h.cropAtScan===cropSignature(p.crop)&&h.field===c.field&&Math.abs(h.x-c.x)<1e-5&&Math.abs(h.y-c.y)<1e-5&&Math.abs(h.width-c.width)<1e-5&&Math.abs(h.height-c.height)<1e-5)||existing.find(h=>h.field===c.field&&h.x===c.x&&h.y===c.y&&h.width===c.width&&h.height===c.height);
     return {id:previous?.id||uid(),pageId:p.id,rotationAtScan:p.rotation,cropAtScan:cropSignature(p.crop),x:c.x,y:c.y,width:c.width,height:c.height,label:c.label,field:c.field,source:c.source}});
    const ids=new Set(hits.map(h=>h.id));return [...old.filter(h=>!ids.has(h.id)&&(h.pageId!==p.id||!complete||!sensitiveFields.includes(h.field)||!!linkedMask(h)||isApplied(h))),...hits].sort((a,b)=>(order.get(a.pageId)??0)-(order.get(b.pageId)??0)||a.y-b.y||a.x-b.x)
   });
   setPhoneScannedPages(old=>{const next={...old};if(complete)next[p.id]={rotation:p.rotation,crop:cropSignature(p.crop),settings:scanSettings,otherLayers:p.overlays.filter(a=>a.kind!=='cover')};else delete next[p.id];return next});
   progress();
  }
  function mergeResult(found:Detection,positions:(original:number)=>readonly number[]){
   for(const warning of found.warnings)warnings.add(warning);
   const completeSet=new Set([...found.textPages.filter(i=>!found.skippedScanPages.includes(i)),...found.scannedPages]);
   for(const original of new Set([...found.textPages,...found.scannedPages,...found.skippedScanPages]))for(const pos of positions(original))if(!completed.has(pos))commitPage(pos,found.candidates.filter(c=>c.pageIndex===original),completeSet.has(original));
  }
  const review=()=>{setPhoneLimit(50);setPhoneWarnings([...warnings]);setPhoneScanned(true);setTool('pointer');setSelectedAnnotation('');setPrivacyTab('detect')};
  try{
   progress();
   if(selected.every(p=>!p.crop&&p.overlays.every(a=>a.kind==='cover'))){
    const groups=new Map<string,{source:Source;rotation:number;indices:Map<number,number[]>}>();
    selected.forEach((p,position)=>{if(!p.source){commitPage(position,[],true);return}const key=p.source.id+':'+p.rotation,group=groups.get(key)??{source:p.source,rotation:p.rotation,indices:new Map<number,number[]>()};group.indices.set(p.index,[...(group.indices.get(p.index)??[]),position]);groups.set(key,group)});
    for(const group of groups.values()){
     if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
     const groupPages=[...group.indices.keys()].sort((a,b)=>a-b);
     for(let offset=0;offset<groupPages.length;offset+=OCR_PAGE_LIMIT){
      if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
      const part=groupPages.slice(offset,offset+OCR_PAGE_LIMIT),rotationByPage=Object.fromEntries(part.map(index=>[index,group.rotation]));
      const found=await detectSensitiveFields(group.source.doc,{...scanOptions,pages:part,rotationByPage,onPageComplete:(index,candidates)=>{for(const pos of group.indices.get(index)??[])commitPage(pos,candidates,true)},onProgress:progress,onStatus:ocrStatus});
      mergeResult(found,index=>group.indices.get(index)??[])
     }
    }
   }else{
    // Draft pages with crop or markup are assembled in bounded local batches.
    // Source order/geometry stays intact; no 100-page temporary PDF copy.
    const size=localScanProfile().batchSize;
    for(let start=0;start<selected.length;start+=size){
     if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
     const chunk=selected.slice(start,start+size),bytes=await output(chunk);if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
     const doc=await openPdf(bytes,{signal:controller.signal});
     try{const found=await detectSensitiveFields(doc,{...scanOptions,onPageComplete:(i,candidates)=>commitPage(start+i,candidates,true),onProgress:progress,onStatus:ocrStatus});mergeResult(found,i=>[start+i])}finally{await doc.destroy()}
    }
   }
   const incomplete=selected.length-completed.size;
   if(incomplete)warnings.add(incomplete+' trang chưa dò hoàn tất. Bấm Dò thông tin để tiếp tục.');
   review();if(firstHitId)setSnap(s=>({...s,selected:firstHitId}));
   setNotice('Đã dò '+completed.size+'/'+selected.length+' trang · '+[...allHits.values()].reduce((n,h)=>n+h.length,0)+' vùng gợi ý. '+(incomplete?'Còn trang cần dò lại.':'Hãy rà trước khi xuất.'));
  }catch(error){
   if(controller.signal.aborted){warnings.add('Đã hủy: giữ '+completed.size+'/'+selected.length+' trang hoàn tất. Bấm Dò thông tin để tiếp tục.');review();setNotice('Đã hủy dò; giữ '+completed.size+'/'+selected.length+' trang hoàn tất.');return}
   warnings.add('Dò gián đoạn: giữ '+completed.size+'/'+selected.length+' trang hoàn tất. Có thể dò tiếp.');review();throw error
  }
 })}
 function viewHit(hit:PhoneHit){setSnap(s=>({...s,selected:hit.pageId}));setTool('pointer');setSelectedAnnotation((linkedMask(hit)||coverForHit(hit))?.id||'');setPanel(null)}
 function applyHits(hits:PhoneHit[]){if(busy)return;const pending=hits.filter(h=>!isApplied(h));if(!pending.length)return;
  const next=pages.map(p=>{const h=pending.filter(h=>h.pageId===p.id),ids=new Set(h.map(c=>c.id));return h.length?{...p,overlays:[...p.overlays.filter(a=>!ids.has(a.id)),...h.map(c=>({id:c.id,kind:'cover' as const,page:0,x:c.x,y:c.y,width:c.width,height:c.height,color:coverColor,opacity:1}))]}:p})
  commit({pages:next,selected:pending[0].pageId});setTool('pointer');setNotice('Đã thêm '+pending.length+' vùng che. Kiểm tra và chỉnh lại nếu cần.')
 }
 function changeDetectedColor(c:'#000000'|'#ffffff'){
  if(busy||running.current)return;
  setCoverColor(c);
  const changed=recolorDetectedCovers(pages,activePhoneHits,c);
  if(changed.changed){commit({pages:changed.pages,selected:snap.selected});setNotice('Đã đổi màu '+changed.changed+' vùng che từ kết quả dò. Không cần dò lại.'+(secureJob?' Bản xuất cũ không còn khớp; dọn tiến trình cũ trước khi xuất mới.':''))}
 }
 function removeHit(hit:PhoneHit){if(linkedMask(hit)){commit({pages:pages.map(p=>({...p,overlays:p.overlays.filter(a=>a.id!==hit.id)})),selected:hit.pageId})}setPhoneHits(h=>h.filter(c=>c.id!==hit.id))}
 function manualCover(){setTool('cover');setSelectedAnnotation('');setPanel(null);setNotice('Kéo trên trang để tạo vùng che.')}
 const mixedSecureEdits=pages.some(p=>!!p.crop||p.overlays.some(a=>a.kind!=='cover'));
 const suggestedStageSize=localSecureStageSize(docSize,pages.length,mixedSecureEdits),mergeBudget=localSecureMergeBudget();
 const stageOrderValid=!!secureJob&&secureJob.pageIds.length===pages.length&&secureJob.pageIds.every((id,i)=>pages[i].id===id)
 const verifiedChunks=stageOrderValid?secureJob!.chunks.filter(c=>chunkCurrent(c,pages)):[]
 const pendingStage=stageOrderValid?secureJob!.ranges.find(r=>!verifiedChunks.some(c=>c.range.start===r.start)):undefined
 const verifiedPageCount=verifiedChunks.reduce((n,c)=>n+c.range.end-c.range.start,0);
 // Rendered pages are provisional until the entire range is persisted and
 // validated. After a pause/failure only verified pages may be displayed.
 const securePageProgress=busy||secureJob?displayedSecurePages(pages.length,verifiedPageCount,secureRasterDone,!!busy):undefined;
 const streamedFinalCurrent=stageOrderValid&&!pendingStage&&streamedSecureDownloads.current.some(d=>d.pages.deref()===pages);
 const secureFinalCurrent=!!stageFinal&&reviewedFinalCurrent(stageFinalPages.current,pages,!!secureJob,stageOrderValid,!!pendingStage);
 useEffect(()=>{if(stageFinal&&!secureFinalCurrent)clearStageFinal()},[stageFinal,secureFinalCurrent])
 const rangeLabel=(r:StageRange)=>r.start+1===r.end?String(r.end):(r.start+1)+'–'+r.end
 const secureReviewContext=()=>[pages,phoneHits,phoneScannedPages,sensitiveFields,customSensitive,'auto-image-regions-v1'] as const;
 function confirmWholeSecure(restore=false){
  const unresolved=activePhoneHits.filter(h=>!isApplied(h)).length;
  return window.confirm((restore?'Khôi phục đúng tài liệu, thứ tự và vùng che cũ. ':'')+'Xác nhận đã rà toàn bộ '+pages.length+' trang, các vùng che hiện tại là đầy đủ. Đã dò '+scannedPageCount+'/'+pages.length+' trang; '+unresolved+' vùng gợi ý chưa che. Ứng dụng sẽ tự xử lý từng đoạn thành PDF ảnh; chữ chọn được, liên kết, biểu mẫu và chữ ký số không còn. '+(secureJob&&!secureJob.persisted?'Các đoạn cũ chỉ lưu trong phiên; ': 'Các đoạn đã rà được lưu cục bộ trên thiết bị; không lưu PDF gốc hoặc vùng che. ')+'Đoạn cũ khác kế hoạch sẽ dừng để bạn khôi phục đúng vùng che hoặc chủ động dọn tiến trình và xuất lại. Có thể dừng bất cứ lúc nào; bản ghép tự tạo nếu đủ bộ nhớ lưu trữ. Tệp gốc không đổi. Tiếp tục?')
 }
 function ensureCurrentSecureReview(){
  if(!coverCount){setErr('Tất cả vùng che đã bị bỏ. Rà và thêm lại vùng che trước khi xuất.');return false}
  if(!sameReviewContext(secureReviewedPages.current,secureReviewContext())){
   if(!confirmWholeSecure(true))return false;
   secureReviewedPages.current=secureReviewContext();
  }
  return true;
 }
 async function startSecureJob(restore=false){
  if(busy||running.current||secureJob||!pages.length||!coverCount)return;
  const actualStageSize=suggestedStageSize;
  const initialRanges=stageRanges(pages.length,actualStageSize);
  if(!confirmWholeSecure(restore))return;
  setSecureReviewRequired(true);secureReviewedPages.current=secureReviewContext();setSecureRasterDone(null);setSecureExportView(true);setPrivacyTab('stage');
  await runSecure('Đang kiểm tra tài liệu và chuẩn bị bộ nhớ…',async()=>{
   const controller=new AbortController();ocrAbort.current=controller;
   const [{loadPdfDocument},{assertPdfModifiable}]=await Promise.all([getEngine(),import('./pdf-common')]);
   const uniqueSources=[...new Set(pages.flatMap(p=>p.source?[p.source]:[]))];
   for(const source of uniqueSources){if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');assertPdfModifiable(await loadPdfDocument(source.bytes))}
   setBusy('Đang kiểm tra dữ liệu và chuẩn bị lưu tiến trình…');
   const store=await openSecureStageStore(),hashes=new Map<Uint8Array,string>();
   const order=await secureOrderIdentity(pages,hashes,controller.signal);
   let manifest:SecureManifest,ranges=initialRanges;
   if(restore){
    const saved=await store.read();if(!saved)throw Error('Chưa có tiến trình che được lưu trên thiết bị.');
    if(saved.order!==order||saved.pageCount!==pages.length)throw Error('Tài liệu gốc hoặc thứ tự trang không khớp. Không thể dùng tiến trình đã lưu.');
    manifest=saved;ranges=stageRanges(pages.length,saved.stageSize);
   }else manifest=await store.create(order,pages.length,actualStageSize);
   const job:SecureJob={ranges,pageIds:pages.map(p=>p.id),chunks:[],persisted:{store,manifest,hashes}};
   clearStageFinal();setSecureJob(job);
   if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
   await runWholeSecure(job,controller);
  })
 }
 async function processSecureRange(job:SecureJob,r:StageRange,controller:AbortController):Promise<SecureJob>{
  const selected=pages.slice(r.start,r.end);
   const masks=selected.flatMap((p,i)=>p.overlays.filter(a=>a.kind==='cover').map(a=>({page:i,x:a.x,y:a.y,width:a.width,height:a.height,color:(a.color==='#000000'?'#000000':'#ffffff') as '#000000'|'#ffffff'})));
   let chunk:SecureChunk,persisted=job.persisted;
   const plan=persisted?await securePlanIdentity(selected,r,persisted.hashes,controller.signal):undefined;
   const previous=persisted?.manifest.parts.find(part=>part.range.start===r.start&&part.range.end===r.end);
   const action=plan?secureResumeAction(previous,plan,masks.length>0):'create';
   const saved=action==='reuse'?previous:undefined;
   if(action==='block')throw Error('Đoạn đã lưu có vùng che nhưng đoạn hiện tại không còn vùng che. Khôi phục vùng che, hoặc xóa toàn bộ kế hoạch và rà lại tài liệu từ đầu.');
   if(action==='confirm-replace')throw Error('Đoạn đã lưu không khớp kế hoạch. Khôi phục đúng kế hoạch hoặc dọn tiến trình để xuất lại.');
   const memory=job.chunks.find(c=>c.range.start===r.start);
   if(memory&&!previous&&!chunkCurrent(memory,pages))throw Error('Đoạn đã rà đã thay đổi. Khôi phục đúng kế hoạch hoặc dọn tiến trình để xuất lại.');
   let reused=false;
   if(saved&&persisted&&plan){
    if(saved.bytes>localSecureStageBudget())throw Error('Đoạn đã lưu quá lớn cho thiết bị này. Hãy mở trên thiết bị mạnh hơn, hoặc xóa tiến trình và chia đoạn nhỏ hơn.');
    // Loading and hashing one part validates integrity before the stage can
    // become current. Every subsequent read verifies the durable identity.
    await persisted.store.getPart(persisted.manifest,saved,plan,controller.signal);
    const store=persisted.store,manifest=persisted.manifest;
    chunk={range:r,pages:selected,size:saved.bytes,readBlob:()=>store.getPart(manifest,saved,plan)};reused=true;
   }else{
    const {renderReviewedStagePages,exportReviewedStagePdf}=await import('./pdf-redact');
    const options={signal:controller.signal,maxPixels:localScanProfile().maxPixels,maxBytes:localSecureStageBudget(),onProgress:(done:number,total:number)=>{setSecureRasterDone(r.start+done);setBusy('Đã xử lý trang '+(r.start+done)+'/'+pages.length+' · phần '+(job.ranges.indexOf(r)+1)+'/'+job.ranges.length+' ('+done+'/'+total+')…')}};
    setBusy('Đang dựng trang '+(r.start+1)+'/'+pages.length+' · phần '+(job.ranges.indexOf(r)+1)+'/'+job.ranges.length+'…');
    let bytes:Uint8Array;
    if(selected.every(p=>!p.crop&&p.overlays.every(a=>a.kind==='cover'))){
     bytes=await renderReviewedStagePages(selected.map(p=>p.source?{doc:p.source.doc,index:p.index,rotation:p.rotation}:{blank:{width:p.width,height:p.height}}),masks,options);
    }else{const source=await output(selected);if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');bytes=await exportReviewedStagePdf(source,masks,options)}
    if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
    const blob=new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
    if(persisted&&plan){
     setBusy('Đang lưu và xác minh phần '+(job.ranges.indexOf(r)+1)+'/'+job.ranges.length+' · trang '+rangeLabel(r)+'…');
     const store=persisted.store,{manifest,part}=await store.savePart(persisted.manifest,r,plan,blob,masks.length>0,controller.signal);
     persisted={...persisted,manifest};chunk={range:r,pages:selected,size:part.bytes,readBlob:()=>store.getPart(manifest,part,plan)};
    }else chunk={range:r,pages:selected,blob};
   }

   const chunks=[...job.chunks.filter(c=>c.range.start!==r.start&&chunkCurrent(c,pages)),chunk].sort((a,b)=>a.range.start-b.range.start);
   if(!persisted&&packetSize(chunks)>STAGE_MAX_BYTES)throw Error('Tổng đoạn tạm vượt 150 MiB. Các đoạn trước vẫn giữ.');
   const updated={...job,chunks,persisted};setSecureJob(updated);setSecureRasterDone(r.end);
   setNotice((reused?'Đã xác minh và khôi phục đoạn ':'Đã xử lý đoạn ')+rangeLabel(r));
   return updated;
 }
 async function runWholeSecure(job:SecureJob,controller:AbortController){
  const {signal}=controller;setSecureRasterDone(null);setBusy('Đang kiểm tra vùng che và kế hoạch xuất…');
  let writer:Awaited<ReturnType<typeof import('./pdf-secure-stream-merge').openSecureStreamWriter<Page>>>|undefined;
  try{
  await preflightAutomaticSecure(pages,job.ranges,{saved:job.persisted?.manifest,hashes:job.persisted?.hashes,chunks:job.chunks,signal});
  // Start a file-backed writer before processing ranges on PC. No output is
  // downloadable until every verified range is appended and the xref closes.
  // Restores replay verified ranges, not the original page rendering.
  if(!localLargeDevice().mobile&&!secureContinueIntent.current&&workspaceMode&&!streamedSecureDownloads.current.some(d=>d.pages.deref()===pages)&&streamedSecureDownloads.current.length<4){
   try{
    const {openSecureStreamWriter}=await import('./pdf-secure-stream-merge');
    writer=await openSecureStreamWriter<Page>(pages.length,81*1024*1024,{device:localLargeDevice(),signal});
   }catch(e){if(signal.aborted)throw e;/* fall back to merge once verified */}
  }
  clearStageFinal();
  const initial=job.persisted?{...job,chunks:[]}:job;setSecureJob(initial);
  const completed=await runAutomaticSecure(initial,job.ranges,async(active,r)=>{
   setBusy('Đang chuẩn bị phần '+(job.ranges.indexOf(r)+1)+'/'+job.ranges.length+' · trang '+rangeLabel(r)+'…');
   const updated=active.chunks.some(c=>c.range.start===r.start&&chunkCurrent(c,pages))?active:await processSecureRange(active,r,controller);
   if(writer){
    const part=updated.chunks.find(c=>c.range.start===r.start&&chunkCurrent(c,pages));
    if(!part)throw Error('Thiếu đoạn đã xác minh.');
    setBusy('Đã xác minh trang '+rangeLabel(r)+' · đang ghép '+(job.ranges.indexOf(r)+1)+'/'+job.ranges.length+' đoạn…');
    try{await writer.append(part)}catch(e){await writer.abort();writer=undefined;if(signal.aborted)throw e;/* retain verified parts; retry safe merge at end */}
   }
   return updated;
  },signal);
  if(writer){
   setBusy('Đang hoàn tất tệp PDF ghép…');
   const result=await writer.finish();
   if(signal.aborted){await result.dispose();throw new DOMException('Cancelled','AbortError')}
   offerStreamedSecureResult(result);return;
  }
  await mergeSecureJob(completed,controller,true);
  }catch(e){if(signal.aborted){setNotice('Đã tạm dừng. Các đoạn hoàn thành vẫn giữ; chọn Tiếp tục tự động để xác minh và xử lý phần còn lại.');return}throw e}
  finally{await writer?.abort()}
 }
 async function continueWholeSecure(){
  if(!secureJob||busy||running.current)return;
  if(!stageOrderValid){setErr('Thứ tự hoặc số trang đã đổi. Hoàn tác hoặc dọn tiến trình rồi rà lại.');return}
  if(!ensureCurrentSecureReview())return;setSecureExportView(true);
  await runSecure('Đang xác minh tiến trình…',async()=>{const controller=new AbortController();ocrAbort.current=controller;await runWholeSecure(secureJob,controller)});
 }
 async function previewReviewedChunk(c:SecureChunk){
  if(busy||!chunkCurrent(c,pages)||!stageOrderValid||!ensureCurrentSecureReview())return;
  await runSecure('Đang mở bản xem trước đoạn…',async()=>{
   const blob='blob'in c?c.blob:await c.readBlob();
   const bytes=new Uint8Array(await blob.arrayBuffer());save(bytes,resultName('-da-che-'+(c.range.start+1)+'-'+c.range.end),'application/pdf',c.range.end-c.range.start)
  })
 }
 async function downloadReviewedChunk(c:SecureChunk){
  if(busy||!chunkCurrent(c,pages)||!stageOrderValid||!ensureCurrentSecureReview())return;
  await runSecure('Đang kiểm tra đoạn đã che…',async()=>{
   const blob='blob'in c?c.blob:await c.readBlob();downloadFile(blob,resultName('-da-che-'+(c.range.start+1)+'-'+c.range.end));setNotice('Đã yêu cầu tải đoạn '+rangeLabel(c.range)+'. Kiểm tra tệp kết quả.')
  })
 }
 function clickSecureDownload(url:string,name:string){const a=document.createElement('a');a.href=url;a.download=name;a.click()}
 function offerStreamedSecureResult(result:{blob:Blob;dispose:()=>Promise<void>}){
  const name=resultName('-da-che');let url:string;
  try{url=URL.createObjectURL(result.blob)}catch(e){void result.dispose();throw e}
  streamedSecureDownloads.current.push({pages:new WeakRef(pages),url,name,dispose:result.dispose});
  if(document.visibilityState==='visible'){clickSecureDownload(url,name);setNotice('Đã yêu cầu tải PDF ghép đủ '+pages.length+' trang. Kiểm tra thư mục tải xuống trước khi dọn tiến trình.')}
  else setNotice('PDF ghép đã sẵn sàng. Bấm tải PDF khi quay lại.');
 }
 async function mergeSecureJob(job:SecureJob,controller:AbortController,automatic=false){
  const chunks=job.chunks.filter(c=>chunkCurrent(c,pages));
  if(job.ranges.length!==chunks.length||!coverCount)throw Error('Chưa xác minh đủ đoạn và vùng che.');
  const retained=!secureContinueIntent.current?streamedSecureDownloads.current.find(d=>d.pages.deref()===pages):undefined;
  if(retained){if(document.visibilityState==='visible')clickSecureDownload(retained.url,retained.name);setNotice('PDF ghép đã sẵn sàng; kiểm tra thư mục tải xuống hoặc bấm tải lại.');return}
  if(packetSize(chunks)>mergeBudget){
   if(streamedSecureDownloads.current.length>=4)throw Error('Đã giữ nhiều bản ghép tạm. Kiểm tra các lượt tải rồi dọn tiến trình cũ.');
   setBusy('Đang chuẩn bị kho lưu trữ để ghép PDF…');
   const {streamSecureMerge}=await import('./pdf-secure-stream-merge');
   const result=await streamSecureMerge(chunks,pages.length,{device:localLargeDevice(),signal:controller.signal,onProgress:(done,total)=>setBusy('Đã xử lý '+pages.length+'/'+pages.length+' trang · đang ghép '+done+'/'+total+' đoạn…')});
   if(controller.signal.aborted){await result.dispose();throw new DOMException('Cancelled','AbortError')}
   offerStreamedSecureResult(result);
   return;
  }
   const {mergeReviewedChunks}=await import('./pdf-redact-stages');
   const bytes=await mergeReviewedChunks(chunks,pages.length,{signal:controller.signal,maxBytes:mergeBudget,onProgress:(done,total)=>setBusy('Đã xử lý '+pages.length+'/'+pages.length+' trang · đang ghép '+done+'/'+total+' đoạn…')});
   if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
   const draft:PdfPreviewDraft={bytes,filename:resultName('-da-che'),pageCount:pages.length,initialPage:0,fullDocument:true};
   stageFinalPages.current=pages;setStageFinal(draft);if((workspaceMode||automatic)&&!secureContinueIntent.current&&document.visibilityState==='visible'){downloadFile(draft.bytes,draft.filename);if(!job.persisted)setSecureJob(null);setNotice(job.persisted?'Đã yêu cầu tải PDF ghép. Kiểm tra tệp tải xuống rồi dọn tiến trình đã lưu.':'Đã ghép và yêu cầu tải PDF an toàn. Các đoạn tạm đã dọn.')}else{setSecureExportView(false);setPreview(draft);setNotice('Đã ghép đủ '+pages.length+' trang. Kiểm tra bản cuối trước khi tải.')}

 }
 async function finishSecureJob(){
  if(!secureJob||!stageOrderValid||pendingStage||busy||running.current)return;
  if(!ensureCurrentSecureReview())return;setSecureExportView(true);
  await runSecure('Đang ghép các đoạn đã che…',async()=>{const controller=new AbortController();ocrAbort.current=controller;await mergeSecureJob(secureJob,controller)});
 }
 function clearSecureJob(){
  if(busy)return;
  if((secureJob?.chunks.length||secureJob?.persisted)&&!window.confirm('Xóa toàn bộ đoạn đã xử lý? Chỉ thực hiện sau khi đã kiểm tra tệp tải xuống hoặc muốn bỏ tiến trình. Vùng che hiện tại và tệp gốc không bị xóa.'))return;
  void runSecure('Đang dọn đoạn tạm…',async()=>{if(secureJob?.persisted){
 const {store,manifest}=secureJob.persisted;
 try{await store.discard(manifest)}catch(e){
  if(!(e instanceof Error)||!e.message.includes('tab khác'))throw e;
  const latest=await store.read();
  if(!window.confirm(latest?'Tiến trình đã thay đổi ở tab khác: '+latest.parts.length+' đoạn. Xóa đúng tiến trình mới được kiểm tra? Tệp gốc và bản thảo vẫn giữ.':'Tiến trình lưu đã không còn. Dọn kế hoạch đang hiển thị và rà lại bản thảo?'))return;
  if(latest)await store.discard(latest);
 }
}for(const d of streamedSecureDownloads.current.splice(0)){URL.revokeObjectURL(d.url);await d.dispose()}setSecureJob(null);clearStageFinal();secureContinueIntent.current=false;secureReviewedPages.current=null;setSecureExportView(false);setNotice('Đã dọn các đoạn tạm.')})
 }
 function discardStoredSecureJob(){
  if(busy||secureJob)return;
  void runSecure('Đang kiểm tra tiến trình đã lưu…',async()=>{
   const store=await openSecureStageStore();let saved:SecureManifest|null;
   try{saved=await store.read()}catch{
    if(!window.confirm('Không đọc được tiến trình che đã lưu. Xóa riêng dữ liệu tiến trình bị hỏng trên thiết bị? Nếu tiến trình đã đọc được ở tab khác, ứng dụng sẽ không xóa.'))return;
    await store.discardUnreadable();setNotice('Đã dọn tiến trình che không đọc được.');return
   }
   if(!saved){setNotice('Không có tiến trình che đã lưu.');return}
   if(!window.confirm('Xóa tiến trình che '+saved.pageCount+' trang, gồm '+saved.parts.length+' đoạn đã lưu trên thiết bị? Không thể khôi phục các đoạn sau khi xóa.'))return;
   await store.discard(saved);setNotice('Đã xóa tiến trình che đã lưu.')
  })
 }
 async function adoptResult(blob:Blob,filename:string,confirmed=false){
  if(busy||running.current)throw Error('Đang xử lý bản thảo. Hãy chờ thao tác hiện tại hoàn tất.');
  if(blob.type!=='application/pdf'||!blob.size)throw Error('Kết quả không phải PDF hợp lệ. Bản thảo hiện tại vẫn giữ nguyên.');
  if((coverCount||secureJob||secureReviewRequired)&&!confirmed)throw Error('Không thể thay bản thảo có vùng che bằng kết quả chưa xác minh. Tạo PDF an toàn trước.');
  if(!confirmed&&pages.length&&!window.confirm('Dùng PDF kết quả làm bản thảo để tiếp tục? Bản thảo hiện tại sẽ đóng; tệp gốc trên máy không thay đổi.'))return false;
  const loaded=await loadFiles([new File([blob],filename,{type:'application/pdf'})],false,'edit',false,true);
  if(!loaded)return false;
  setPreview(null);setLargeEntry(null);setUtility(null);setUtilitySource(null);setWorkspaceMode(true);setMode('edit');setPanel(null);setFit('page');setNotice('Đang dùng PDF kết quả. Chọn công cụ tiếp theo; chỉ tải khi hoàn tất.');return true;
 }
 async function openUtilityCurrent(kind:'pages'|'documents'){
  if(busy||running.current||!pages.length)return;
  if(coverCount||secureJob||secureReviewRequired){setErr('Tạo PDF an toàn đã che rồi dùng bản đó để mở công cụ nâng cao.');return}
  if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Áp dụng hoặc đặt lại lề đang xem trước.');return}
  const limit=(kind==='pages'?120:60)*1024*1024;
  if(docSize>limit||pages.length>500){setErr('Bản thảo vượt giới hạn công cụ này; dùng tách theo đoạn trước.');return}
  if(hasUncoveredSensitiveHits(activePhoneHits,isApplied)&&!window.confirm('Còn thông tin nghi nhạy cảm chưa che. Tiếp tục với bản thảo thông thường?'))return;
  await run('Đang chuẩn bị bản thảo…',async()=>{const bytes=await output();if(bytes.byteLength>limit)throw Error('Bản thảo đã chỉnh vượt giới hạn công cụ. Các thay đổi vẫn giữ nguyên.');setUtilitySource(new File([new Uint8Array(bytes)],resultName(),{type:'application/pdf'}));setUtility(kind)})
 }
 async function continueFromSecure(){
  if(busy||running.current||!stageFinal||!secureFinalCurrent)throw Error('Bản PDF đã che chưa hoàn tất hoặc không còn khớp bản thảo. Hãy tạo lại.');
  if(!ensureCurrentSecureReview())return false;
  const verified=stageFinal;
  if(!window.confirm('Tiếp tục trên PDF ảnh đã che? Các thao tác tiếp theo chỉ dùng bản an toàn này. Bản thảo gốc sẽ đóng, tệp gốc trên máy không đổi. Nếu đã lưu các đoạn, chúng vẫn giữ trên thiết bị.'))return false;
  return adoptResult(new Blob([new Uint8Array(verified.bytes)],{type:'application/pdf'}),verified.filename,true);
 }
 const continueSecureButton=secureFinalCurrent?<Btn primary icon="right" disabled={!!busy} onClick={()=>void continueFromSecure().catch(e=>setErr(errorText(e)))}>Tiếp tục xử lý PDF đã che</Btn>:null;
 const stageControls=<section className="secure-stages" aria-label="Tiến trình xuất an toàn"><div className="context-title"><strong>Tiến trình xuất an toàn</strong><HelpTip title="Xuất theo đoạn">Chia PDF lớn thành từng phần đã che dạng ảnh. Tải từng đoạn, hoặc ghép nếu đủ bộ nhớ. Tệp gốc không đổi.</HelpTip></div>
  {!secureJob?<><p className="hint">Khi xuất, ứng dụng tự chọn khoảng {suggestedStageSize} trang/phần theo tài liệu và thiết bị. Ứng dụng tự ghép các phần đã xác minh thành một PDF nếu có đủ bộ nhớ lưu trữ.</p><Btn icon="undo" disabled={!!busy||!coverCount} onClick={()=>void startSecureJob(true)}>Khôi phục tiến trình xuất đã lưu</Btn><Btn icon="trash" disabled={!!busy} onClick={discardStoredSecureJob}>Xóa tiến trình đã lưu</Btn></>:<>
   <strong>{verifiedChunks.length}/{secureJob.ranges.length} đoạn đã xác minh · {fmt(packetSize(verifiedChunks))}</strong>
   <progress value={verifiedChunks.length} max={secureJob.ranges.length} aria-label="Tiến độ đoạn"/>
   {secureJob.persisted&&<p className="hint">Đã lưu {secureJob.persisted.manifest.parts.length} đoạn trên thiết bị. Khi tiếp tục sau khi đóng trang, khôi phục đúng vùng che rồi xác nhận toàn bộ một lần.</p>}
   {!stageOrderValid?<p className="warning">Thứ tự/số trang đã đổi. Hoàn tác để khôi phục kế hoạch, hoặc dọn đoạn tạm rồi bắt đầu lại.</p>:pendingStage?<><strong>Phần tiếp theo: Trang {rangeLabel(pendingStage)}</strong><p className="hint">Ứng dụng tự xử lý phần còn lại. Nếu kế hoạch đã lưu không khớp, khôi phục đúng vùng che hoặc dọn tiến trình và xuất lại.</p><Btn primary icon="layers" disabled={!!busy||!coverCount} onClick={()=>void continueWholeSecure()}>Tiếp tục xuất</Btn></>:<Btn primary icon="download" disabled={!!busy||!coverCount} onClick={()=>void finishSecureJob()}>{streamedFinalCurrent?'Tải lại PDF ghép':'Ghép và tải PDF'}</Btn>}
   {verifiedChunks.length>0&&<details className="stage-detail" open={!pendingStage}><summary>Các đoạn đã xác minh</summary>{verifiedChunks.map(c=><div key={c.range.start}><Btn label={'Xem đoạn '+rangeLabel(c.range)} onClick={()=>void previewReviewedChunk(c)} disabled={!!busy}>Xem trang {rangeLabel(c.range)} · {fmt('blob'in c?c.blob.size:c.size)}</Btn><Btn icon="download" onClick={()=>void downloadReviewedChunk(c)} disabled={!!busy}>Tải đoạn {rangeLabel(c.range)}</Btn></div>)}</details>}
   <p className="hint">{secureJob.persisted?'Đã lưu PDF ảnh đã rà cục bộ. Sau khi kiểm tra các tệp tải xuống, xóa tiến trình để dọn dữ liệu.':'Đoạn tạm giữ trong phiên; tải lại/đóng trang sẽ mất.'}</p><Btn icon="trash" disabled={!!busy} onClick={clearSecureJob}>Dọn đoạn tạm</Btn>
  </>}
  {stageFinal&&secureFinalCurrent&&<><Btn icon="download" disabled={!!busy} onClick={()=>{if(!ensureCurrentSecureReview())return;if(workspaceMode){downloadFile(stageFinal.bytes,stageFinal.filename);setNotice('Đã yêu cầu tải lại bản ghép.')}else setPreview(stageFinal)}}>{workspaceMode?'Tải lại bản ghép':'Xem / tải lại bản ghép'}</Btn>{!secureJob&&<Btn icon="trash" disabled={!!busy} onClick={clearSecureJob}>Dọn bản ghép tạm</Btn>}</>}
 </section>
 async function exportSecure(context='',forContinue=false){
  if(busy||running.current)return
  if(secureJob){secureContinueIntent.current=forContinue;setMode('phone');setPanel('tools');setPrivacyTab('stage');await continueWholeSecure();return}
  if(!coverCount){setMode('phone');setPrivacyTab('manual');setPanel('tools');setErr('Khôi phục hoặc thêm vùng che và rà lại trước khi xuất an toàn.');return}
  secureContinueIntent.current=forContinue;
  if(automaticSecureStage(docSize,pages.length,localLargeDevice(),mixedSecureEdits)){setMode('phone');setPanel('tools');setNotice('Tài liệu lớn: xác nhận toàn bộ rồi tự xử lý từng phần.');await startSecureJob();return}
  const unresolved=activePhoneHits.filter(h=>!isApplied(h)).length;
  const review=(unresolved?'Còn '+unresolved+' vùng nghi chứa thông tin nhạy cảm chưa che. ':'')+(phoneScanned&&scannedPageCount<pages.length?'Mới dò '+scannedPageCount+'/'+pages.length+' trang theo lựa chọn hiện tại. ':'');
  if(!window.confirm(context+'Có vùng che, ứng dụng sẽ xuất PDF an toàn dạng ảnh. '+review+'Xác nhận đã rà mọi vùng cần che. Chữ có thể không tìm kiếm/chọn được; liên kết, biểu mẫu và chữ ký số không còn. Tệp gốc giữ nguyên. Tiếp tục?'))return
  setSecureReviewRequired(true);secureReviewedPages.current=secureReviewContext();
  await runSecure('Đang tạo PDF đã che…',async()=>{
   const controller=new AbortController();ocrAbort.current=controller
   const masks=pages.flatMap((p,i)=>p.overlays.filter(a=>a.kind==='cover').map(a=>({page:i,x:a.x,y:a.y,width:a.width,height:a.height,color:(a.color==='#000000'?'#000000':'#ffffff') as '#000000'|'#ffffff'})))
   const {exportRedactedPdf}=await import('./pdf-redact')
   const bytes=await output();if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError')
   const result=await exportRedactedPdf(bytes,masks,{signal:controller.signal,maxPixels:localScanProfile().maxPixels,maxBytes:localSecureStageBudget(),onProgress:(done,total)=>setBusy('Đang tạo bản che: '+done+'/'+total+' trang…')})
   if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError')
   const safeResult:PdfPreviewDraft={bytes:result,filename:resultName('-da-che'),pageCount:pages.length,initialPage:0,fullDocument:true};stageFinalPages.current=pages;setStageFinal(safeResult);
   if(workspaceMode&&!forContinue&&document.visibilityState==='visible'){downloadFile(result,safeResult.filename);setMode('phone');setPanel('tools');setNotice('Đã tạo PDF an toàn. Có thể tiếp tục xử lý bản đã che.')}else{setPreview(safeResult);setNotice('Đã tạo PDF mới dạng ảnh, giữ nguyên tệp gốc.')}
  })
 }
const workflowLabels=[workflow.rotate&&'Xoay '+workflow.angle+'°',workflow.crop&&'Cắt lề '+workflow.margin+'%',workflow.watermark&&'Thêm dấu chìm',workflow.numbers&&'Đánh số trang từ '+workflow.numberStart,workflow.optimize&&'Tối ưu cấu trúc (giữ chữ)'].filter((x):x is string=>!!x)
 function setWorkflowStep<K extends keyof WorkflowSettings>(key:K,value:WorkflowSettings[K]){setWorkflow(old=>({...old,[key]:value}))}
 function saveRecipe(){try{localStorage.setItem(workflowKey,JSON.stringify(workflow));setSavedRecipe({...workflow});setNotice('Đã lưu cài đặt mẫu; không lưu PDF hoặc nội dung dấu chìm.')}catch{setErr('Thiết bị không cho phép lưu mẫu.')}}
 function clearRecipe(){try{localStorage.removeItem(workflowKey);setSavedRecipe(null);setNotice('Đã xóa mẫu đã lưu.')}catch{setErr('Không thể xóa mẫu trên thiết bị.')}}
 function loadRecipe(){if(savedRecipe){setWorkflow({...savedRecipe});setWorkflowText('NỘI BỘ');setNotice('Đã nạp mẫu cài đặt. Kiểm tra phạm vi và nội dung dấu chìm.')}}
 async function executeWorkflow(){
  if(coverCount||secureJob||secureReviewRequired){await exportSecure('Có vùng che nên xuất PDF an toàn trước. ');return}
  if(reopenDraft())return;
  if(!workflowLabels.length){setErr('Chọn ít nhất một thao tác.');return}
  if(workflow.crop&&!workflow.margin){setErr('Nhập phần lề cần cắt lớn hơn 0.');return}
  if(workflow.watermark&&!workflowText.trim()){setErr('Nhập nội dung dấu chìm.');return}
  let scope:'all'|number[]='all';try{if((workflow.rotate||workflow.crop)&&workflowScope!=='all')scope=scopedIndices(workflowScope,workflowRange)}catch(e){setErr(errorText(e));return}
  if(workflow.rotate&&pages.some((p,i)=>(scope==='all'||scope.includes(i))&&p.overlays.length)){setErr('Bỏ chú thích trên trang cần xoay trước khi chạy quy trình.');return}
  if(hasUncoveredSensitiveHits(activePhoneHits,isApplied)&&!window.confirm('Còn thông tin nghi nhạy cảm chưa che. Vẫn muốn xuất?'))return;
  await run('Đang thực hiện quy trình…',async()=>{const controller=new AbortController();ocrAbort.current=controller;const {runPdfWorkflow}=await import('./pdf-workflow');const recipe:import('./pdf-workflow').PdfWorkflowRecipe={...(workflow.rotate?{rotate:{angle:workflow.angle,pages:scope}}:{}),...(workflow.crop?{crop:{left:workflow.margin/100,top:workflow.margin/100,right:workflow.margin/100,bottom:workflow.margin/100,pages:scope}}:{}),...(workflow.watermark?{watermark:{text:workflowText}}:{}),...(workflow.numbers?{numbers:{start:workflow.numberStart,position:'bottom-center'}}:{}),optimize:workflow.optimize};const bytes=await output();if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');const result=await runPdfWorkflow(bytes,recipe,{fontBytes:workflow.watermark||workflow.numbers?await getFont():undefined,signal:controller.signal,onProgress:(done,total)=>setBusy('Quy trình: '+done+'/'+total+' bước…')});if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');save(result.bytes,resultName('-quy-trinh'));setNotice('Đã hoàn thành '+result.steps.length+' bước · '+fmt(result.outputBytes)+'.')},previewKey)
 }
 async function exportWorkspaceDraft(){
  if(busy)return;
  if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Lề đang xem trước chưa được áp dụng. Bấm Áp dụng cắt lề để đưa vào bản thảo trước khi xuất.');return}
  if(coverCount||secureJob||secureReviewRequired){await exportSecure();return}
  if(activePhoneHits.length&&!window.confirm('Còn thông tin nghi nhạy cảm chưa che. Xem trước bản thảo thông thường?'))return;
  await run('Đang xuất PDF…',async()=>{downloadFile(await output(),resultName('-hepi'));setNotice('Đã yêu cầu tải PDF gồm các chỉnh sửa đã áp dụng.')})
 }
 /** Capture the current, unmasked page plan. Persist only opaque identity
  * and verified derived image ZIP parts. Never switch silently to raw input. */
 function openDraftStage(kind:LargeKind,selectedRange:string,options:LargeDraftInput['options']={}){
  if(coverCount||secureJob||secureReviewRequired)throw Error('Tài liệu có vùng che. Xuất PDF an toàn trước khi chuyển đổi hoặc tách.');
  const captured=pages,origin=captured[0]?.source,pristineNative=!!origin&&captured.length===origin.doc.numPages&&captured.every((p,i)=>p.source===origin&&p.index===i&&!p.rotation&&!p.crop&&!p.overlays.length);
  if(!captured.length)throw Error('Chưa có trang PDF.');
  // Preserve old validation before opening the larger task.
  if(selectedRange.trim())parsePages(selectedRange,captured.length);
  const assertSafe=()=>{if(captured.some(p=>p.overlays.some(o=>o.kind==='cover')))throw Error('Tài liệu có vùng che. Xuất PDF an toàn trước khi chuyển đổi hoặc tách.')};
  const draftInput:LargeDraftInput={name,size:Math.max(1,docSize),count:captured.length,range:selectedRange,format:imageFormat,kind,options,
   fingerprint:async signal=>{
    assertSafe();
    const {inspectLargePdf}=await import('./pdf-large-process');
    const allSources=new Set(captured.flatMap(p=>p.source?[p.source]:[]));
    for(const source of allSources){if(signal.aborted)throw new DOMException('Đã tạm dừng.','AbortError');await inspectLargePdf(source.doc)}
    const {fingerprintValue}=await import('./pdf-local-jobs');
    return fingerprintValue([workspaceLargePlanTag(kind,pristineNative),await securePlanIdentity(captured,{start:0,end:captured.length},new Map(),signal)]);
   },
   ...(kind==='native-split'&&!pristineNative?{preflight:async(settings:import('./pdf-large-process').LargeSettings,signal:AbortSignal)=>{
    assertSafe();
    // Original files may contain catalog data that a page copy would lose.
    // Validate each unique source with the same strict native worker before
    // creating a job; app-drawn overlays are not source annotations.
    const {createLargeDocumentSession}=await import('./pdf-large-process'),device=localLargeDevice();
    for(const source of new Set(captured.flatMap(p=>p.source?[p.source]:[]))){
     if(signal.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
     const session=createLargeDocumentSession(new Blob([source.bytes as Uint8Array<ArrayBuffer>],{type:'application/pdf'}),settings,device);
     try{if(!session.preflight)throw Error('Thiếu kiểm tra PDF trước khi tách.');await session.preflight(signal)}finally{await session.close()}
    }
   }}:{}),
   ...(kind==='native-split'&&pristineNative?{createSession:async(settings:import('./pdf-large-process').LargeSettings,signal:AbortSignal)=>{
    assertSafe();const src=captured[0].source;
    if(settings.kind!==kind||!src||captured.length!==src.doc.numPages||!captured.every((p,i)=>p.source===src&&p.index===i&&!p.rotation&&!p.crop&&!p.overlays.length))throw Error('Tách PDF gốc theo đoạn chỉ áp dụng tài liệu chưa chỉnh sửa.');
    if(signal.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
    const {createLargeDocumentSession}=await import('./pdf-large-process');
    if(signal.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
    // One original Blob and one serial worker session per Start/Resume attempt;
    // share native preflight and cancellation with the standalone source path.
    return createLargeDocumentSession(new Blob([src.bytes as Uint8Array<ArrayBuffer>],{type:'application/pdf'}),settings,localLargeDevice());
   }}:{}),
   process:async (indices,settings,signal,progress)=>{
    assertSafe();
    if(settings.kind!==kind)throw Error('Tác vụ không khớp bản thảo.');
    if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
    const {processLargePart,inspectLargePdf}=await import('./pdf-large-process');
    const selected=indices.map(i=>captured[i]);
    if(selected.some(p=>!p))throw Error('Phạm vi không hợp lệ.');
    // Reuse an existing read-only source worker for pristine selected pages.
    const first=selected[0].source;
    if(kind==='native-split'){const bytes=await output(selected);if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError');if(bytes.byteLength>settings.maxPartBytes){const {LargePartBudgetError}=await import('./pdf-large-process');throw new LargePartBudgetError('Đoạn PDF đã chỉnh vượt ngân sách. Tự chia nhỏ.')}const {inspectPdf}=await getEngine();if((await inspectPdf(bytes)).length!==indices.length)throw Error('Số trang đầu ra không khớp kế hoạch.');progress?.(indices.length,indices.length);return new Blob([new Uint8Array(bytes)],{type:'application/pdf'})}
    if(first&&canReuseRawDraftPages(selected)){
     await inspectLargePdf(first.doc);
     try{return await processLargePart(first.doc,selected.map(p=>p.index),settings,signal,progress,undefined,indices)}finally{await first.doc.cleanup().catch(()=>{})}
    }
    // Materialize only this small unit from the exact edited draft.
    const bytes=await output(selected);
    if(signal?.aborted)throw new DOMException('Đã tạm dừng.','AbortError');
    const {openLargePdfFile}=await getRender();
    const doc=await openLargePdfFile(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),{signal});
    try{await inspectLargePdf(doc);return await processLargePart(doc,indices.map((_,i)=>i),settings,signal,progress,undefined,indices)}
    finally{await doc.destroy()}
   }
  };
  setLargeEntry({kind,draft:draftInput})
 }
  async function exportOutput(){if(busy)return;if(coverCount||secureJob||secureReviewRequired){if(mode==='crop'&&Object.values(cropMargins).some(Boolean)){setErr('Khung cắt chưa áp dụng. Áp dụng cắt lề trước khi xuất PDF an toàn.');return}await exportSecure(['split','textout','toimage','ocr','compress','numbers','watermark','workflow'].includes(mode)?'Có vùng che nên xuất PDF an toàn toàn bộ tài liệu, không xuất định dạng có thể lộ nội dung gốc. ':'');return}if(reopenDraft())return;if(mode==='workflow'){await executeWorkflow();return}if(hasUncoveredSensitiveHits(activePhoneHits,isApplied)&&!window.confirm('Còn thông tin nghi nhạy cảm chưa che. Vẫn muốn xuất?'))return;if(mode==='toimage'){try{openDraftStage('pdf-images',imageRange)}catch(e){setErr(errorText(e))}return}
  try{const count=mode==='ocr'&&ocrRange.trim()?parsePages(ocrRange,pages.length).length:pages.length;const src=pages[0]?.source;const pristineNative=!!src&&pages.length===src.doc.numPages&&pages.every((p,i)=>p.source===src&&p.index===i&&!p.rotation&&!p.crop&&!p.overlays.length);const kind=automaticStageKind({mode,format:mode==='ocr'?ocrOutput:textFormat,compression:mode==='images'&&scanFinish!=='none'?'scan':compression,splitMode,pages:count,bytes:docSize,device:localLargeDevice(),pristineNative});if(kind){openDraftStage(kind,kind==='ocr-txt'?ocrRange:'',kind==='ocr-txt'?{language:ocrLanguage,enhance:ocrEnhance}:kind==='raster-pdf'?{quality:mode==='images'?'scan':compression as 'low'|'medium'|'high'|'scan',enhance:mode==='images'||compression==='scan'?scanFinish==='none'?'contrast':scanFinish:'none'}:{});return}}catch(e){setErr(errorText(e));return}await run('Đang xuất tệp…',async()=>{
  if(mode==='crop'){const indices=scopedIndices(cropScope,cropRange);if(!Object.values(cropMargins).some(Boolean))throw new Error('Nhập lề cần cắt.');const {cropPdfPages}=await import('./pdf-common');save(await cropPdfPages(await output(),indices.map(page=>({page,left:cropMargins.left/100,top:cropMargins.top/100,right:cropMargins.right/100,bottom:cropMargins.bottom/100}))),resultName('-cat-le'))}
  else if(mode==='split'){if(splitMode==='chunks'){const part=pages.slice(chunkStart,chunkEnd);save(await output(part),'part-'+String(safeChunk+1).padStart(3,'0')+'-pages-'+(chunkStart+1)+'-'+chunkEnd+'.pdf','application/pdf',part.length);setNotice('Đã tạo đoạn '+(safeChunk+1)+'/'+chunkTotal+(safeChunk+1<chunkTotal?'. Chọn đoạn sau để tiếp tục.':'. Có thể đóng tài liệu gốc.'));return}else{const indices=parsePages(range,pages.length);save(await output(indices.map(i=>pages[i])),resultName('-tach'),'application/pdf',indices.length)}}
  else if(mode==='ocr'){
   const indices=(ocrRange.trim()?parsePages(ocrRange,pages.length):pages.map((_,i)=>i)).sort((a,b)=>a-b);
   if(indices.length>OCR_PAGE_LIMIT)throw new Error('Mỗi lượt OCR tối đa 100 trang. Chọn một khoảng trang.');
   const controller=new AbortController();ocrAbort.current=controller;setBusy('Đang chuẩn bị OCR…');
   if(ocrOutput==='searchable'){
    if(hasPrivacyMasks)throw new Error('Không tạo PDF tìm kiếm được khi tài liệu có vùng che hoặc đang dò thông tin riêng tư.');
    if(docSize>120*1024*1024)throw new Error('PDF OCR tìm kiếm được tối đa 120 MB. Hãy tách tài liệu thành đoạn nhỏ.');
    const {makeSearchablePdf}=await import('./pdf-searchable');const bytes=await output();if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
    let done=0;
    try{const result=await makeSearchablePdf(bytes,{language:ocrLanguage,enhance:ocrEnhance,pages:indices,signal:controller.signal,fontBytes:await getFont(),hasPrivacyMasks:false,onProgress:(n,total)=>{done=n;setBusy('OCR PDF: '+n+'/'+total+' trang đã xử lý…')}});
     if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');save(result.bytes,resultName('-ocr-timkiem'));setNotice('Đã OCR '+result.ocrPages.length+' trang, bỏ qua '+result.skippedPages.length+', lỗi '+result.failedPages.length+'. '+result.wordCount+' từ nhận dạng.')
    }catch(error){if(controller.signal.aborted){setNotice('Đã hủy OCR PDF: '+done+'/'+indices.length+' trang đã xử lý. Chưa tạo tệp; chạy lại khi sẵn sàng.');return}throw error}
    return
   }
   const [{ocrPdfText},{openPdf}]=await Promise.all([import('./pdf-ocr'),getRender()]),selected=indices.map(i=>pages[i]);
   const key=JSON.stringify([ocrLanguage,ocrEnhance,selected.map(p=>p.id)]);let cache=ocrTextCache.current;
   if(!cache||cache.key!==key||cache.pages.length!==selected.length||cache.pages.some((p,i)=>p!==selected[i]))cache={key,pages:selected,results:new Map()};
   ocrTextCache.current=cache;const pending=selected.filter(p=>!cache.results.has(p.id));const progress=()=>setBusy('OCR TXT: '+cache!.results.size+'/'+selected.length+' trang hoàn tất…');
   const record=(p:Page,text:string)=>{cache!.results.set(p.id,text);setOcrResume({done:cache!.results.size,total:selected.length});progress()};
   setOcrResume({done:cache.results.size,total:selected.length});progress();
   try{
    if(pending.every(p=>!p.crop&&!p.overlays.length&&p.source)){
     const groups=new Map<string,{source:Source;rotation:number;indices:Map<number,Page[]>}>();
     for(const p of pending){const source=p.source!,k=source.id+':'+p.rotation,g=groups.get(k)??{source,rotation:p.rotation,indices:new Map<number,Page[]>()};g.indices.set(p.index,[...(g.indices.get(p.index)??[]),p]);groups.set(k,g)}
     for(const g of groups.values()){const selectedIndices=[...g.indices.keys()];await ocrPdfText(g.source.doc,{pages:selectedIndices,rotationByPage:Object.fromEntries(selectedIndices.map(i=>[i,g.rotation])),language:ocrLanguage,enhance:ocrEnhance,signal:controller.signal,onPage:(index,text)=>{for(const p of g.indices.get(index)??[])record(p,text)}})}
    }else{
     const size=localScanProfile().batchSize;
     for(let offset=0;offset<pending.length;offset+=size){if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');const chunk=pending.slice(offset,offset+size),bytes=await output(chunk);const doc=await openPdf(bytes,{signal:controller.signal});
      try{await ocrPdfText(doc,{language:ocrLanguage,enhance:ocrEnhance,signal:controller.signal,onPage:(i,text)=>record(chunk[i],text)})}finally{await doc.destroy()}
     }
    }
    if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
    if(cache.results.size!==selected.length)throw Error('OCR chưa hoàn tất. Tiếp tục cùng phạm vi.');
    save(selected.map(p=>cache!.results.get(p.id)??'').join('\n\n'),resultName('-ocr').replace(/\.pdf$/,'.txt'),'text/plain;charset=utf-8');ocrTextCache.current=null;setOcrResume(null);setNotice('Đã OCR '+selected.length+'/'+selected.length+' trang.')
   }catch(error){if(controller.signal.aborted){setNotice('Đã hủy OCR: giữ '+cache.results.size+'/'+selected.length+' trang. Nhấn xuất TXT để tiếp tục cùng phạm vi.');return}throw error}
  }
  else if(mode==='textout'){const {openPdf,extractPdfText}=await getRender();const doc=await openPdf(await output());try{const extracted=await extractPdfText(doc);if(textFormat==='docx'){const {createTextDocx}=await import('./pdf-docx');save(createTextDocx(extracted),resultName().replace(/\.pdf$/,'.docx'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document')}else save(extracted,resultName().replace(/\.pdf$/,'.txt'),'text/plain;charset=utf-8')}finally{await doc.destroy()}}
  else if((mode==='compress'&&compression==='scan')||(mode==='images'&&scanFinish!=='none')){if(pages.length>100)throw new Error('Làm rõ bản scan tối đa 100 trang mỗi lượt. Hãy tách PDF trước.');if(!window.confirm('Tạo bản PDF dạng ảnh đã xử lý? Chữ có thể chọn, liên kết, biểu mẫu và chữ ký số sẽ không được giữ. Nét mờ có thể mất, nhất là chế độ đen trắng. Kiểm tra bản xem trước trước khi tải.'))return;const controller=new AbortController();ocrAbort.current=controller;const {compressPdfRaster}=await getRender();const r=await compressPdfRaster(await output(),{scale:2.25,quality:.95,enhance:scanFinish==='none'?'contrast':scanFinish,signal:controller.signal,onProgress:(done,total)=>setBusy('Làm rõ scan: '+done+'/'+total+' trang…')});if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');save(r.bytes,resultName('-scan-ro'));setNotice('Đã tạo bản scan dạng ảnh. Kiểm tra nét chữ trước khi tải.');return}
  else if(mode==='compress'){let r;if(compression==='structure'){const {optimizePdfStructure}=await import('./pdf-optimize');r=await optimizePdfStructure(await output())}else{const {compressPdfRaster}=await getRender();const controller=new AbortController();ocrAbort.current=controller;r=await compressPdfRaster(await output(),{...(compression==='high'?{scale:1,quality:.55}:compression==='low'?{scale:1.6,quality:.82}:{scale:1.25,quality:.72}),signal:controller.signal,onProgress:(done,total)=>setBusy('Nén ảnh: '+done+'/'+total+' trang…')})}save(r.bytes,resultName('-nen'));setNotice('Dung lượng: '+fmt(r.originalBytes)+' → '+fmt(r.outputBytes)+(r.smaller?'':' (không giảm dung lượng)'));return}
  else if(mode==='numbers'){const {addPageNumbers}=await getEngine();save(await addPageNumbers(await output(),{start:numberStart,position:numberPosition,fontBytes:await getFont()}),resultName('-so-trang'))}
  else if(mode==='watermark'){if(!stamp.trim())throw new Error('Nhập nội dung dấu chìm.');const {addWatermark}=await getEngine();save(await addWatermark(await output(),{text:stamp,fontBytes:await getFont()}),resultName('-watermark'))}
  else save(await output(),resultName('-hepi'))
  setNotice(mode==='textout'||mode==='ocr'&&ocrOutput==='txt'?'Đã tạo tệp tải xuống.':'Đã tạo bản xem trước.')
 },previewKey)}
 const toolButtons:{id:Tool;icon:string;label:string}[]=[{id:'pointer',icon:'pointer',label:'Chọn / cuộn'},{id:'text',icon:'text',label:'Thêm chữ'},{id:'highlight',icon:'highlight',label:'Tô sáng'},{id:'ink',icon:'pen',label:'Vẽ tự do'},{id:'signature',icon:'signature',label:'Ký tên'},{id:'rect',icon:'square',label:'Khung'},{id:'cover',icon:'cover',label:'Che thủ công'},{id:'image',icon:'image',label:'Thêm ảnh'}]
 const sourceCount=new Set(pages.map(p=>p.source?.id).filter(Boolean)).size;const thumbLimit=40,thumbStart=Math.floor(currentIndex/thumbLimit)*thumbLimit,visiblePages=pages.slice(thumbStart,thumbStart+thumbLimit);
 function jumpPage(value:string){const i=Number(value)-1;if(!Number.isInteger(i)||i<0||i>=pages.length){setErr('Số trang không hợp lệ.');return}setSnap(s=>({...s,selected:pages[i].id}));setJump('');setErr('')}
 const baseWidth=current?Math.max(120,stageWidth-24):0;const fitPageWidth=current?Math.max(80,Math.min(baseWidth,(stageHeight-24)*current.width/current.height)):0;const displayWidth=current?(fit==='page'?fitPageWidth:fit==='width'?baseWidth:baseWidth*zoom/100):0;const currentZoom=baseWidth?Math.round(displayWidth/baseWidth*100):100;function changeZoom(step:number){setZoom(Math.max(25,Math.min(250,currentZoom+step)));setFit('manual')}
 const layerControls=tool==='pointer'&&selectedLayer&&<div className="selected-layer"><div className="context-title"><h3>Chú thích đã chọn</h3><HelpTip title="Di chuyển chú thích">{isRegion(selectedLayer)?'Kéo vùng che/khung để di chuyển. Kéo góc xanh hoặc dùng phím mũi tên để đổi kích thước.':'Kéo chú thích trên trang để di chuyển.'}</HelpTip></div>{selectedLayer.kind==='cover'&&<div className="cover-colors"><span>Màu vùng che</span><Btn active={selectedLayer.color==='#000000'} onClick={()=>changeCoverColor('#000000')}>Đen</Btn><Btn active={selectedLayer.color!=='#000000'} onClick={()=>changeCoverColor('#ffffff')}>Trắng</Btn></div>}{selectedLayer.kind==='text'&&<><label>Nội dung<textarea rows={3} value={editAnnotationText} onChange={e=>setEditAnnotationText(e.target.value)}/></label><Btn onClick={updateSelectedText} disabled={!editAnnotationText.trim()}>Cập nhật chữ</Btn></>}<Btn icon="trash" onClick={deleteSelected}>Xóa chú thích</Btn></div>
 const manualColorControls=<div className="cover-colors"><span>Màu che</span><Btn active={coverColor==='#000000'} onClick={()=>setCoverColor('#000000')}>Đen</Btn><Btn active={coverColor==='#ffffff'} onClick={()=>setCoverColor('#ffffff')}>Trắng</Btn></div>
  const manualPhonePanel=<div className="phone-manual"><h3>Che thủ công</h3>{manualColorControls}<Btn icon="cover" onClick={manualCover} disabled={!!busy}>Vẽ vùng che trên trang</Btn>{layerControls}</div>
 const autoPhoneOptions=<>
 
 <div className="cover-colors"><span>Màu che kết quả dò</span><Btn active={coverColor==='#000000'&&activePhoneHits.every(h=>!linkedMask(h)||linkedMask(h)?.color==='#000000')} disabled={!!busy} onClick={()=>changeDetectedColor('#000000')}>Đen</Btn><Btn active={coverColor==='#ffffff'&&activePhoneHits.every(h=>!linkedMask(h)||linkedMask(h)?.color==='#ffffff')} disabled={!!busy} onClick={()=>changeDetectedColor('#ffffff')}>Trắng</Btn><HelpTip title="Đổi màu">Đổi màu các vùng che đã tạo từ kết quả dò mà không dò lại; các vùng che vẽ thủ công không đổi.</HelpTip></div>
 <fieldset className="sensitive-fields" disabled={!!busy}><legend>Loại thông tin <HelpTip title="Phạm vi dò">Mã số thuế và địa chỉ chỉ dò khi có nhãn phù hợp. Cụm chữ tùy chọn tìm đúng cụm, không phân biệt hoa/thường nhưng có phân biệt dấu. Không nhập thông tin không cần thiết.</HelpTip></legend>{SENSITIVE_FIELDS.map(f=><label className="check-option" key={f.id}><input type="checkbox" checked={sensitiveFields.includes(f.id)} onChange={e=>setSensitiveFields(old=>e.target.checked?[...old,f.id]:old.filter(x=>x!==f.id))}/><span>{f.label}</span></label>)}</fieldset>
 {sensitiveFields.includes('custom')&&<label>Cụm chữ cần che<textarea value={customSensitive} onChange={e=>setCustomSensitive(e.target.value)} rows={3} maxLength={1932} placeholder="Mỗi dòng một cụm chữ" disabled={!!busy}/><span className="hint">Tối đa 12 cụm; phân biệt dấu.</span></label>}
 <p className="hint">Tự dò toàn bộ {pages.length} trang: đọc lớp chữ, nhận dạng vùng ảnh và gộp kết quả. Nếu gián đoạn, bấm tiếp tục để dò phần còn lại.</p>
 <Btn icon="shield" primary disabled={!!busy||!sensitiveFields.length||(sensitiveFields.includes('custom')&&!customSensitive.trim())} onClick={()=>void scanPhones()}>{scannedPageCount===pages.length?'Dò lại toàn bộ':scannedPageCount>0?'Tiếp tục dò thông tin':'Dò thông tin'}</Btn>
 </>;
 const autoPhoneResults=phoneScanned&&<section className="phone-results" aria-label="Các vùng tìm được"><div className="phone-results-heading"><strong>{activePhoneHits.length} vùng • {activePhoneHits.filter(isApplied).length} đã che</strong><HelpTip title="Rà vùng dò được">Viền vàng là vùng chưa che. Tọa độ nét chữ gần đúng, có thể che thêm ký tự lân cận. Đổi loại thông tin hoặc xoay trang cần dò lại.</HelpTip></div><p className="hint phone-review-summary">Dò {scannedPageCount}/{pages.length} trang · Viền vàng chưa che.</p><p className="warning phone-review-summary">Dò tự động có thể bỏ sót.</p><div className="phone-review-actions" role="group" aria-label="Thao tác vùng che">
 {activePhoneHits.some(h=>!isApplied(h))&&<Btn icon="check" disabled={!!busy} onClick={()=>{if(window.confirm('Bạn đã xem lại các vùng được tìm thấy và muốn thêm vùng che cho tất cả?'))applyHits(activePhoneHits)}}>Che tất cả vùng tìm được</Btn>}
 {continueSecureButton??(coverCount>0&&<Btn primary icon="shield" disabled={!!busy} onClick={()=>void exportSecure()}>Xuất PDF đã che</Btn>)}
 <Btn icon={secureJob?'layers':'undo'} disabled={!!busy} onClick={()=>changePrivacyTab('stage')}>{secureJob?'Tiến trình & tệp tải':'Khôi phục tiến trình xuất'}</Btn>
 </div>
 {activePhoneHits.length>0&&<div className="phone-review-list" role="region" aria-label="Danh sách vùng tìm được" tabIndex={0}>
 {activePhoneHits.slice(0,phoneLimit).map(h=>{const p=pages.findIndex(p=>p.id===h.pageId)+1,applied=isApplied(h);return <div className="phone-hit" key={h.id}><button className="phone-hit-view" onClick={()=>viewHit(h)} disabled={!!busy}><span>{SENSITIVE_FIELDS.find(f=>f.id===h.field)?.label||'Thông tin'} · {h.label}</span><small>Trang {p} · {applied?'Đã che':linkedMask(h)?'Cần rà lại':h.source==='ocr'?'OCR':'Văn bản'}</small></button><Btn icon={applied?'check':'plus'} label={applied?'Đã che':'Che vùng này'} disabled={applied||!!busy} onClick={()=>applyHits([h])}/><Btn icon="trash" label="Bỏ vùng này" disabled={!!busy} onClick={()=>removeHit(h)}/></div>})}
 {activePhoneHits.length>phoneLimit&&<Btn onClick={()=>setPhoneLimit(n=>n+50)}>Xem thêm {Math.min(50,activePhoneHits.length-phoneLimit)} vùng</Btn>}</div>}{phoneWarnings.filter(w=>!w.startsWith('Chỉ dò các mẫu')&&!w.startsWith('Mã số thuế chỉ dò')&&!w.startsWith('Địa chỉ chỉ dò')&&!w.startsWith('Vùng che từ lớp chữ')).map((w,i)=><p key={i} className="warning">{w}</p>)}
 </section>;
 const selectedInfo=tools.find(t=>t.id===mode)!;
 const editorTools=toolGroups.find(g=>g.id===groupForMode(mode))!.items.filter(()=>groupForMode(mode)!=='secure').map(id=>{const t=tools.find(t=>t.id===id)!;return <Btn key={id} icon={t.icon} active={id===mode||(id==='organize'&&mode==='merge')} disabled={!!busy} onClick={()=>switchEditorTool(id)}>{id==='edit'?'Chỉnh sửa':id==='merge'?'Thêm PDF':id==='organize'?'Sắp xếp':id==='images'?'Thêm ảnh':id==='search'?'Tìm kiếm':t.title}</Btn>});

 if(groupForMode(mode)==='pages')editorTools.push(<Btn key="advanced-pages" icon="grid" disabled={!!busy} onClick={()=>void openUtilityCurrent('pages')}>Trang nâng cao</Btn>);
 if(groupForMode(mode)==='advanced')editorTools.push(<Btn key="advanced-documents" icon="file" disabled={!!busy} onClick={()=>void openUtilityCurrent('documents')}>Tài liệu & dữ liệu</Btn>);
 const modeHelp:Partial<Record<Mode,{title:string;body:string}>>={
 edit:{title:'Chú thích PDF',body:'Thêm lớp chữ, ảnh, nét vẽ hoặc chữ ký lên trang. Không thay thế trực tiếp văn bản gốc. Chọn một chú thích để sửa, di chuyển hoặc xóa.'},
 crop:{title:'Cắt lề',body:'Kéo cạnh/góc khung xanh hoặc nhập %. Kéo giữa để di chuyển khung. Cắt trước khi thêm chú thích trên trang đó; cắt không xóa nội dung nhạy cảm.'},
 search:{title:'Tìm kiếm PDF',body:'Tìm lớp văn bản có sẵn, có thể bỏ qua dấu tiếng Việt. Với bản scan, dùng OCR; vùng che trực quan không xóa chữ gốc cho tới khi xuất an toàn.'},
 workflow:{title:'Quy trình nhanh',body:'Thiết lập các bước, sau đó xem lại thứ tự trước khi xuất. Mẫu lưu lựa chọn và số trên thiết bị, không lưu PDF hoặc nội dung dấu chìm.'},
 organize:{title:'Sắp xếp trang',body:'Chọn hoặc kéo trang ở cột Trang. Dùng Chọn nhiều để thay đổi nhiều trang. Dò trang trống chỉ gợi ý, không tự xóa.'},
 merge:{title:'Gộp PDF',body:'Thêm PDF vào danh sách Trang; kéo để đổi thứ tự. Tệp gốc không thay đổi.'},
 split:{title:'Tách PDF',body:'Chọn khoảng trang hoặc chia các phần 25–100 trang. Sau khi tải mỗi phần, có thể mở lại để xử lý rồi gộp. Tách/ghép cần đủ RAM.'},
 images:{title:'Ảnh sang PDF',body:'Tăng tương phản cho ảnh chụp thiếu sáng. Với nét viết tay hãy thử Xám để giữ nét. Xem trước kết quả; ảnh gốc không đổi.'},
 toimage:{title:'PDF sang ảnh',body:'Chọn PNG hoặc JPG và khoảng trang. Xử lý theo đoạn, giữ tiến trình và tải toàn bộ ảnh dưới dạng ZIP.'},
 textout:{title:'Trích xuất văn bản',body:'DOCX có văn bản chỉnh sửa được, không giữ bố cục, ảnh hoặc bảng gốc. Bản scan cần OCR.'},
 ocr:{title:'Nhận dạng chữ',body:'OCR chạy trên thiết bị; lần đầu tải bộ nhận dạng. Tăng tương phản chỉ tác động ảnh tạm và có thể làm mất chữ quá nhạt. Chữ viết tay không được bảo đảm.'},
 compress:{title:'Nén PDF',body:'Giữ chữ chỉ tối ưu cấu trúc, không giảm chất lượng ảnh; dung lượng có thể không giảm. Chuyển ảnh có thể làm dung lượng tăng.'},
 watermark:{title:'Dấu chìm',body:'Thêm dấu chữ trên tài liệu.'}
 };
 const chooseTool=(id:Tool)=>{setTool(id);setErr('');if(id!=='pointer')setSelectedAnnotation('');if(id==='image'&&!pendingImage)imageRef.current?.click()};
 const editTabs=[{id:'text',name:'Chữ'},{id:'mark',name:'Đánh dấu'},{id:'media',name:'Ảnh & ký'}] as const;
 const privacyTabs=[{id:'manual',name:'Thủ công'},{id:'detect',name:'Dò',badge:activePhoneHits.filter(h=>!isApplied(h)).length}] as const;
 function changeEditTab(next:EditTab){setEditTab(next);setTool('pointer');setSelectedAnnotation('')}
 function changePrivacyTab(next:PrivacyTab){setPrivacyTab(next);setTool('pointer');setSelectedAnnotation('')}
 const visibleToolButtons=toolButtons.filter(t=>t.id!=='pointer'&&t.id!=='cover'&&annotationTab(t.id)===editTab);
 const privacyStatus=<div className="privacy-context-status"><span>{coverCount} vùng che · {activePhoneHits.filter(h=>!isApplied(h)).length} chưa rà</span>{secureJob&&<span>{verifiedChunks.length}/{secureJob.ranges.length} đoạn</span>}{phoneScanned&&<span>{scannedPageCount}/{pages.length} trang đã dò</span>}</div>;

 if(utility)return <React.Suspense fallback={<div className="preview-loading" role="status">Đang mở công cụ…</div>}>{utility==='pages'?<PageUtilities initialFile={utilitySource??undefined} onContinue={adoptResult} onClose={()=>{setUtility(null);setUtilitySource(null)}}/>:<DocumentUtilities initialFile={utilitySource??undefined} onContinue={adoptResult} onClose={()=>{setUtility(null);setUtilitySource(null)}}/>}</React.Suspense>;
 if(largeEntry)return <React.Suspense fallback={<div className="preview-loading">Đang mở xử lý theo đoạn…</div>}><LargePdfWorkflow onClose={()=>setLargeEntry(null)} initialKind={largeEntry.kind} draft={largeEntry.draft} returnToDraft={largeEntry.returnToDraft} onContinuePdf={adoptResult}/></React.Suspense>;
 if(batchOpen)return <React.Suspense fallback={<div className="preview-loading">Đang mở xử lý nhiều PDF…</div>}><BatchWorkflow onClose={()=>setBatchOpen(false)}/></React.Suspense>;
 return <div className={'app '+(pages.length||workspaceMode?'editor-app':'home-app')+(workspaceMode?' advanced-workspace':'')+(workspaceMode&&drag?' workspace-file-drag':'')} onDragOver={e=>{if((workspaceMode||pages.length>0)&&Array.from(e.dataTransfer.types).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect=busy?'none':'copy';if(!busy)setDrag(true)}}} onDragLeave={e=>{if((workspaceMode||pages.length>0)&&!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))setDrag(false)}} onDrop={e=>{if((workspaceMode||pages.length>0)&&e.dataTransfer.files.length){e.preventDefault();setDrag(false);if(!busy)void loadFiles(Array.from(e.dataTransfer.files),pages.length>0,pages.length?mode:'edit')}}}>
 <input hidden ref={fileRef} type="file" accept=".pdf,application/pdf" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length){const target=pendingEntry.current?.mode??mode;setMode(target);void loadFiles(files,false,target)}}}/>
 <input hidden ref={appendRef} type="file" accept=".pdf,application/pdf" multiple onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';void loadFiles(files,pages.length>0,pages.length?mode:'edit')}}/>
 <input hidden ref={appendImageRef} type="file" accept="image/png,image/jpeg" multiple onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(pages.length)void loadFiles(files,true,'images',true)}}/>
 <input hidden ref={imageRef} type="file" accept="image/png,image/jpeg" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(f.type!=='image/png'&&f.type!=='image/jpeg'){setErr('Chỉ dùng ảnh PNG hoặc JPG.');return}setPendingImage({data:new Uint8Array(await f.arrayBuffer()),mime:f.type});setTool('image');setNotice('Chạm vào trang để đặt ảnh.')}}/>
 <header className="topbar"><button className="brand-button" onClick={goHome} aria-label="Về trang chủ Hepi PDF" disabled={!!busy}><Brand/></button>{pages.length?<div className="document-name"><Icon name="file" size={18}/><span>{name}</span><small>{pages.length} trang</small></div>:<span className="header-privacy"><Icon name="shield" size={18}/> Xử lý trực tiếp trên thiết bị</span>}<div className="header-actions"><button type="button" className="btn pdf-workspace-shortcut" title="Không gian PDF" aria-label="Không gian PDF" disabled={!!busy} onClick={openWorkspace}><Icon name="grid"/><span>Không gian PDF</span></button><Btn icon={dark?'sun':'moon'} label={dark?'Giao diện sáng':'Giao diện tối'} onClick={()=>setDark(x=>!x)}/>{workspaceMode&&coverCount>0&&<span className="secure-export-indicator" title="PDF dạng ảnh, chữ không thể tìm kiếm."><Icon name="shield" size={16}/>PDF an toàn</span>}{pages.length>0&&<Btn icon="download" primary disabled={!!busy} onClick={()=>void (workspaceMode?exportWorkspaceDraft():exportOutput())}>{workspaceMode||coverCount||!['textout','toimage','ocr'].includes(mode)?'Xuất PDF':mode==='ocr'&&ocrOutput==='searchable'?'Xuất PDF':'Xuất tệp'}</Btn>}</div></header>
 {err&&<div role="alert" className="error-banner"><span>{err}</span><Btn icon="close" label="Đóng thông báo lỗi" onClick={()=>setErr('')}/></div>}
 {notice&&<div className={'toast'+(panel?' toast-over-drawer':'')} role="status"><Icon name="check"/>{notice}</div>}
 {busy&&!secureExportView&&!directExportVisible&&<div className="busy" role="status"><span className="busy-line"/>{busy}{ocrAbort.current&&<Btn onClick={()=>ocrAbort.current?.abort()} label={secureRunning.current&&secureJob?'Tạm dừng xuất theo đoạn':mode==='ocr'?'Hủy OCR':'Hủy thao tác'}>{secureRunning.current&&secureJob?'Tạm dừng':'Hủy'}</Btn>}</div>}
 {!pages.length&&!workspaceMode?<main className="home" onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);if(e.dataTransfer.files.length){const files=Array.from(e.dataTransfer.files);pendingEntry.current=workspaceEntryPlan('edit',true);pendingSensitiveField.current=undefined;setMode('edit');void loadFiles(files,false,'edit')}}}>
 <section className="home-hero"><div className="hero-copy"><h1>Tài liệu của bạn.<br/><span>Công cụ của bạn.</span></h1><p>Mở, chỉnh sửa và chuyển đổi PDF ngay trên thiết bị.</p><button className={'upload-zone '+(drag?'drag':'')} onClick={()=>pick('edit',undefined,true)} disabled={!!busy}><span className="upload-icon"><Icon name="upload" size={26}/></span><span><strong>Mở tệp PDF</strong><small>Chọn một hoặc nhiều PDF, hoặc kéo thả tại đây</small></span><Icon name="right"/></button><button className="demo-link" onClick={()=>void sample()} disabled={!!busy}>Thử với tài liệu mẫu <Icon name="right" size={16}/></button></div><div className="hero-visual" aria-hidden="true"><div className="visual-sheet back-sheet"/><div className="visual-sheet front-sheet"><div className="visual-brand"><Brand/></div><h2>Workspace<br/>notes.</h2><div className="visual-rule"/><div className="visual-rule short"/><div className="visual-highlight"/><div className="visual-lines"/><div className="visual-sign"><Icon name="signature" size={70}/></div></div><div className="visual-tool"><Icon name="pen" size={23}/></div></div></section>
 <section className="tool-section" aria-labelledby="tool-heading">
 <div className="section-heading"><h2 id="tool-heading">Công cụ PDF</h2><HelpTip title="Công cụ PDF">Chọn nhóm, rồi chọn thao tác. Mọi lối tắt mở cùng bản thảo đầy đủ công cụ. Xử lý hàng loạt và hồ sơ rất lớn có không gian riêng.</HelpTip></div>
 <ContextTabs id="home-groups" label="Nhóm công cụ PDF" tabs={toolGroups} value={homeGroup} onChange={setHomeGroup} disabled={!!busy}/>
 <div className="tool-group tool-group-panel" id="home-groups-panel" role="tabpanel" aria-labelledby={'home-groups-tab-'+homeGroup}><div className="tool-grid">
 {homeGroup==='secure'?sensitiveCards.map(card=><ToolTile key={card.id} title={card.title} description={card.description} icon="shield" disabled={!!busy} onClick={()=>pick('phone',card.id)}/>):toolGroups.find(g=>g.id===homeGroup)!.items.map(id=>tools.find(t=>t.id===id)!).map(t=><ToolTile key={t.id} title={t.title} description={t.description} icon={t.icon} disabled={!!busy} onClick={()=>pick(t.id)}/>)}
 {homeGroup==='pages'&&<ToolTile title="Trang nâng cao" description="Mở PDF và vào công cụ trang nâng cao trong bản thảo." icon="grid" disabled={!!busy} onClick={()=>pick('organize',undefined,false,'pages')}/>}
 {homeGroup==='advanced'&&<><ToolTile title="Xử lý hàng loạt" description="Áp dụng cùng thao tác cho nhiều PDF riêng biệt, xuất ZIP." icon="layers" disabled={!!busy} onClick={()=>setBatchOpen(true)}/><ToolTile title="Tài liệu & dữ liệu" description="Mở PDF và vào tiện ích tài liệu trong bản thảo." icon="file" disabled={!!busy} onClick={()=>pick('workflow',undefined,false,'documents')}/><ToolTile title="Tiến trình & PDF lớn" description="Mở tài liệu lớn theo đoạn hoặc khôi phục tiến trình đã lưu, không giữ toàn bộ nguồn trong editor." icon="layers" disabled={!!busy} onClick={()=>setLargeEntry({})}/></>}
 </div></div></section>
 <footer className="home-footer"><HelpTip title="Quyền riêng tư">PDF được xử lý trong trình duyệt. Tệp chỉ tồn tại trong phiên làm việc; đóng hoặc tải lại trang sẽ mất bản thảo chưa xuất.</HelpTip><span>Dữ liệu trên thiết bị</span></footer>
 </main>:!pages.length?<><nav className="editor-top empty-toolbar"><strong>Chỉnh sửa PDF</strong><span>Không gian PDF</span></nav><div className="workspace empty-workspace"><aside className="page-sidebar"><div className="pane-heading"><h2>Trang</h2></div><button className="workspace-import" onClick={addPdf} disabled={!!busy}><Icon name="plus"/><strong>Thêm PDF</strong><small>Chọn hoặc kéo thả PDF vào đây</small></button></aside><main className="document-workspace empty-document"><div className="empty-import"><Icon name="file" size={48}/><h2>Mở tài liệu PDF</h2><Btn icon="plus" primary onClick={addPdf} disabled={!!busy}>Chọn một hoặc nhiều PDF</Btn><span>Kéo PDF vào khu vực Trang để thêm.</span><div className="mobile-workspace-note"><small>Tệp lớn có thể vượt bộ nhớ của trình chỉnh sửa. Dùng xử lý theo đoạn cho PDF gốc để giảm tải.</small><Btn icon="layers" onClick={()=>setLargeEntry({returnToDraft:true})} disabled={!!busy}>Tiến trình & PDF lớn</Btn></div>{drag&&<strong>Thả tệp PDF tại đây</strong>}</div></main><aside className="tools-sidebar"><div className="pane-heading"><h2>Công cụ</h2></div></aside></div></>:<>
 <nav className="editor-top editor-group-nav" aria-label="Công cụ bản thảo">
 <div className="editor-primary"><div className="editor-groups" role="group" aria-label="Nhóm thao tác">{toolGroups.map(g=><Btn key={g.id} icon={g.icon} active={groupForMode(mode)===g.id} disabled={!!busy} onClick={()=>switchEditorTool(g.id==='pages'?'organize':g.id==='convert'?'toimage':g.items[0])}>{g.name}</Btn>)}</div><div className="history"><Btn icon="undo" label="Hoàn tác (Ctrl+Z)" disabled={!undo.length||!!busy} onClick={undoAction}/><Btn icon="redo" label="Làm lại" disabled={!redo.length||!!busy} onClick={redoAction}/></div></div>
 <div className="editor-secondary" role="group" aria-label="Thao tác trong nhóm">{editorTools}{mode==='phone'&&<Btn icon="shield" active disabled={!!busy} onClick={()=>setPanel('tools')}>Che thông tin</Btn>}</div>
 <button className="editor-current" onClick={()=>setPanel('tools')} disabled={!!busy}><Icon name={selectedInfo.icon} size={16}/><span>{selectedInfo.title}</span><Icon name="right" size={14}/></button>

 </nav>
 <ResizableWorkspace advanced={workspaceMode}>{workspaceMode&&drag&&<div className="workspace-drop-indicator" role="status">Thả PDF để thêm trang vào bản thảo</div>}
 <aside className={'page-sidebar '+(panel==='pages'?'mobile-open ':'')+(selectMode?'selecting':'')}><div className="pane-heading"><h2>Trang <small>{pages.length}</small></h2><Btn icon="check" label={selectMode?'Thoát chọn nhiều trang':'Chọn nhiều trang'} active={selectMode} onClick={toggleSelectMode} disabled={!!busy}/><button className="mobile-close btn icon-only" aria-label="Đóng danh sách trang" onClick={()=>setPanel(null)}><Icon name="close"/></button></div>{mode==='crop'&&Object.values(cropMargins).some(Boolean)&&<p className="warning mobile-crop-hint page-crop-hint">Lề đang xem trước. Áp dụng hoặc đặt lại trước khi tách trang.</p>}<button className="rail-add-pdf btn" onClick={addPdf} disabled={!!busy}><Icon name="plus"/>Thêm PDF</button>{selectMode&&<div className="bulk-selector"><div className="bulk-heading"><strong>{bulkCount} đã chọn</strong><button onClick={()=>setSelectedIds(new Set())} disabled={!bulkCount||!!busy}>Bỏ chọn</button></div><div className="bulk-scope"><select aria-label="Chọn phạm vi nhiều trang" value={bulkScope} onChange={e=>{const scope=e.target.value as Scope;setBulkScope(scope);if(scope!=='range')selectBulk(scope)}} disabled={!!busy}>{scopeOptions.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select>{bulkScope!=='range'&&<Btn icon="check" label="Chọn phạm vi" disabled={!!busy} onClick={()=>selectBulk(bulkScope)}/>}</div>{bulkScope==='range'&&<div className="bulk-range"><input aria-label="Khoảng chọn nhiều trang" value={bulkRange} onChange={e=>setBulkRange(e.target.value)} placeholder="1, 3-5"/><Btn icon="check" label="Chọn theo khoảng" onClick={()=>selectBulk('range')} disabled={!!busy}/></div>}{blankWarnings.length>0&&<div className="blank-warnings" role="status">{blankWarnings.map((w,i)=><p key={i}>{w}</p>)}</div>}</div>}{pages.length>thumbLimit&&<form className="page-jump" onSubmit={e=>{e.preventDefault();jumpPage(jump)}}><input type="number" min={1} max={pages.length} placeholder={String(currentIndex+1)} aria-label="Đến trang" value={jump} onChange={e=>setJump(e.target.value)}/><Btn kind="submit" icon="right" label="Đến trang đã nhập"/></form>}<div className="page-list" onPointerDown={startPageMarquee} onPointerMove={movePageMarquee} onPointerUp={finishPageMarquee} onPointerCancel={e=>finishPageMarquee(e,true)}>{pageMarqueeBox&&<span aria-hidden="true" className="page-marquee" style={{left:pageMarqueeBox.left,top:pageMarqueeBox.top,width:pageMarqueeBox.right-pageMarqueeBox.left,height:pageMarqueeBox.bottom-pageMarqueeBox.top}}/>}{visiblePages.map((p,offset)=>{const i=offset+thumbStart;return <button key={p.id} data-page-id={p.id} className={'thumb '+(p.id===current.id?'selected ':'')+(dropTarget===p.id?'drop-target ':'')+(selectMode&&selectedIds.has(p.id)?'bulk-selected':'')} draggable={!busy&&!selectMode} onDragStart={e=>{draggedPage.current=p.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',p.id)}} onDragOver={e=>{if(draggedPage.current){e.preventDefault();e.dataTransfer.dropEffect='move';setDropTarget(p.id)}}} onDrop={e=>{if(e.dataTransfer.files.length)return;e.preventDefault();if(draggedPage.current)reorderPage(draggedPage.current,p.id);draggedPage.current=null;setDropTarget('')}} onDragEnd={()=>{draggedPage.current=null;setDropTarget('')}} title={p.source?p.source.name+' · Trang '+(p.index+1):undefined} aria-label={'Trang '+(i+1)} aria-current={p.id===current.id?'page':undefined} aria-pressed={selectMode?selectedIds.has(p.id):undefined} onClick={e=>selectThumbnail(p.id,e)}><div className="thumb-sheet" style={{aspectRatio:p.width+'/'+p.height}}><PageCanvas page={p} thumb/>{selectMode&&<span className={'thumb-check '+(selectedIds.has(p.id)?'checked':'')} aria-hidden="true">{selectedIds.has(p.id)&&<Icon name="check" size={15}/>}</span>}<span className="thumb-overlay-count">{p.overlays.length>0&&p.overlays.length}</span></div><span>{i+1}</span>{p.source&&sourceCount>1&&<span className="page-source-tag" title={p.source.name}>{p.source.name} · {p.index+1}</span>}{workspaceMode&&(p.rotation||p.crop||p.overlays.length)?<span className="page-draft-tags">{p.rotation?'Xoay '+p.rotation+'°':''}{p.crop?' · Cắt':''}{p.overlays.some(a=>a.kind==='cover')?' · Che':''}{p.overlays.some(a=>a.kind!=='cover')?' · Chú thích':''}</span>:null}</button>})}</div>{pages.length>thumbLimit&&<div className="thumb-paging"><Btn icon="left" label="Nhóm trang trước" disabled={!thumbStart} onClick={()=>jumpPage(String(Math.max(1,thumbStart-thumbLimit+1)))}/><small>{thumbStart+1}–{Math.min(thumbStart+thumbLimit,pages.length)} / {pages.length}</small><Btn icon="right" label="Nhóm trang sau" disabled={thumbStart+thumbLimit>=pages.length} onClick={()=>jumpPage(String(thumbStart+thumbLimit+1))}/></div>}<div className="page-order-actions"><div><Btn icon="up" label={selectMode?'Di chuyển trang đã chọn lên':'Di chuyển trang lên'} disabled={!!busy||!canMoveSelected(-1)} onClick={()=>moveSelected(-1)}>Lên</Btn><Btn icon="down" label={selectMode?'Di chuyển trang đã chọn xuống':'Di chuyển trang xuống'} disabled={!!busy||!canMoveSelected(1)} onClick={()=>moveSelected(1)}>Xuống</Btn></div><Btn icon="layers" disabled={!!busy||orderCount<2} onClick={reverseOrder}>{selectMode?'Đảo trang đã chọn':'Đảo thứ tự'}</Btn></div><div className="page-commands">{selectMode?<><Btn icon="rotate" label="Xoay trang đã chọn" disabled={!bulkCount||!!busy} onClick={()=>batchRotate(90)}/>{workspaceMode&&<Btn icon="rotate-left" label="Xoay trái trang đã chọn" disabled={!bulkCount||!!busy} onClick={()=>batchRotate(-90)}/>}<Btn icon="layers" label="Nhân đôi trang đã chọn" disabled={!bulkCount||!!busy||!canAddWorkspacePages(pages.length,bulkCount)} onClick={batchDuplicate}/><Btn icon="download" label="Tách trang đã chọn" disabled={!bulkCount||!!busy} onClick={()=>void batchExtract()}/><Btn icon="trash" label="Xóa trang đã chọn" disabled={!bulkCount||bulkCount===pages.length||!!busy} onClick={batchDelete}/></>:<><Btn icon="rotate" label="Xoay trang" disabled={!!busy} onClick={()=>rotatePage(90)}/>{workspaceMode&&<Btn icon="rotate-left" label="Xoay trang trái" disabled={!!busy} onClick={()=>rotatePage(-90)}/>}<Btn icon="trash" label="Xóa trang" disabled={pages.length===1||!!busy} onClick={deletePage}/><Btn icon="layers" label="Nhân đôi trang" disabled={!!busy||!canAddWorkspacePages(pages.length)} onClick={duplicatePage}/><Btn icon="plus" label="Chèn trang trắng" disabled={!!busy||!canAddWorkspacePages(pages.length)} onClick={blankPage}/></>}</div></aside>
 <main className="document-workspace"><div ref={stage} className="document-stage"><div className="page-wrap"><div ref={surface} className={'pdf-page '+(tool!=='pointer'?'drawing':'')} style={{width:displayWidth,aspectRatio:current.width+'/'+current.height,cursor:tool==='pointer'?'default':tool==='text'?'text':'crosshair'}} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{draw.current=null;setDraft(null)}}><PageCanvas page={current} quality={Math.max(1,currentZoom/100)}/>{current.overlays.some(a=>a.kind==='cover')&&<SecurePagePreview key={current.id} page={current} editing={!!draft||!!busy}/>}{[...current.overlays.filter(a=>a.kind!=='cover'),...current.overlays.filter(a=>a.kind==='cover')].map(a=><OverlayView key={a.id} a={draft?.id===a.id?draft:a} page={current}/>)}{draft&&!current.overlays.some(a=>a.id===draft.id)&&<OverlayView key="draft" a={draft} page={current}/>}
 {mode==='crop'&&(cropIncludesCurrent()||workspaceMode&&selectedIds.has(current.id))&&<CropPreview key={current.id+':'+current.rotation+':'+cropSignature(current.crop)} margins={cropMargins} onChange={setCropMargins} width={current.width} height={current.height} disabled={!!busy}/>}
 {mode==='search'&&validSearchHits.filter(h=>h.pageId===current.id).map(h=><div key={h.id} className={'search-match '+(h.id===searchSelected?'active':'')} aria-hidden="true" style={{left:h.x*100+'%',top:h.y*100+'%',width:h.width*100+'%',height:h.height*100+'%'}}/>)}
 {mode==='phone'&&activePhoneHits.filter(h=>h.pageId===current.id&&!isApplied(h)).map(h=><div key={h.id} className="phone-candidate-box" aria-hidden="true" style={{left:h.x*100+'%',top:h.y*100+'%',width:h.width*100+'%',height:h.height*100+'%'}}/>)}
 {tool==='pointer'&&current.overlays.map(a=>{const b=annotationBounds(draft?.id===a.id?draft:a,current);return <div key={a.id} role="button" tabIndex={0} aria-label={'Chọn chú thích '+(a.kind==='text'?a.text:'trên trang')} aria-pressed={a.id===selectedAnnotation} className={'overlay-hit '+(a.id===selectedAnnotation?'selected':'')} style={{left:b.x*100+'%',top:b.y*100+'%',width:b.width*100+'%',height:b.height*100+'%'}} onPointerDown={e=>beginLayerMove(e,a)} onPointerMove={moveLayer} onPointerUp={endLayerMove} onPointerCancel={()=>{moving.current=null;setDraft(null)}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectLayer(a)}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();patchPage(p=>({...p,overlays:p.overlays.filter(o=>o.id!==a.id)}));setSelectedAnnotation('')}}}/>})}{tool==='pointer'&&isRegion(selectedLayer)&&(()=>{const a=isRegion(draft)&&draft.id===selectedLayer.id?draft:selectedLayer;return <button className="resize-handle" aria-label="Đổi kích thước vùng đã chọn" title="Kéo để đổi chiều rộng và chiều cao" style={{left:(a.x+a.width)*100+'%',top:(a.y+a.height)*100+'%'}} onPointerDown={e=>beginLayerResize(e,selectedLayer)} onPointerMove={moveLayer} onPointerUp={endLayerMove} onPointerCancel={()=>{moving.current=null;setDraft(null)}} onKeyDown={e=>resizeByKeyboard(e,selectedLayer)}><span/></button>})()}</div></div></div>
 {mode==='search'&&validSearchHits.length>0&&<div className="search-navigation"><Btn icon="left" label="Kết quả trước" disabled={activeSearchIndex<=0} onClick={()=>navigateSearch(activeSearchIndex-1)}/><span>Kết quả {activeSearchIndex+1}/{validSearchHits.length}</span><Btn icon="right" label="Kết quả sau" disabled={activeSearchIndex>=validSearchHits.length-1} onClick={()=>navigateSearch(activeSearchIndex+1)}/><Btn icon="close" label="Xóa kết quả tìm" onClick={()=>{setSearchHits([]);setSearchDone(false);setSearchScan(null)}}/></div>}
 {mode==='crop'&&!panel&&(workspaceMode||coverCount>0)&&Object.values(cropMargins).some(Boolean)&&<div className="mobile-crop-actions"><Btn primary icon="check" disabled={!!busy} onClick={()=>commitDraftCrop()}>Áp dụng cắt lề</Btn><Btn disabled={!!busy} onClick={resetPendingCropMargins}>Đặt lại</Btn></div>}
 <div className="viewport-controls"><Btn icon="left" label="Trang trước" disabled={currentIndex===0} onClick={()=>setSnap(s=>({...s,selected:pages[currentIndex-1].id}))}/><span className="page-index">{currentIndex+1} / {pages.length}</span><Btn icon="right" label="Trang sau" disabled={currentIndex===pages.length-1} onClick={()=>setSnap(s=>({...s,selected:pages[currentIndex+1].id}))}/><span className="divider"/><Btn icon="minus" label="Thu nhỏ" disabled={currentZoom<=25} onClick={()=>changeZoom(-25)}/><span className="zoom-value">{fit==='page'?'Vừa trang':fit==='width'?'Vừa ngang':zoom+'%'}</span><Btn icon="plus" label="Phóng to" disabled={currentZoom>=250} onClick={()=>changeZoom(25)}/><Btn icon="fit" label="Vừa trang" active={fit==='page'} onClick={()=>setFit('page')}/><Btn icon="fit" label="Vừa chiều rộng" active={fit==='width'} onClick={()=>setFit('width')}/></div></main>
 <aside ref={toolSidebar} className={'tools-sidebar '+(panel==='tools'?'mobile-open':'')}><div className="pane-heading"><h2>{selectedInfo.title}</h2>{modeHelp[mode]&&<HelpTip title={modeHelp[mode]!.title}>{modeHelp[mode]!.body}</HelpTip>}<button className="mobile-close btn icon-only" aria-label="Đóng công cụ" onClick={()=>setPanel(null)}><Icon name="close"/></button></div>
 {groupForMode(mode)!=='secure'&&editorTools.length>1&&<div className="mobile-tool-switcher" role="group" aria-label="Thao tác trong nhóm">{editorTools}</div>}
 {(coverCount>0||!!secureJob||secureReviewRequired)&&['split','compress','toimage','textout','ocr','numbers','watermark','workflow','images'].includes(mode)?<div className="operation-panel"><p className="warning">Tài liệu có vùng che. Tạo PDF an toàn trước khi tách/chuyển đổi.</p>{continueSecureButton??<Btn primary icon="shield" disabled={!!busy} onClick={()=>void exportSecure('',true)}>Tạo PDF đã che</Btn>}<Btn icon="shield" onClick={()=>{setMode('phone');setTool('pointer');setPanel('tools')}}>Xem các vùng che</Btn></div>:mode==='edit'?<><div className="context-pointer"><Btn icon="pointer" active={tool==='pointer'} onClick={()=>chooseTool('pointer')}>Chọn / cuộn</Btn></div><ContextTabs id="edit-context" label="Nhóm chỉnh sửa" tabs={editTabs} value={editTab} onChange={changeEditTab} disabled={!!busy}/><div className="context-panel" id="edit-context-panel" role="tabpanel" aria-labelledby={'edit-context-tab-'+editTab}><div className="annotation-tools">{visibleToolButtons.map(t=><button key={t.id} className={'annotation-tool '+(tool===t.id?'selected':'')} aria-pressed={tool===t.id} onClick={()=>chooseTool(t.id)}><Icon name={t.icon}/><span>{t.label}</span></button>)}</div><div className="tool-options">{layerControls}{tool==='text'&&<><label>Nội dung chữ<textarea rows={3} placeholder="Nhập chữ để đặt trên PDF" value={text} onChange={e=>setText(e.target.value)}/></label><label>Cỡ chữ <input type="number" min={8} max={72} value={size} onChange={e=>setSize(Math.max(8,Math.min(72,+e.target.value)))}/></label></>}{['text','ink','signature','rect'].includes(tool)&&<label className="color-option">Màu <input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>}{['ink','signature'].includes(tool)&&<label>Nét vẽ <input type="range" min={1} max={10} value={stroke} onChange={e=>setStroke(+e.target.value)}/></label>}{tool==='image'&&<Btn icon="image" onClick={()=>imageRef.current?.click()}>Chọn ảnh khác</Btn>}{tool==='cover'&&<>{manualColorControls}<p className="warning">Vùng che sẽ được xử lý thành ảnh đục khi xuất PDF; tệp gốc không đổi.</p></>}{tool!=='pointer'&&<button className="btn primary mobile-apply" onClick={()=>setPanel(null)}>Đặt trên trang</button>}{tool!=='pointer'&&<HelpTip title="Đặt chú thích">{tool==='text'||tool==='image'?'Chạm vào vị trí cần đặt trên trang.':'Kéo trực tiếp trên trang để tạo chú thích.'}</HelpTip>}</div>{editTab==='mark'&&<button className="context-link" onClick={()=>{setMode('phone');setPrivacyTab('manual');setTool('pointer');setSelectedAnnotation('')}}>Che thông tin</button>}</div>{coverCount>0&&!workspaceMode&&<div className="secure-panel"><p className="hint">Có vùng che, Xuất PDF sẽ tự dùng chế độ an toàn.</p></div>}{current.overlays.length>0&&!selectedLayer&&<button className="remove-last" onClick={()=>patchPage(p=>({...p,overlays:p.overlays.slice(0,-1)}))}><Icon name="trash" size={17}/> Xóa chú thích cuối</button>}</>:mode==='phone'?<div className="operation-panel phone-panel">
 {privacyStatus}<ContextTabs id="privacy-context" label="Nhóm che thông tin" tabs={privacyTabs} value={privacyTab==='stage'?'detect':privacyTab} onChange={changePrivacyTab} disabled={!!busy}/><div className="context-panel privacy-context-panel" id="privacy-context-panel" role="tabpanel" aria-labelledby={'privacy-context-tab-'+(privacyTab==='stage'?'detect':privacyTab)}>{privacyTab==='manual'?manualPhonePanel:privacyTab==='detect'?<>{autoPhoneOptions}{autoPhoneResults}</>:stageControls}</div>
 {privacyTab==='manual'&&<div className="privacy-progress-link"><Btn icon={secureJob?'layers':'undo'} disabled={!!busy} onClick={()=>changePrivacyTab('stage')}>{secureJob?'Tiến trình & tệp tải':'Khôi phục tiến trình xuất'}</Btn></div>}{privacyTab==='detect'&&!phoneScanned&&<div className="privacy-progress-link"><Btn icon="undo" disabled={!!busy} onClick={()=>changePrivacyTab('stage')}>Khôi phục tiến trình xuất</Btn></div>}{privacyTab==='stage'&&<div className="privacy-progress-link"><Btn icon="left" disabled={!!busy} onClick={()=>changePrivacyTab('detect')}>Quay lại dò</Btn></div>}{!(privacyTab==='detect'&&phoneScanned)&&continueSecureButton}<p className="warning privacy-warning">Kiểm tra mọi trang trước khi xuất. Bản ảnh an toàn không giữ chữ có thể chọn, liên kết, biểu mẫu và chữ ký số. Tệp gốc không đổi.</p>

 </div>:mode==='search'?<div className="operation-panel search-panel"><form onSubmit={e=>{e.preventDefault();void searchText()}}><label>Chữ cần tìm<input value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} placeholder="Nhập từ hoặc cụm từ" disabled={!!busy}/></label><RangeShortcuts label="Trang tìm" value={searchRange} onChange={setSearchRange} count={pages.length} current={currentIndex} disabled={!!busy}/><label className="check-option"><input type="checkbox" checked={searchAccent} onChange={e=>setSearchAccent(e.target.checked)}/><span>Không phân biệt dấu tiếng Việt</span></label><Btn primary icon="text" kind="submit" disabled={!!busy||!searchQuery.trim()}>Tìm chữ</Btn></form>
 {searchDone&&<div className="search-results"><strong>{validSearchHits.length} kết quả</strong>{(searchCoverageStale||validSearchHits.length!==searchHits.length)&&<p className="hint">Trang, phạm vi hoặc từ khóa đã thay đổi; hãy tìm lại để cập nhật kết quả.</p>}{validSearchHits.slice(0,searchLimit).map(h=><button key={h.id} className={'search-result '+(h.id===searchSelected?'selected':'')} onClick={()=>navigateSearch(validSearchHits.indexOf(h),true)}><span>{h.label||searchQuery}</span><small>Trang {pages.findIndex(p=>p.id===h.pageId)+1}</small></button>)}{validSearchHits.length>searchLimit&&<Btn onClick={()=>setSearchLimit(n=>n+50)}>Xem thêm kết quả</Btn>}{searchWarnings.map((w,i)=><p key={i} className="hint">{w}</p>)}</div>}
 </div>
 :mode==='crop'?<div className="operation-panel crop-panel"><button className="btn primary mobile-apply" disabled={!!busy} onClick={()=>setPanel(null)}>Chỉnh khung trên trang</button>{Object.values(cropMargins).some(Boolean)&&<p className="warning mobile-crop-hint">Lề đang xem trước. Áp dụng hoặc đặt lại trước khi đổi công cụ.</p>}<label>Phạm vi<select value={cropScope} onChange={e=>setCropScope(e.target.value as Scope)}><option value="current">Trang hiện tại</option><option value="range">Chọn khoảng trang</option><option value="all">Tất cả trang</option><option value="odd">Trang lẻ</option><option value="even">Trang chẵn</option></select></label>{cropScope==='range'&&<label>Khoảng trang<input value={cropRange} onChange={e=>setCropRange(e.target.value)} placeholder="1, 3-5"/></label>}<div className="crop-margins">{([['top','Trên'],['bottom','Dưới'],['left','Trái'],['right','Phải']] as const).map(([side,label])=><label key={side}>{label} (%)<input type="number" min={0} max={maxCropMargin(cropMargins,side,cropLimits(current.width,current.height))} step={0.01} value={cropMargins[side]} disabled={!!busy} onChange={e=>changeCropMargin(side,+e.target.value)}/></label>)}</div><Btn disabled={!!busy} onClick={resetPendingCropMargins}>Đặt lại lề</Btn><p className="warning">Cắt chỉ ẩn lề, không xóa thông tin nhạy cảm.</p>{(workspaceMode||coverCount>0)?<><Btn primary icon="check" disabled={!!busy} onClick={()=>commitDraftCrop()}>Áp dụng cắt lề</Btn>{bulkCount>0&&<Btn icon="check" disabled={!!busy} onClick={()=>commitDraftCrop(pages.map((p,i)=>selectedIds.has(p.id)?i:-1).filter(i=>i>=0))}>Áp dụng cho {bulkCount} trang đã chọn</Btn>}{current.crop&&<Btn disabled={!!busy} onClick={resetDraftCrop}>Khôi phục lề trang hiện tại</Btn>}</>:<Btn primary icon="download" disabled={!!busy} onClick={()=>void exportOutput()}>Xuất PDF đã cắt lề</Btn>}</div>
 :mode==='workflow'?<div className="operation-panel workflow-panel">
 <ContextTabs id="workflow-context" label="Nhóm quy trình" tabs={[{id:'setup',name:'Thiết lập'},{id:'review',name:'Xem lại'}] as const} value={workflowTab} onChange={setWorkflowTab} disabled={!!busy}/><div className="context-panel workflow-context-panel" id="workflow-context-panel" role="tabpanel" aria-labelledby={'workflow-context-tab-'+workflowTab}>{workflowTab==='setup'?<>
 <div className="workflow-presets">{workflowPresets.map(p=><Btn key={p.name} onClick={()=>{setWorkflow({...p.config});setWorkflowText('NỘI BỘ')}} disabled={!!busy}>{p.name}</Btn>)}</div>
 <div className="workflow-steps">
 {([['rotate','Xoay trang'],['crop','Cắt lề'],['watermark','Dấu chìm'],['numbers','Đánh số trang'],['optimize','Tối ưu cấu trúc']] as const).map(([key,label])=><div className="workflow-step" key={key}><label className="check-option"><input type="checkbox" checked={workflow[key]} disabled={!!busy} onChange={e=>setWorkflowStep(key,e.target.checked)}/><span>{label}</span></label>
 {key==='rotate'&&workflow.rotate&&<label>Góc xoay<select value={workflow.angle} onChange={e=>setWorkflowStep('angle',+e.target.value as 90|180|270)}><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label>}
 {key==='crop'&&workflow.crop&&<label>Lề mỗi cạnh (%)<input type="number" min={0} max={45} value={workflow.margin} onChange={e=>setWorkflowStep('margin',Math.max(0,Math.min(45,+e.target.value||0)))}/><small>Cắt lề không xóa dữ liệu gốc.</small></label>}
 {key==='watermark'&&workflow.watermark&&<label>Nội dung<input value={workflowText} onChange={e=>setWorkflowText(e.target.value)}/></label>}
 {key==='numbers'&&workflow.numbers&&<label>Bắt đầu từ<input type="number" min={1} max={9999} value={workflow.numberStart} onChange={e=>setWorkflowStep('numberStart',Math.max(1,Math.min(9999,Math.round(+e.target.value)||1)))}/></label>}
 {key==='optimize'&&workflow.optimize&&<small>Giữ chữ, không đảm bảo giảm dung lượng.</small>}</div>)}</div>
 {(workflow.rotate||workflow.crop)&&<><label>Phạm vi xoay/cắt<select value={workflowScope} onChange={e=>setWorkflowScope(e.target.value as Scope)}>{scopeOptions.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>{workflowScope==='range'&&<label>Khoảng trang<input value={workflowRange} onChange={e=>setWorkflowRange(e.target.value)} placeholder="1, 3-5"/></label>}</>}
 <Btn icon="download" primary disabled={!workflowLabels.length||!!busy} onClick={()=>void executeWorkflow()}>Chạy quy trình</Btn></>:<><div className="workflow-review"><strong>Thứ tự thực hiện</strong>{workflowLabels.length?<ol>{workflowLabels.map((v,i)=><li key={i}>{v}</li>)}</ol>:<p className="hint">Chọn ít nhất một bước.</p>}{(workflow.rotate||workflow.crop)&&<small>Phạm vi xoay/cắt: {scopeOptions.find(o=>o.id===workflowScope)?.label}{workflowScope==='range'?' · '+workflowRange:''}</small>}<small>Dấu chìm và số trang: toàn bộ tài liệu. Không xóa dữ liệu riêng tư.</small></div>
 <div className="recipe-controls"><Btn icon="check" onClick={saveRecipe} disabled={!workflowLabels.length||!!busy}>Lưu mẫu</Btn>{savedRecipe&&<><Btn onClick={loadRecipe} disabled={!!busy}>Nạp mẫu</Btn><Btn icon="trash" label="Xóa mẫu đã lưu" disabled={!!busy} onClick={clearRecipe}/></>}</div>
 <Btn icon="download" primary disabled={!workflowLabels.length||!!busy} onClick={()=>void executeWorkflow()}>Chạy quy trình</Btn></>}</div>
 </div>:<div className="operation-panel">{mode==='split'&&<><OptionButtons label="Cách tách" value={splitMode} onChange={setSplitMode} disabled={!!busy} options={[{id:"range",label:"Chọn trang"},{id:"chunks",label:"Chia toàn bộ"}]}/>{splitMode==='range'?<RangeShortcuts label="Trang cần tách" value={range} onChange={setRange} count={pages.length} current={currentIndex} allValue={'1-'+pages.length} disabled={!!busy}/>:splitAutoAvailable?<p className="hint">Tự chia toàn bộ tài liệu thành nhiều PDF, giữ tiến trình và tải một ZIP. Số trang mỗi đoạn tự thích ứng với thiết bị.</p>:<><p className="hint">Tài liệu vượt ngân sách chia tự động của thiết bị. Có thể tách phạm vi hoặc từng phần an toàn.</p><label>Số trang mỗi đoạn<select value={chunkSize} onChange={e=>{setChunkSize(+e.target.value);setChunkIndex(0)}}><option value="25">25 trang</option><option value="50">50 trang</option><option value="100">100 trang</option></select></label><div className="chunk-navigation"><Btn icon="left" label="Đoạn trước" disabled={!safeChunk||!!busy} onClick={()=>setChunkIndex(safeChunk-1)}/><div><strong>Đoạn {safeChunk+1}/{chunkTotal}</strong><small>Trang {chunkStart+1}–{chunkEnd}</small></div><Btn icon="right" label="Đoạn sau" disabled={safeChunk>=chunkTotal-1||!!busy} onClick={()=>setChunkIndex(safeChunk+1)}/></div><div className="chunk-guide"><strong>Tệp vượt giới hạn tách tự động</strong><small>Chỉ xuất từng đoạn nhỏ theo nhu cầu để giữ an toàn bộ nhớ.</small></div></>}</>}{mode==='toimage'&&<><label>Định dạng<select value={imageFormat} onChange={e=>setImageFormat(e.target.value as 'png'|'jpeg')}><option value="png">PNG</option><option value="jpeg">JPG</option></select></label><RangeShortcuts label="Trang xuất ảnh" value={imageRange} onChange={setImageRange} count={pages.length} current={currentIndex} disabled={!!busy}/><p className="hint">Tự chia đoạn và lưu kết quả đã hoàn tất; tải toàn bộ ảnh dưới dạng ZIP.</p></>}{mode==='watermark'&&<label>Nội dung dấu chìm<input value={stamp} onChange={e=>setStamp(e.target.value)}/></label>}{mode==='textout'&&<><label>Định dạng<select value={textFormat} onChange={e=>setTextFormat(e.target.value as typeof textFormat)}><option value="txt">TXT</option><option value="docx">DOCX (văn bản)</option></select></label><p className="hint">DOCX không giữ bố cục, ảnh hoặc bảng.</p></>}{mode==='ocr'&&<><OptionButtons label="Kết quả OCR" value={ocrOutput} onChange={setOcrOutput} disabled={!!busy} options={[{id:"txt",label:"TXT"},{id:"searchable",label:"PDF tìm kiếm",disabled:hasPrivacyMasks}]}/>{hasPrivacyMasks&&<p className="warning">PDF tìm kiếm được bị tắt vì có vùng che/thông tin đang được dò. Tạo bản PDF đã che bằng công cụ riêng.</p>}<label>Ngôn ngữ<select value={ocrLanguage} onChange={e=>setOcrLanguage(e.target.value as typeof ocrLanguage)}><option value="eng+vie">Tiếng Việt + Anh</option><option value="vie">Tiếng Việt</option><option value="eng">Tiếng Anh</option></select></label><label>Ảnh chụp chữ in mờ<select value={ocrEnhance} onChange={e=>setOcrEnhance(e.target.value as typeof ocrEnhance)}><option value="none">Bản gốc</option><option value="contrast">Tăng tương phản</option><option value="grayscale">Thang xám</option><option value="binary">Đen trắng</option></select></label>{ocrEnhance!=='none'&&<small className="hint">Chữ quá nhạt hoặc viết tay có thể bị bỏ sót.</small>}<RangeShortcuts label="Trang cần OCR" value={ocrRange} onChange={setOcrRange} count={pages.length} current={currentIndex} limit={OCR_PAGE_LIMIT} disabled={!!busy}/><p className="hint">OCR theo lô nhỏ, tối đa 100 trang. Kiểm tra kết quả.</p>{ocrOutput==='txt'&&ocrResume&&ocrResume.done>0&&ocrResume.done<ocrResume.total&&<p className="hint">Đã giữ {ocrResume.done}/{ocrResume.total} trang; xuất TXT tiếp tục cùng phạm vi.</p>}{ocrOutput==='searchable'&&<p className="warning">Thêm lớp chữ; không xóa thông tin riêng tư. Tối đa 100 trang/lượt và 120 MB.</p>}</>}{mode==='numbers'&&<><label>Bắt đầu từ số<input type="number" min={1} max={9999} value={numberStart} onChange={e=>setNumberStart(Math.max(1,Math.min(9999,+e.target.value)))}/></label><label>Vị trí<select value={numberPosition} onChange={e=>setNumberPosition(e.target.value as typeof numberPosition)}><option value="bottom-center">Dưới, giữa</option><option value="bottom-right">Dưới, phải</option><option value="bottom-left">Dưới, trái</option><option value="top-center">Trên, giữa</option></select></label></>}{mode==='compress'&&<><OptionButtons label="Cách nén" value={compression} onChange={setCompression} disabled={!!busy} options={[{id:"structure",label:"Giữ chữ"},{id:"scan",label:"Làm rõ scan"},{id:"low",label:"Ảnh · nhẹ"},{id:"medium",label:"Ảnh · vừa"},{id:"high",label:"Ảnh · mạnh"}]}/>{compression==='structure'?<p className="hint">Giữ chữ; dung lượng có thể không giảm. Chữ ký số có thể mất hiệu lực.</p>:<p className="warning">Chuyển trang thành ảnh: mất chữ có thể chọn, liên kết, chữ ký số, mã hóa và biểu mẫu. Kích thước tệp có thể tăng.</p>}</>}{(mode==='images'||(mode==='compress'&&compression==='scan'))&&<><label>Làm rõ bản scan<select value={compression==='scan'&&mode==='compress'&&scanFinish==='none'?'contrast':scanFinish} onChange={e=>setScanFinish(e.target.value as typeof scanFinish)}>{mode==='images'&&<option value="none">Giữ ảnh gốc</option>}<option value="contrast">Tăng tương phản nền giấy</option><option value="grayscale">Xám, giữ nét nhẹ</option><option value="binary">Đen trắng (có thể mất nét mờ)</option></select></label><p className="hint">PDF dạng ảnh. Kiểm tra bản xem trước; tệp gốc không đổi.</p></>}{['merge','organize'].includes(mode)&&<div className="organize-actions"><ContextTabs id="organize-context" label="Nhóm sắp xếp" tabs={[{id:'rotate',name:'Trang & xoay'},{id:'blank',name:'Trang trống'}] as const} value={organizeTab} onChange={setOrganizeTab} disabled={!!busy}/><div className="context-panel organize-context-panel" id="organize-context-panel" role="tabpanel" aria-labelledby={'organize-context-tab-'+organizeTab}>{organizeTab==='rotate'?<>{!workspaceMode&&<><Btn icon="plus" onClick={addPdf}>Thêm PDF</Btn><Btn icon="plus" disabled={!!busy||!canAddWorkspacePages(pages.length)} onClick={blankPage}>Trang trắng</Btn><Btn icon="layers" disabled={!!busy||!canAddWorkspacePages(pages.length)} onClick={duplicatePage}>Nhân đôi trang này</Btn></>}<label>Xoay trang<select value={rotateScope} onChange={e=>setRotateScope(e.target.value as Scope)}><option value="current">Trang hiện tại</option><option value="range">Khoảng trang</option><option value="all">Tất cả trang</option><option value="odd">Trang lẻ</option><option value="even">Trang chẵn</option></select></label>{rotateScope==='range'&&<label>Khoảng trang<input value={rotateRange} onChange={e=>setRotateRange(e.target.value)} placeholder="1, 3-5"/></label>}<Btn icon="rotate" onClick={()=>rotateSelectedPages(90)}>Xoay 90°</Btn>{!workspaceMode&&<Btn icon="trash" disabled={pages.length===1} onClick={deletePage}>Xóa trang này</Btn>}</>:<div className="blank-tool"><h3>Dò trang trống</h3><RangeShortcuts label="Trang cần kiểm tra" value={blankRange} onChange={setBlankRange} count={pages.length} current={currentIndex} limit={500} disabled={!!busy}/><Btn icon="grid" disabled={!!busy} onClick={()=>void detectBlank()}>Dò và chọn trang</Btn><HelpTip title="Trang trống">Chỉ gợi ý, không tự xóa.</HelpTip></div>}</div></div>}{workspaceMode&&(isWorkspaceOutputMode(mode)||mode==='images')&&<><HelpTip title="Kết quả riêng">Xuất kết quả riêng, giữ nguyên bản thảo đang chỉnh sửa.</HelpTip><Btn primary icon="download" disabled={!!busy} onClick={()=>void exportOutput()}>{mode==='ocr'?(ocrOutput==='searchable'?'Tạo PDF tìm kiếm được':'Nhận dạng và tải TXT'):mode==='textout'?(textFormat==='docx'?'Tải DOCX':'Tải TXT'):mode==='split'?(splitMode==='chunks'?(splitAutoAvailable?'Chia toàn bộ PDF':'Xuất đoạn '+(safeChunk+1)+'/'+chunkTotal):'Tách PDF'):mode==='numbers'?'Tạo PDF đánh số':mode==='watermark'?'Tạo PDF dấu chìm':mode==='compress'?'Nén và xem trước':mode==='images'?'Tạo PDF từ ảnh':'Xuất ảnh'}</Btn></>}{!workspaceMode&&<Btn primary icon="download" disabled={!!busy} onClick={()=>void exportOutput()}>{mode==='ocr'?(ocrOutput==='searchable'?'Tạo PDF tìm kiếm được':'Nhận dạng và tải TXT'):mode==='textout'?(textFormat==='docx'?'Tải DOCX':'Tải TXT'):mode==='split'&&splitMode==='chunks'?(splitAutoAvailable?'Chia toàn bộ PDF':'Xuất đoạn '+(safeChunk+1)+'/'+chunkTotal):'Xuất tệp'}</Btn>}</div>}
 </aside></ResizableWorkspace>
 <nav className="mobile-bottom"><Btn icon="grid" active={panel==='pages'} onClick={()=>setPanel(panel==='pages'?null:'pages')}>Trang</Btn><Btn icon="edit" active={panel==='tools'} onClick={()=>setPanel(panel==='tools'?null:'tools')}>Công cụ</Btn><Btn icon="download" primary disabled={!!busy} onClick={()=>void (workspaceMode?exportWorkspaceDraft():exportOutput())}>{workspaceMode||coverCount||!['textout','toimage','ocr'].includes(mode)?'Xuất PDF':mode==='ocr'&&ocrOutput==='searchable'?'Xuất PDF':'Xuất tệp'}</Btn></nav>{panel&&<button className="drawer-backdrop" aria-label="Đóng bảng điều khiển" onClick={()=>setPanel(null)}/>}
 </>}{secureExportView&&!preview&&<ExportProgress working={!!busy} completed={!busy&&(secureFinalCurrent||streamedFinalCurrent)} title={busy?'Đang xuất PDF đã che':secureFinalCurrent||streamedFinalCurrent?'PDF đã chuẩn bị thành công':!pendingStage&&verifiedPageCount===pages.length?'Đã xác minh các phần PDF':'Tiến trình xuất PDF đã che'} status={busy||notice||(secureFinalCurrent?'PDF đã che sẵn sàng.':!secureJob?'Chưa bắt đầu xuất; kiểm tra lỗi hoặc khôi phục tiến trình đã lưu.':pendingStage?'Các đoạn đã lưu vẫn còn.':'Đã xác minh hết các phần. Ghép và tải một PDF hoặc tải từng phần.')} error={err} pages={securePageProgress} pagesLabel="Trang đã dựng" verified={secureJob?{done:verifiedPageCount,total:pages.length}:undefined} parts={busy&&/đang ghép (\d+)\/(\d+) đoạn/.test(busy)?{done:Number(busy.match(/đang ghép (\d+)\/(\d+) đoạn/)?.[1]),total:Number(busy.match(/đang ghép (\d+)\/(\d+) đoạn/)?.[2])}:(secureFinalCurrent||streamedFinalCurrent)&&secureJob?{done:secureJob.ranges.length,total:secureJob.ranges.length}:undefined} onPause={busy&&ocrAbort.current?()=>ocrAbort.current?.abort():undefined} onResume={!busy?(secureFinalCurrent?()=>{if(stageFinal&&ensureCurrentSecureReview()){downloadFile(stageFinal.bytes,stageFinal.filename);setNotice('Đã yêu cầu tải PDF đã che.')}}:secureJob&&stageOrderValid&&coverCount?(pendingStage?()=>void continueWholeSecure():()=>void finishSecureJob()):undefined):undefined} resumeLabel={secureFinalCurrent?'Tải lại PDF đã che':pendingStage?'Tiếp tục xuất':streamedFinalCurrent?'Tải lại PDF ghép':'Ghép và tải PDF'} closeLabel={!busy&&(secureFinalCurrent||streamedFinalCurrent)?'Đóng':!busy&&!!secureJob&&!pendingStage&&verifiedPageCount===pages.length?'Tải từng phần':'Quay lại'} onClose={()=>setSecureExportView(false)}/>} {directExportVisible&&busy&&!secureExportView&&!preview&&<ExportProgress working title="Đang xuất PDF" status={busy} pages={/^(OCR PDF:|OCR TXT:|Nén ảnh:|Làm rõ scan:|Đang tạo bản che:)/.test(busy)&&/\d+\/\d+/.test(busy)?{done:Number(busy.match(/(\d+)\/(\d+)/)?.[1]),total:Number(busy.match(/(\d+)\/(\d+)/)?.[2])}:undefined} onPause={ocrAbort.current?()=>ocrAbort.current?.abort():undefined}/>} {preview&&<React.Suspense fallback={<div className="preview-loading" role="dialog" aria-modal="true" aria-label="Đang chuẩn bị bản xem trước"><div><span>Đang chuẩn bị xem trước…</span><Btn onClick={()=>setPreview(null)}>Hủy</Btn></div></div>}><PdfExportPreview bytes={preview.bytes} filename={preview.filename} pageCount={preview.pageCount} initialPage={preview.initialPage} onDownload={downloadPreview} onContinue={preview===stageFinal&&secureFinalCurrent?()=>continueFromSecure():!coverCount&&!secureJob&&!secureReviewRequired&&preview!==stageFinal?()=>adoptResult(new Blob([new Uint8Array(preview.bytes)],{type:'application/pdf'}),preview.filename):undefined} continueLabel={preview===stageFinal?'Tiếp tục xử lý bản đã che':'Dùng PDF này để tiếp tục'} onClose={()=>setPreview(null)}/></React.Suspense>}
 </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
