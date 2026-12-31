import {useEffect,useRef,useState} from 'react';
import './export-progress.css';
import {exportPercentage,type ExportCount as Count} from './pdf-export-progress';
export default function ExportProgress({title,status,pages,pagesLabel='Trang đã xử lý',verified,parts,detail,error,working,completed=false,onPause,onResume,resumeLabel='Tiếp tục',closeLabel='Quay lại',onClose}:{title:string;status:string;pages?:Count;pagesLabel?:string;verified?:Count;parts?:Count;detail?:string;error?:string;working:boolean;completed?:boolean;onPause?:()=>void;onResume?:()=>void;resumeLabel?:string;closeLabel?:string;onClose?:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),[stopping,setStopping]=useState(false);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close()}},[]);
 useEffect(()=>{if(!working)setStopping(false)},[working]);
 return <dialog ref={ref} className="export-progress-dialog" aria-labelledby="export-progress-title" onCancel={e=>{e.preventDefault();if(!working)onClose?.()}}>
  <section className="export-progress-card"><div className={'export-progress-indicator'+(completed?' export-progress-complete':!working?' export-progress-still':'')} aria-hidden="true"><span>{completed?'✓':''}</span></div><h2 id="export-progress-title">{title}</h2><p role="status" aria-live="polite">{status}</p>
   {pages&&<div className="export-progress-row"><span>{pagesLabel} <strong>{pages.done}/{pages.total} · {exportPercentage(pages)}</strong></span><progress value={pages.done} max={Math.max(1,pages.total)} aria-label={pagesLabel}/></div>}
   {verified&&<div className="export-progress-row export-verified"><span>Đã lưu và xác minh <strong>{verified.done}/{verified.total}</strong></span><progress value={verified.done} max={Math.max(1,verified.total)} aria-label="Trang đã lưu và xác minh"/></div>}
   {parts&&<div className="export-progress-row"><span>Chuẩn bị tệp tải <strong>{parts.done}/{parts.total}</strong></span><progress value={parts.done} max={Math.max(1,parts.total)} aria-label="Tiến trình chuẩn bị tệp tải"/></div>}
   {working&&!pages&&!parts&&<div className="export-progress-row"><span>Đang chuẩn bị tài liệu…</span><progress aria-label="Đang chuẩn bị"/></div>}{detail&&<small>{detail}</small>}{error&&<p role="alert" className="export-progress-error">{error}</p>}
   <p className="export-progress-note">{completed?'Kiểm tra thư mục tải xuống. Chỉ dọn tiến trình sau khi đã mở và kiểm tra PDF.':'Giữ ứng dụng mở. Các đoạn đã lưu vẫn có thể tiếp tục.'}</p>
   <div className="export-progress-actions">{working&&onPause&&<button type="button" className="btn" disabled={stopping} onClick={()=>{setStopping(true);onPause()}}>{stopping?'Đang tạm dừng…':'Tạm dừng'}</button>}{!working&&onResume&&<button type="button" className="btn primary" onClick={onResume}>{resumeLabel}</button>}{!working&&onClose&&<button type="button" className="btn" onClick={onClose}>{closeLabel}</button>}</div>
  </section>
 </dialog>
}
