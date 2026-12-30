import {useRef,useState,useEffect} from 'react';
import {ArrowLeft,FileStack,Upload,Trash2,CheckCircle2,AlertCircle,Download,Eye,FileText} from 'lucide-react';
import {Brand} from './icons';
import {HelpTip} from './HelpTip';
import {PdfExportPreview} from './PdfExportPreview';
import {validateBatch,batchFilename,MAX_BATCH_OUTPUT_BYTES,type BatchMessage,type BatchRequest} from './pdf-batch';
import {workflowPresets,workflowKey,readWorkflowRecipe,type WorkflowSettings} from './workflow-settings';
import type {PdfWorkflowRecipe} from './pdf-workflow';
import './batch-workflow.css';
type Result={index:number;filename:string;bytes?:Uint8Array;pageCount?:number;error?:string};
const size=(n:number)=>(n/1024**2).toFixed(2)+' MiB';
const download=(blob:Blob,name:string)=>{const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30_000)};
const toBlob=(bytes:Uint8Array)=>new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
export default function BatchWorkflow({onClose}:{onClose:()=>void}){
 const [files,setFiles]=useState<File[]>([]),[results,setResults]=useState<Result[]>([]),[preview,setPreview]=useState<Result|null>(null),[err,setErr]=useState(''),[working,setWorking]=useState(false),[progress,setProgress]=useState(''),[rotate,setRotate]=useState(false),[angle,setAngle]=useState<90|180|270>(90),[crop,setCrop]=useState(false),[margin,setMargin]=useState(5),[stamp,setStamp]=useState(false),[stampText,setStampText]=useState('NỘI BỘ'),[numbers,setNumbers]=useState(true),[start,setStart]=useState(1),[optimize,setOptimize]=useState(true);
 const [saved,setSaved]=useState<WorkflowSettings|null>(()=>readWorkflowRecipe()),[zipBusy,setZipBusy]=useState(false);
 const ref=useRef<HTMLInputElement>(null),worker=useRef<Worker|null>(null),cancel=useRef<(()=>void)|null>(null),generation=useRef(0);
 useEffect(()=>()=>{generation.current++;worker.current?.terminate();cancel.current?.()},[]);
 function stop(){generation.current++;worker.current?.terminate();worker.current=null;cancel.current?.();cancel.current=null;setWorking(false);setProgress('Đã dừng. Kết quả đã hoàn thành vẫn còn.')}
 function applySettings(config:WorkflowSettings){setRotate(config.rotate);setAngle(config.angle);setCrop(config.crop);setMargin(config.margin);setStamp(config.watermark);setNumbers(config.numbers);setStart(config.numberStart);setOptimize(config.optimize);setStampText('NỘI BỘ')}
 function saveSettings(){try{const config:WorkflowSettings={rotate,angle,crop,margin,watermark:stamp,numbers,numberStart:start,optimize};localStorage.setItem(workflowKey,JSON.stringify(config));setSaved(config);setErr('')}catch{setErr('Không thể lưu mẫu trên thiết bị.')}}
 function back(){if((working||results.some(r=>r.bytes))&&!window.confirm('Quay lại trang chủ? Những kết quả chưa tải sẽ mất.'))return;stop();onClose()}
 function add(list:File[]){if(!list.length||working)return;try{validateBatch(list);if(list.some(f=>!/\.pdf$/i.test(f.name)&&f.type!=='application/pdf'))throw Error('Chỉ chọn tệp PDF.');setFiles(list);setResults([]);setProgress('');setErr('')}catch(e){setErr(e instanceof Error?e.message:String(e))}}
 const completed=results.filter(r=>r.bytes),usedBytes=completed.reduce((n,r)=>n+r.bytes!.byteLength,0);
 async function run(){if(working)return;setErr('');try{validateBatch(files);if(!rotate&&!crop&&!stamp&&!numbers&&!optimize)throw Error('Chọn ít nhất một thao tác.');if(crop&&(!margin||margin>45))throw Error('Nhập lề từ 1 đến 45%.');if(stamp&&!stampText.trim())throw Error('Nhập nội dung dấu chìm.')}catch(e){setErr(e instanceof Error?e.message:String(e));return}
  const recipe:PdfWorkflowRecipe={...(rotate?{rotate:{angle,pages:'all'}}:{}),...(crop?{crop:{left:margin/100,top:margin/100,right:margin/100,bottom:margin/100,pages:'all'}}:{}),...(stamp?{watermark:{text:stampText}}:{}),...(numbers?{numbers:{start,position:'bottom-center'}}:{}),optimize};
  if(results.length&&!window.confirm('Chạy lại sẽ thay thế các kết quả hiện tại. Tiếp tục?'))return;
  const id=++generation.current;setWorking(true);setResults([]);let remaining=MAX_BATCH_OUTPUT_BYTES;
  try{for(let index=0;index<files.length&&id===generation.current;index++){
   const file=files[index],filename=batchFilename(file.name,index);setProgress('Tệp '+(index+1)+'/'+files.length+' · đang đọc PDF');
   const r=await new Promise<Result>(resolve=>{
    const w=new Worker(new URL('./pdf-batch.worker.ts',import.meta.url),{type:'module'});worker.current=w;
    const done=(r:Result)=>{w.terminate();if(worker.current===w)worker.current=null;cancel.current=null;resolve(r)};
    cancel.current=()=>done({index,filename,error:'Đã hủy'});
    w.onmessage=(e:MessageEvent<BatchMessage>)=>{if(id!==generation.current)return;const m=e.data;if(m.kind==='progress')setProgress('Tệp '+(index+1)+'/'+files.length+' · '+m.done+'/'+m.total+' bước');else if(m.kind==='error')done({index,filename,error:m.message});else done({index,filename,bytes:m.result.bytes,pageCount:m.result.pageCount})};
    w.onerror=()=>done({index,filename,error:'Không thể khởi chạy bộ xử lý. Hãy thử tệp nhỏ hơn.'});
    const req:BatchRequest={file,recipe,index,remainingOutput:remaining};w.postMessage(req);
   });
   if(id!==generation.current)break;if(r.bytes)remaining-=r.bytes.byteLength;setResults(old=>[...old,r]);
  }}catch(e){if(id===generation.current)setErr(e instanceof Error?e.message:String(e))}
  finally{if(id===generation.current){setWorking(false);setProgress('Đã xử lý '+files.length+' tệp. Kiểm tra kết quả trước khi tải.');worker.current?.terminate();worker.current=null}}
 }
 async function zip(){if(!completed.length||working||zipBusy)return;if(!window.confirm('ZIP chứa '+completed.length+' PDF thành công. Hãy xem trước các bản cần kiểm tra. Tải ZIP?'))return;setZipBusy(true);setErr('');try{const {zipSync}=await import('fflate');const data=Object.fromEntries(completed.map(r=>[r.filename,r.bytes!]));const bytes=zipSync(data,{level:0});download(new Blob([new Uint8Array(bytes)],{type:'application/zip'}),'Hepi-PDF-quy-trinh.zip')}catch(e){setErr(e instanceof Error?e.message:String(e))}finally{setZipBusy(false)}}
 return <div className="app home-app"><header className="topbar"><button className="brand-button" onClick={back} aria-label="Về trang chủ Hepi PDF"><Brand/></button><span className="header-privacy">Xử lý trực tiếp trên thiết bị</span><button className="btn" onClick={back}><ArrowLeft size={17}/> Trang chủ</button></header>
 <main className="batch-home"><section className="batch-heading"><span className="batch-hero-icon"><FileStack size={30}/></span><div><h1>Xử lý nhiều PDF <HelpTip title="Xử lý hàng loạt">Thiết lập một lần, áp dụng quy trình cho mỗi PDF riêng biệt, không gộp. Kết quả được tạo trong phiên trên thiết bị.</HelpTip></h1></div></section>
 {err&&<div role="alert" className="batch-error"><AlertCircle size={18}/>{err}</div>}
 <div className="batch-grid"><section className="batch-card"><h2>1. Chọn tệp</h2><p>1–20 PDF, tối đa 120 MiB/tệp và 250 MiB/lượt.</p><input hidden ref={ref} type="file" accept="application/pdf,.pdf" multiple onChange={e=>{add(Array.from(e.target.files||[]));e.target.value=''}}/><button className="batch-upload" disabled={working} onClick={()=>ref.current?.click()}><Upload size={24}/> {files.length?'Chọn lại PDF':'Chọn các PDF'}</button>
 {files.length>0&&<><p>{files.length} tệp · {size(files.reduce((n,f)=>n+f.size,0))}</p><ul className="batch-files">{files.map((f,i)=><li key={i}><FileText size={18}/><div><strong>{f.name}</strong><small>{size(f.size)}</small></div><button className="btn icon-only" disabled={working} aria-label={'Bỏ '+f.name} onClick={()=>{setFiles(old=>old.filter((_,j)=>i!==j));setResults([]);setProgress('')}}><Trash2 size={17}/></button></li>)}</ul></>}
 </section>
 <section className="batch-card"><h2>2. Chọn thao tác</h2><p className="batch-hint">Áp dụng toàn bộ các trang.</p><div className="batch-presets">{workflowPresets.map(p=><button className="btn" key={p.name} disabled={working} onClick={()=>applySettings(p.config)}>{p.name}</button>)}</div><fieldset disabled={working} className="batch-options">
 <label><input type="checkbox" checked={rotate} onChange={e=>setRotate(e.target.checked)}/> Xoay trang</label>{rotate&&<label className="batch-detail">Góc<select value={angle} onChange={e=>setAngle(+e.target.value as typeof angle)}><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label>}
 <label><input type="checkbox" checked={crop} onChange={e=>setCrop(e.target.checked)}/> Cắt lề</label>{crop&&<label className="batch-detail">Lề mỗi cạnh (%)<input type="number" min="1" max="45" value={margin} onChange={e=>setMargin(Math.max(1,Math.min(45,+e.target.value||1)))}/></label>}
 <label><input type="checkbox" checked={stamp} onChange={e=>setStamp(e.target.checked)}/> Dấu chìm</label>{stamp&&<label className="batch-detail">Nội dung<input maxLength={200} value={stampText} onChange={e=>setStampText(e.target.value)}/></label>}
 <label><input type="checkbox" checked={numbers} onChange={e=>setNumbers(e.target.checked)}/> Đánh số trang</label>{numbers&&<label className="batch-detail">Bắt đầu từ (mỗi tệp)<input type="number" min="1" max="9999" value={start} onChange={e=>setStart(Math.max(1,Math.min(9999,Math.round(+e.target.value)||1)))}/></label>}
 <label><input type="checkbox" checked={optimize} onChange={e=>setOptimize(e.target.checked)}/> Tối ưu cấu trúc</label></fieldset>
 <p className="batch-hint">Cắt không xóa dữ liệu; không sửa PDF ký số/XFA. <HelpTip title="Giới hạn xử lý">Tối ưu cấu trúc không bảo đảm giảm dung lượng. Tệp gốc giữ nguyên; kết quả cần được xem lại trước khi tải.</HelpTip></p>
 <div className="batch-presets"><button className="btn" onClick={saveSettings} disabled={working}>Lưu mẫu</button>{saved&&<button className="btn" disabled={working} onClick={()=>applySettings(saved)}>Nạp mẫu đã lưu</button>}</div><div className="batch-actions"><button className="btn primary" disabled={working||!files.length||!(rotate||crop||stamp||numbers||optimize)} onClick={()=>void run()}>{working?'Đang xử lý…':'Áp dụng cho '+files.length+' tệp'}</button>{working&&<button className="btn" onClick={stop}>Dừng</button>}</div></section></div>
 {(progress||results.length>0)&&<section className="batch-card batch-results"><h2>3. Kiểm tra và tải</h2><p role="status">{progress}</p>{completed.length>0&&<p>{completed.length} thành công · {results.length-completed.length} lỗi · {size(usedBytes)} kết quả</p>}
 <ul className="batch-files">{results.map(r=><li key={r.index}>{r.bytes?<CheckCircle2 size={19}/>:<AlertCircle size={19}/>}<div><strong>{r.filename}</strong><small>{r.bytes?r.pageCount+' trang · '+size(r.bytes.byteLength):r.error}</small></div>{r.bytes&&<button className="btn" disabled={working} onClick={()=>setPreview(r)} aria-label={'Xem '+r.filename}><Eye size={18}/> Xem</button>}</li>)}</ul>
 <button className="btn primary" disabled={!completed.length||working||zipBusy} onClick={()=>void zip()}><Download size={18}/> {zipBusy?'Đang tạo ZIP…':'Tải ZIP '+completed.length+' PDF'}</button><p className="batch-hint">ZIP: chỉ tệp thành công, tối đa 100 MiB. <HelpTip title="Xem kết quả">Bấm Xem để kiểm tra từng PDF trước khi tải ZIP.</HelpTip></p></section>}
 </main>{preview?.bytes&&<PdfExportPreview key={preview.index} bytes={preview.bytes} pageCount={preview.pageCount} filename={preview.filename} onClose={()=>setPreview(null)} onDownload={()=>{download(toBlob(preview.bytes!),preview.filename);setPreview(null)}}/>}</div>
}
