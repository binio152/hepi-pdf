import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {ChevronLeft,ChevronRight,Download,X,FileCheck2,AlertTriangle,Minus,Plus,Maximize2} from 'lucide-react';
import './pdf-export-preview.css';

export type PdfExportPreviewProps={bytes:Uint8Array;filename:string;onDownload:()=>void;onClose:()=>void;onContinue?:()=>Promise<boolean>;continueLabel?:string;pageCount?:number;initialPage?:number};
const large=(size:number,count:number|null)=>size>120*1024*1024||(count!==null&&count>250);
function formatSize(n:number){const [unit,div]=n>=1024**2?['MiB',1024**2] as const:n>=1024?['KiB',1024] as const:['B',1] as const;return new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(n/div)+' '+unit}

/** Render only the actual completed output, not the original document.
 * openPdf copies bytes for the worker so the download retains its buffer. */
export function PdfExportPreview({bytes,filename,onDownload,onClose,onContinue,continueLabel='Dùng PDF này để tiếp tục',pageCount,initialPage=0}:PdfExportPreviewProps){
 const known=typeof pageCount==='number'&&Number.isSafeInteger(pageCount)&&pageCount>0?pageCount:null;
 const [allowed,setAllowed]=useState(false),[total,setTotal]=useState<number|null>(known),[doc,setDoc]=useState<PDFDocumentProxy|null>(null),[index,setIndex]=useState(0),[jump,setJump]=useState('1'),[opening,setOpening]=useState(false),[rendering,setRendering]=useState(false),[openError,setOpenError]=useState(''),[renderError,setRenderError]=useState(''),[retry,setRetry]=useState(0),[fit,setFit]=useState<'page'|'width'>('page'),[zoom,setZoom]=useState(100),[ratio,setRatio]=useState(1/Math.sqrt(2)),[area,setArea]=useState({width:0,height:0});
 const dialogRef=useRef<HTMLDialogElement>(null),canvasRef=useRef<HTMLCanvasElement>(null),closeRef=useRef<HTMLButtonElement>(null),contentRef=useRef<HTMLDivElement>(null);
 const [continuing,setContinuing]=useState(false),[continueError,setContinueError]=useState('');
 const continueActive=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const closeAction=useRef(onClose);closeAction.current=()=>{if(!continueActive.current)onClose()};
 async function openResult(){if(!onContinue||continueActive.current)return;continueActive.current=true;setContinuing(true);setContinueError('');try{await onContinue()}catch(e){if(mounted.current)setContinueError(e instanceof Error?e.message:'Không thể mở PDF kết quả. Bản thảo và kết quả vẫn giữ.')}finally{continueActive.current=false;if(mounted.current)setContinuing(false)}}
 const canOpen=allowed||!large(bytes.byteLength,known);
 const gate=large(bytes.byteLength,total)&&!allowed;
 useEffect(()=>{
  const dialog=dialogRef.current,previous=document.activeElement;if(!dialog)return;
  if(!dialog.open)dialog.showModal();closeRef.current?.focus();
  const cancel=(event:Event)=>{event.preventDefault();closeAction.current()};
  dialog.addEventListener('cancel',cancel);
  return()=>{dialog.removeEventListener('cancel',cancel);if(dialog.open)dialog.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true})};
 },[]);
 useEffect(()=>{
  // Known large files are summary only until explicitly opened.
  if(!canOpen)return;
  const abort=new AbortController();let owned:PDFDocumentProxy|null=null;
  setOpening(true);setOpenError('');setDoc(null);
  void(async()=>{
   const renderer=await import('./pdf-render.ts');if(abort.signal.aborted)return;
   const result=await renderer.openPdf(bytes,{signal:abort.signal});
   if(abort.signal.aborted){await result.destroy().catch(()=>{});return}
   owned=result;const start=Math.max(0,Math.min(result.numPages-1,Math.trunc(initialPage)||0));setTotal(result.numPages);setRendering(true);setIndex(start);setJump(String(start+1));setDoc(result);
  })().catch(()=>{if(!abort.signal.aborted)setOpenError('Không thể mở bản xem trước. Bạn vẫn có thể tải tệp PDF đã tạo.')}).finally(()=>{if(!abort.signal.aborted)setOpening(false)});
  return()=>{abort.abort();if(owned)void owned.destroy().catch(()=>{})};
 },[bytes,canOpen,retry,initialPage]);
 useEffect(()=>{
  const canvas=canvasRef.current;if(!doc||gate||!canvas)return;
  const abort=new AbortController();setRendering(true);setRenderError('');
  const pending=(async()=>{const renderer=await import('./pdf-render.ts');if(abort.signal.aborted)return;const result=await renderer.renderPdfPage(doc,index,canvas,{scale:2,maxWidth:1800,maxHeight:2200,maxPixels:3_800_000,signal:abort.signal});if(!abort.signal.aborted)setRatio(result.width/result.height)})();
  void pending.catch(()=>{if(!abort.signal.aborted)setRenderError('Không thể hiển thị trang này. Hãy chọn trang khác hoặc tải tệp.')}).finally(()=>{if(!abort.signal.aborted)setRendering(false)});
  return()=>{abort.abort();void pending.catch(()=>{}).finally(()=>{if(!canvas.isConnected)canvas.width=canvas.height=1})};
 },[doc,gate,index]);
 useEffect(()=>{const element=contentRef.current;if(!element)return;const observer=new ResizeObserver(([entry])=>setArea({width:entry.contentRect.width,height:entry.contentRect.height}));observer.observe(element);return()=>observer.disconnect()},[]);
 useEffect(()=>{if(contentRef.current){contentRef.current.scrollTop=0;contentRef.current.scrollLeft=0}},[index,doc]);
 function selectPage(next:number){if(continueActive.current||total===null||next<0||next>=total)return;if(next!==index){setRendering(true);setRenderError('');setIndex(next)}setJump(String(next+1))}
 const baseWidth=area.width>0?(fit==='page'?Math.min(area.width,Math.max(100,area.height)*ratio):area.width):undefined;
 const canvasWidth=baseWidth===undefined?undefined:Math.max(1,Math.floor(baseWidth*zoom/100));
 function submitJump(e:FormEvent<HTMLFormElement>){e.preventDefault();const n=Number(jump);if(Number.isInteger(n)&&total!==null&&n>=1&&n<=total)selectPage(n-1);else setJump(String(index+1))}
 return <dialog ref={dialogRef} className="pdf-export-preview" aria-labelledby="pdf-export-preview-title" onKeyDown={e=>{if(!doc||gate||['INPUT','TEXTAREA','SELECT','BUTTON'].includes((e.target as HTMLElement).tagName))return;if(e.key==='ArrowLeft'){e.preventDefault();selectPage(index-1)}else if(e.key==='ArrowRight'){e.preventDefault();selectPage(index+1)}else if(e.key==='Home'){e.preventDefault();selectPage(0)}else if(e.key==='End'&&total!==null){e.preventDefault();selectPage(total-1)}}} onClick={e=>{if(e.target===e.currentTarget)closeAction.current()}}>
  <section className="pdf-export-shell">
   <header className="pdf-export-header"><div className="pdf-export-heading"><span className="pdf-export-icon"><FileCheck2 size={23} aria-hidden="true"/></span><div><h2 id="pdf-export-preview-title">Xem trước khi xuất</h2><p>Kiểm tra tệp PDF đã tạo</p></div></div><button type="button" className="pdf-export-icon-btn" ref={closeRef} disabled={continuing} onClick={()=>closeAction.current()} aria-label="Đóng bản xem trước"><X size={22}/></button></header>
   <div className="pdf-export-meta"><strong title={filename}>{filename}</strong><div><span>{total===null?'Chưa đọc số trang':total+' trang'}</span><span aria-hidden="true">·</span><span>{formatSize(bytes.byteLength)}</span></div></div>
   {doc&&!gate&&<div className="pdf-export-view-controls" aria-label="Kích thước xem trước"><button className="pdf-export-icon-btn" type="button" aria-label="Thu nhỏ" disabled={zoom<=100} onClick={()=>setZoom(z=>Math.max(100,z-25))}><Minus size={19}/></button><button className="pdf-export-btn pdf-export-fit" type="button" aria-label={fit==='page'?'Vừa chiều rộng':'Vừa trang'} onClick={()=>{setFit(f=>f==='page'?'width':'page');setZoom(100)}}><Maximize2 size={16}/><span>{fit==='page'?'Vừa trang':'Vừa rộng'} · {zoom}%</span></button><button className="pdf-export-icon-btn" type="button" aria-label="Phóng to" disabled={zoom>=200} onClick={()=>setZoom(z=>Math.min(200,z+25))}><Plus size={19}/></button></div>}
   <div ref={contentRef} className="pdf-export-content" tabIndex={0} aria-label="Trang PDF xem trước">
    {gate?<div className="pdf-export-summary"><AlertTriangle size={29} aria-hidden="true"/><h3>Tệp PDF lớn</h3><p>Tệp này có thể cần nhiều bộ nhớ để xem trước. Bạn có thể kiểm tra thông tin và tải trực tiếp, hoặc mở từng trang nếu thiết bị còn đủ bộ nhớ.</p><button className="pdf-export-btn" type="button" onClick={()=>setAllowed(true)}>Mở xem trước</button></div>
    :opening?<div className="pdf-export-summary" role="status"><span className="pdf-export-spinner" aria-hidden="true"/><h3>Đang mở bản xem trước…</h3></div>
    :openError?<div className="pdf-export-summary" role="alert"><AlertTriangle size={29} aria-hidden="true"/><p>{openError}</p><button type="button" className="pdf-export-btn" onClick={()=>setRetry(n=>n+1)}>Thử lại</button></div>
    :doc?<div className="pdf-export-page" aria-busy={rendering}><canvas ref={canvasRef} aria-label={'Bản xem trước trang '+(index+1)} style={{visibility:rendering||renderError?'hidden':'visible',width:canvasWidth?canvasWidth+'px':undefined,maxWidth:canvasWidth?'none':undefined}}/>{rendering&&<div className="pdf-export-page-status" role="status"><span className="pdf-export-spinner" aria-hidden="true"/> Đang hiển thị trang…</div>}{renderError&&<div className="pdf-export-page-status" role="alert">{renderError}</div>}</div>:<div className="pdf-export-summary" role="status">Đang chuẩn bị bản xem trước…</div>}
   </div>
   {doc&&!gate&&total!==null&&<div className="pdf-export-nav" aria-label="Điều hướng bản xem trước"><button type="button" className="pdf-export-icon-btn" aria-label="Trang trước" disabled={index===0} onClick={()=>selectPage(index-1)}><ChevronLeft size={21}/></button><form onSubmit={submitJump}><label htmlFor="pdf-export-page-number">Trang</label><input id="pdf-export-page-number" type="number" inputMode="numeric" min="1" max={total} value={jump} onChange={e=>setJump(e.target.value)} aria-label="Chuyển đến trang"/><span>/ {total}</span><button type="submit" className="pdf-export-btn">Đi</button></form><button type="button" className="pdf-export-icon-btn" aria-label="Trang sau" disabled={index+1>=total} onClick={()=>selectPage(index+1)}><ChevronRight size={21}/></button></div>}
   {continueError&&<p role="alert" className="warning">{continueError}</p>}{continuing&&<p role="status">Đang mở PDF kết quả…</p>}<footer className="pdf-export-footer"><button type="button" className="pdf-export-btn" disabled={continuing} onClick={()=>closeAction.current()}>Quay lại</button>{onContinue&&<button type="button" className="pdf-export-btn" disabled={continuing} onClick={()=>void openResult()}>{continueLabel}</button>}<button type="button" className="pdf-export-btn pdf-export-download" disabled={continuing} onClick={onDownload}><Download size={19} aria-hidden="true"/> Tải PDF</button></footer>
  </section>
 </dialog>
}
