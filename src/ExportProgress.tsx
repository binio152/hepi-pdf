import {useEffect,useRef,useState} from 'react';
import './export-progress.css';
type Count={done:number;total:number};
export default function ExportProgress({title,status,pages,parts,detail,error,working,onPause,onResume,resumeLabel='Tiếp tục',onClose}:{title:string;status:string;pages?:Count;parts?:Count;detail?:string;error?:string;working:boolean;onPause?:()=>void;onResume?:()=>void;resumeLabel?:string;onClose?:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),[stopping,setStopping]=useState(false);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close()}},[]);
 useEffect(()=>{if(!working)setStopping(false)},[working]);
 return <dialog ref={ref} className="export-progress-dialog" aria-labelledby="export-progress-title" onCancel={e=>{e.preventDefault();if(!working)onClose?.()}}>
  <section className="export-progress-card"><div className={'export-progress-indicator'+(!working?' export-progress-still':'')} aria-hidden="true"><span/></div><h2 id="export-progress-title">{title}</h2><p role="status" aria-live="polite">{status}</p>
   {pages&&<div className="export-progress-row"><span>Trang đã xử lý <strong>{pages.done}/{pages.total}</strong></span><progress value={pages.done} max={Math.max(1,pages.total)} aria-label="Trang đã xử lý"/></div>}
   {parts&&<div className="export-progress-row"><span>Chuẩn bị tệp tải <strong>{parts.done}/{parts.total}</strong></span><progress value={parts.done} max={Math.max(1,parts.total)} aria-label="Tiến trình chuẩn bị tệp tải"/></div>}
   {working&&!pages&&!parts&&<progress aria-label="Đang chuẩn bị"/>}{detail&&<small>{detail}</small>}{error&&<p role="alert" className="export-progress-error">{error}</p>}
   <p className="export-progress-note">Giữ ứng dụng mở. Tiến trình chuẩn bị tệp khác với quá trình tải của trình duyệt. Các đoạn đã lưu vẫn có thể tiếp tục.</p>
   <div className="export-progress-actions">{working&&onPause&&<button type="button" className="btn" disabled={stopping} onClick={()=>{setStopping(true);onPause()}}>{stopping?'Đang tạm dừng…':'Tạm dừng'}</button>}{!working&&onResume&&<button type="button" className="btn primary" onClick={onResume}>{resumeLabel}</button>}{!working&&onClose&&<button type="button" className="btn" onClick={onClose}>Quay lại</button>}</div>
  </section>
 </dialog>
}
