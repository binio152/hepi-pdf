import {useEffect,useRef,useState,type ChangeEvent,type ReactNode,type KeyboardEvent} from 'react';
import {ArrowLeft,FileText,FileCog,Files,Link2,Table2,GitCompareArrows,Download,ShieldCheck,FileSearch,FileCheck2,FileSpreadsheet} from 'lucide-react';
import type {PdfRenderDocument} from './pdf-render.ts';
import {openPdfFile} from './pdf-render.ts';
import type {FormField,FormInspection,FormValue} from './pdf-common.ts';
import {
 META_KEYS,UTILITY_MAX_BYTES,UTILITY_MAX_PAGES,validateUtilityBudget,inspectDocumentMetadata,editDocumentMetadata,inspectUtilityForm,fillUtilityForm,formAsCsv,formAsJson,
 outlineInventory,outlineCsv,linkInventory,linkCsv,pageGeometry,geometryCsv,nativeTextPages,nativeStatsCsv,nativeTextCsv,compareNativeText,compareCsv,
 type DocumentMetadata,type MetadataValues,type NativeTextPage
} from './pdf-document-utilities.ts';
import {checkAbort} from './pdf-render-math.ts';
import './document-utilities.css';

type Tab='metadata'|'forms'|'structure'|'text'|'compare';
const tabs=[{id:'metadata',label:'Thông tin tệp',Icon:FileCog},{id:'forms',label:'Biểu mẫu',Icon:FileCheck2},{id:'structure',label:'Cấu trúc',Icon:Link2},{id:'text',label:'Văn bản',Icon:FileText},{id:'compare',label:'So sánh',Icon:GitCompareArrows}] as const;
const metaLabels={title:'Tiêu đề',author:'Tác giả',subject:'Chủ đề',keywords:'Từ khóa',creator:'Ứng dụng tạo',producer:'Ứng dụng xuất'};
const emptyMeta=():MetadataValues=>({title:'',author:'',subject:'',keywords:'',creator:'',producer:''});
const fieldLabels:Record<FormField['type'],string>={text:'Văn bản',checkbox:'Ô chọn',radio:'Lựa chọn',dropdown:'Danh sách', 'option-list':'Danh sách',signature:'Chữ ký',unsupported:'Không hỗ trợ'};
const mb=(bytes:number)=>{const unit=bytes>=1024**2?'MiB':bytes>=1024?'KiB':'B',div=unit==='MiB'?1024**2:unit==='KiB'?1024:1;return new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(bytes/div)+' '+unit};
function safeBase(filename:string){return filename.replace(/\.pdf$/i,'').replace(/[^\p{L}\p{N}._ -]+/gu,'_').replace(/^\.+/,'').slice(0,70)||'hepi-pdf'}
function download(data:Uint8Array|string,name:string,type:string){
 // Blob material is local and never passed to an unrelated browsing context.
 const part=typeof data==='string'?data:new Uint8Array(data).buffer;
 const url=URL.createObjectURL(new Blob([part],{type})),anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.rel='noopener';anchor.click();window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
function formText(value:FormValue){return Array.isArray(value)?value.join(', '):value==null?'':String(value)}
function valueChanged(a:FormValue,b:FormValue){return JSON.stringify(a)!==JSON.stringify(b)}
function ToolCard({title,description,children,Icon}:{title:string;description?:string;children:ReactNode;Icon:typeof FileText}){
 return <article className="du-card"><div className="du-card-title"><span className="du-card-icon"><Icon size={21} aria-hidden="true"/></span><div><h3>{title}</h3>{description&&<p>{description}</p>}</div></div>{children}</article>
}
function FieldControl({field,value,onChange,disabled,index}:{field:FormField;value:FormValue;onChange:(value:FormValue)=>void;disabled:boolean;index:number}){
 const id='du-field-'+index,locked=disabled||field.readOnly||field.type==='signature'||field.type==='unsupported';
 const label=<span>{field.name}{field.required&&<span className="du-required"> *</span>}<small>{fieldLabels[field.type]}{field.readOnly?' · Chỉ đọc':''}</small></span>;
 if(field.type==='checkbox')return <label className="du-check du-field" htmlFor={id}>{label}<input id={id} type="checkbox" checked={value===true} disabled={locked} onChange={e=>onChange(e.target.checked)}/></label>;
 if(field.type==='text')return <label className="du-field" htmlFor={id}>{label}{field.multiline?<textarea id={id} maxLength={Math.min(field.maxLength??20_000,20_000)} value={formText(value)} disabled={locked} onChange={e=>onChange(e.target.value)}/>:<input id={id} maxLength={Math.min(field.maxLength??20_000,20_000)} value={formText(value)} disabled={locked} onChange={e=>onChange(e.target.value)}/>}</label>;
 if(['radio','dropdown','option-list'].includes(field.type)){
  if(field.editable&&!field.multiSelect)return <label className="du-field" htmlFor={id}>{label}<input id={id} list={id+'-choices'} value={formText(value)} disabled={locked} onChange={e=>onChange(e.target.value||null)}/><datalist id={id+'-choices'}>{field.options?.map(v=><option key={v} value={v}/>)}</datalist></label>;
  const opts=field.options??[];
  // Encode options by index so a valid empty option is distinct from
  // "unselected", and duplicate values cannot be invented by the UI.
  const selected=field.multiSelect?(Array.isArray(value)?value:[]).map(v=>String(opts.indexOf(v))).filter(v=>v!=='-1'):typeof value==='string'&&opts.includes(value)?String(opts.indexOf(value)):'';
  return <label className="du-field" htmlFor={id}>{label}<select id={id} multiple={field.multiSelect} value={selected} disabled={locked} onChange={e=>{if(field.multiSelect)onChange(Array.from(e.target.selectedOptions).map(o=>opts[Number(o.value)]));else onChange(e.target.value===''?null:opts[Number(e.target.value)])}}>{!field.multiSelect&&<option value="">Chưa chọn</option>}{opts.map((v,i)=><option key={i} value={String(i)}>{v||'(Rỗng)'}</option>)}</select></label>;
 }
 return <div className="du-field">{label}<strong className="du-muted">Không thể chỉnh sửa</strong></div>
}
export default function DocumentUtilities({onClose,initialFile,onContinue}:{onClose:()=>void;initialFile?:File;onContinue?:(blob:Blob,name:string)=>Promise<boolean>}){
 const [lastPdf,setLastPdf]=useState<{bytes:Uint8Array;name:string}|null>(null);
 const [tab,setTab]=useState<Tab>('metadata'),[file,setFile]=useState<File|null>(initialFile??null),[second,setSecond]=useState<File|null>(null);
 const [meta,setMeta]=useState<DocumentMetadata|null>(null),[metaDraft,setMetaDraft]=useState<MetadataValues>(emptyMeta);
 const [form,setForm]=useState<FormInspection|null>(null),[formDraft,setFormDraft]=useState<Map<string,FormValue>>(new Map());
 const [busy,setBusy]=useState(false),[canceling,setCanceling]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(''),[progress,setProgress]=useState('');
 const [resetAck,setResetAck]=useState(false),[flattenAck,setFlattenAck]=useState(false),[summary,setSummary]=useState('');
 const job=useRef<AbortController|null>(null),mounted=useRef(true),adoption=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;job.current?.abort()}},[]);
 const locked=busy||!file;
 const selectTab=(id:Tab)=>{if(busy||adoption.current)return;setTab(id);setLastPdf(null);setSummary('');setNotice('');setError('')};
 const tabKey=(e:KeyboardEvent<HTMLButtonElement>,id:Tab)=>{
  const at=tabs.findIndex(v=>v.id===id);let next=at;
  if(e.key==='ArrowRight')next=(at+1)%tabs.length;else if(e.key==='ArrowLeft')next=(at+tabs.length-1)%tabs.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=tabs.length-1;else return;
  e.preventDefault();const dest=tabs[next].id;selectTab(dest);document.getElementById('du-tab-'+dest)?.focus();
 };
 const clear=()=>{setLastPdf(null);setMeta(null);setMetaDraft(emptyMeta());setForm(null);setFormDraft(new Map());setNotice('');setError('');setProgress('');setSummary('');setResetAck(false);setFlattenAck(false)};
 const select=(event:ChangeEvent<HTMLInputElement>,other=false)=>{
  if(job.current||adoption.current)return;const next=event.target.files?.[0]??null;
  if(other)setSecond(null);else{setFile(null);clear()}
  setError('');setNotice('');setSummary('');
  try{if(next){validateUtilityBudget(next.size);if(!/\.pdf$/i.test(next.name)&&next.type!=='application/pdf')throw Error('Chọn một tệp PDF.');if(other)setSecond(next);else setFile(next)}}
  catch(e){setError(e instanceof Error?e.message:'Tệp không hợp lệ.')}
 };
 const run=async(task:(signal:AbortSignal)=>Promise<void>)=>{
  if(!file||job.current||adoption.current)return;const controller=new AbortController();job.current=controller;setLastPdf(null);setBusy(true);setCanceling(false);setNotice('');setError('');setSummary('');setProgress('Đang đọc tệp…');
  try{await task(controller.signal);checkAbort(controller.signal)}
  catch(e){if(mounted.current){if(controller.signal.aborted)setNotice('Đã hủy. Không tạo kết quả.');else setError(e instanceof Error?e.message:'Không thể xử lý tài liệu.')}}
  finally{if(job.current===controller)job.current=null;if(mounted.current){setBusy(false);setCanceling(false);setProgress('')}}
 };
 async function continueLast(){if(!lastPdf||!onContinue||busy||job.current||adoption.current)return;adoption.current=true;setBusy(true);setError('');setProgress('Đang mở PDF kết quả…');try{await onContinue(new Blob([new Uint8Array(lastPdf.bytes)],{type:'application/pdf'}),lastPdf.name)}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Không thể mở PDF kết quả.')}finally{adoption.current=false;if(mounted.current){setBusy(false);setProgress('')}}}
 const source=async(signal:AbortSignal)=>{if(!file)throw Error('Chọn PDF trước.');validateUtilityBudget(file.size);const bytes=await file.arrayBuffer();checkAbort(signal);return bytes};
 const updateProgress=(done:number,total:number)=>{if(mounted.current&&!job.current?.signal.aborted)setProgress(`Đã đọc ${done}/${total} trang`)};
 const withDoc=async<T,>(input:File,signal:AbortSignal,task:(doc:PdfRenderDocument)=>Promise<T>)=>{
  validateUtilityBudget(input.size);const doc=await openPdfFile(input,{signal});
  const abort=()=>void doc.destroy().catch(()=>{});signal.addEventListener('abort',abort,{once:true});
  try{checkAbort(signal);validateUtilityBudget(input.size,doc.numPages);return await task(doc)}
  finally{signal.removeEventListener('abort',abort);await doc.destroy().catch(()=>{})}
 };
 const save=(value:Uint8Array|string,suffix:string,type:string,signal:AbortSignal)=>{checkAbort(signal);if(!mounted.current||!file)return;const name=safeBase(file.name)+suffix;if(type==='application/pdf'&&value instanceof Uint8Array&&onContinue){setLastPdf({bytes:value,name});setNotice('Đã tạo PDF mới. Chọn tải hoặc dùng để tiếp tục.')}else{download(value,name,type);setNotice('Đã tạo tệp kết quả riêng. Tệp gốc không thay đổi.')}};
 const csv=(value:string,suffix:string,signal:AbortSignal)=>save(value,suffix+'.csv','text/csv;charset=utf-8',signal);
 const readMeta=()=>void run(async signal=>{const r=await inspectDocumentMetadata(await source(signal));checkAbort(signal);setMeta(r);setMetaDraft({...r.values});setNotice('Đã đọc thông tin tài liệu.')});
 const writeMeta=(reset=false)=>void run(async signal=>{
  if(!meta?.modifiable)throw Error('Cần đọc thông tin tài liệu có thể chỉnh sửa trước.');
  const edits=Object.fromEntries(META_KEYS.filter(k=>metaDraft[k]!==meta.values[k]).map(k=>[k,metaDraft[k]]));
  if(reset&&!resetAck)throw Error('Xác nhận xóa trường thông tin chuẩn trước.');
  if(!reset&&!Object.keys(edits).length)throw Error('Chưa sửa trường thông tin nào.');
  const output=await editDocumentMetadata(await source(signal),edits,reset);save(output,reset?'-thong-tin-trong.pdf':'-thong-tin.pdf','application/pdf',signal);
 });
 const readForm=()=>void run(async signal=>{const r=await inspectUtilityForm(await source(signal));checkAbort(signal);setForm(r);setFormDraft(new Map(r.fields.map(f=>[f.name,f.value])));setNotice(r.fields.length?`Đã đọc ${r.fields.length} trường.`:'Không tìm thấy trường AcroForm có thể đọc.');});
 const exportForm=(kind:'csv'|'json')=>void run(async signal=>{
  if(!form?.fields.length)throw Error('Cần đọc biểu mẫu trước.');
  // Export the selected original form fields, not unfinished edits.
  if(kind==='csv')csv(formAsCsv(form),'-truong-bieu-mau',signal);else save(formAsJson(form),'-truong-bieu-mau.json','application/json;charset=utf-8',signal);
 });
 const changes=form?.fields.filter(f=>!f.readOnly&&valueChanged(f.value,formDraft.get(f.name)??null))??[];
 const canFlatten=!!form?.fields.length&&!form.hasDigitalSignature&&!form.hasXfa&&!form.fields.some(f=>f.type==='signature'||f.type==='unsupported');
 const writeForm=(flatten=false)=>void run(async signal=>{
  if(!form?.fields.length||form.hasDigitalSignature||form.hasXfa)throw Error('Không thể thay đổi biểu mẫu này.');
  if(flatten&&(!canFlatten||!flattenAck))throw Error('Cần xác nhận làm phẳng biểu mẫu tương thích.');
  if(!flatten&&(!form.canFill||!changes.length))throw Error('Chưa thay đổi trường biểu mẫu nào.');
  const edits=Object.fromEntries(changes.map(f=>[f.name,formDraft.get(f.name)??null]));
  const output=await fillUtilityForm(await source(signal),edits,flatten);save(output,flatten?'-lam-phang-bieu-mau.pdf':'-da-dien.pdf','application/pdf',signal);
 });
 const report=(kind:'outline'|'links'|'geometry'|'stats'|'text')=>void run(async signal=>{
  if(!file)return;
  const result=await withDoc(file,signal,async doc=>{
   const opts={signal,onProgress:updateProgress};
   if(kind==='outline'){const rows=await outlineInventory(doc,opts);return {data:outlineCsv(rows),suffix:'-muc-luc',summary:`Mục lục: ${rows.length} mục.`}}
   if(kind==='links'){const rows=await linkInventory(doc,opts);return {data:linkCsv(rows),suffix:'-lien-ket',summary:`Liên kết: ${rows.length} mục.`}}
   if(kind==='geometry'){const rows=await pageGeometry(doc,opts);return {data:geometryCsv(rows),suffix:'-kich-thuoc-trang',summary:`Kích thước và hướng: ${rows.length} trang.`}}
   const rows=await nativeTextPages(doc,opts);const words=rows.reduce((n,v)=>n+v.words,0),chars=rows.reduce((n,v)=>n+v.characters,0),has=rows.filter(v=>v.hasText).length;
   return {data:kind==='stats'?nativeStatsCsv(rows):nativeTextCsv(rows),suffix:kind==='stats'?'-thong-ke-chu':'-van-ban-theo-trang',summary:`${rows.length} trang · ${has} trang có chữ · ${words.toLocaleString('vi-VN')} từ · ${chars.toLocaleString('vi-VN')} ký tự.`};
  });
  csv(result.data,result.suffix,signal);setSummary(result.summary);
 });
 const compare=()=>void run(async signal=>{
  if(!file||!second)throw Error('Chọn thêm PDF B để so sánh.');validateUtilityBudget(file.size+second.size);
  let a:NativeTextPage[]=[],b:NativeTextPage[]=[];
  a=await withDoc(file,signal,doc=>nativeTextPages(doc,{signal,onProgress:(d,t)=>{if(mounted.current)setProgress(`PDF A: ${d}/${t} trang`)}}));
  b=await withDoc(second,signal,doc=>nativeTextPages(doc,{signal,onProgress:(d,t)=>{if(mounted.current)setProgress(`PDF B: ${d}/${t} trang`)}}));
  const rows=compareNativeText(a,b);csv(compareCsv(rows),'-so-sanh-chu',signal);setSummary(`${rows.filter(v=>v.status==='same_native_text').length} trang giống lớp chữ · ${rows.filter(v=>v.status==='different_native_text').length} khác · ${rows.filter(v=>v.status==='no_native_text').length} không có chữ ở cả hai · ${rows.filter(v=>v.status==='only_a'||v.status==='only_b').length} chỉ có ở một tệp.`);
 });
 return <main className="du-page">
  <header className="du-header"><button type="button" className="du-back" disabled={busy} onClick={onClose}><ArrowLeft size={19} aria-hidden="true"/> {initialFile?'Quay lại bản thảo':'Trang chủ'}</button><div><p className="du-kicker">HEPI PDF</p><h1>Tiện ích tài liệu</h1></div></header>
  <div className="du-shell"><div className="du-intro"><ShieldCheck size={21} aria-hidden="true"/><p>Xử lý trên thiết bị, không gửi tệp ra ngoài. Bản gốc và bản thảo editor không đổi. Tối đa 60 MiB, {UTILITY_MAX_PAGES} trang/tệp.</p></div>
  <div className="du-filebox"><label htmlFor="du-file-a" className="du-file-label"><input className="du-file-input" id="du-file-a" type="file" accept="application/pdf,.pdf" onChange={e=>select(e)} disabled={busy}/><span className="du-file-button"><FileText size={18} aria-hidden="true"/>{tab==='compare'?'Chọn PDF A':'Chọn PDF'}</span></label>{file&&<p className="du-filename">{file.name} · {mb(file.size)}</p>}</div>
  <div className="du-tabs" role="tablist" aria-label="Nhóm tiện ích">{tabs.map(({id,label,Icon})=><button key={id} role="tab" type="button" aria-selected={tab===id} aria-controls={'du-panel-'+id} id={'du-tab-'+id} tabIndex={tab===id?0:-1} disabled={busy} onKeyDown={e=>tabKey(e,id)} onClick={()=>selectTab(id)}><Icon size={18} aria-hidden="true"/>{label}</button>)}</div>
  <section role="tabpanel" id={'du-panel-'+tab} aria-labelledby={'du-tab-'+tab} className="du-panel">
  {tab==='metadata'&&<><ToolCard Icon={FileSearch} title="Xem và sửa thông tin chuẩn" description="Tiêu đề, tác giả, chủ đề và thông tin ứng dụng của tài liệu."><button className="du-primary" disabled={locked} onClick={readMeta}>Đọc thông tin</button>
   {meta&&<><div className="du-meta-grid">{META_KEYS.map(key=><label key={key}>{metaLabels[key]}<input maxLength={4096} value={metaDraft[key]} disabled={busy||!meta.modifiable} onChange={e=>setMetaDraft(v=>({...v,[key]:e.target.value}))}/></label>)}</div><dl className="du-dates"><div><dt>Ngày tạo</dt><dd>{meta.created||'Không có'}</dd></div><div><dt>Ngày sửa</dt><dd>{meta.modified||'Không có'}</dd></div><div><dt>Số trang</dt><dd>{meta.pages}</dd></div></dl>{meta.warnings.map(w=><p className="du-warning" key={w}>{w}</p>)}<button disabled={busy||!meta.modifiable||!META_KEYS.some(k=>meta.values[k]!==metaDraft[k])} className="du-primary" onClick={()=>writeMeta()}>Lưu PDF mới</button></>}
   </ToolCard><ToolCard Icon={FileCog} title="Đặt lại thông tin chuẩn" description="Xóa sáu trường chuẩn và hai dòng ngày trong /Info trên một PDF mới. Không xóa XMP, metadata ẩn hay nội dung riêng tư."><label className="du-check"><input type="checkbox" checked={resetAck} onChange={e=>setResetAck(e.target.checked)} disabled={busy||!meta?.modifiable}/> Tôi hiểu đây không phải công cụ xóa dữ liệu ẩn</label><button disabled={locked||!meta?.modifiable||!resetAck} onClick={()=>writeMeta(true)}>Tạo PDF đã đặt lại</button></ToolCard></>}
  {tab==='forms'&&<><ToolCard Icon={FileCheck2} title="Đọc và xuất trường biểu mẫu" description="AcroForm có sẵn; xuất tên, giá trị và loại trường gốc, không lấy dữ liệu từ bản thảo editor."><button className="du-primary" disabled={locked} onClick={readForm}>Đọc biểu mẫu</button>{form&&<>{form.warnings.map(w=><p className="du-warning" key={w}>{w}</p>)}<div className="du-actions"><button disabled={busy||!form.fields.length} onClick={()=>exportForm('json')}><Download size={16}/> JSON trường gốc</button><button disabled={busy||!form.fields.length} onClick={()=>exportForm('csv')}><Download size={16}/> CSV trường gốc</button></div></>}</ToolCard>
   {form&&form.fields.length>0&&<><ToolCard Icon={FileText} title="Điền biểu mẫu có sẵn" description="Chỉ thay đổi những trường bạn sửa. Chữ ký, XFA và trường đặc biệt không được xử lý."><div className="du-fields">{form.fields.map((field,i)=><FieldControl key={i} index={i} field={field} value={formDraft.get(field.name)??null} disabled={busy||!form.canFill} onChange={v=>setFormDraft(previous=>new Map(previous).set(field.name,v))}/>)}</div><button className="du-primary" disabled={busy||!form.canFill||!changes.length} onClick={()=>writeForm()}>Tải PDF đã điền</button></ToolCard><ToolCard Icon={Files} title="Làm phẳng biểu mẫu" description="Biến các trường tương thích thành nội dung hiển thị cố định (không còn điền được). Áp dụng các thay đổi đang nhập. Không phải xóa dữ liệu nhạy cảm."><label className="du-check"><input type="checkbox" checked={flattenAck} disabled={busy||!canFlatten} onChange={e=>setFlattenAck(e.target.checked)}/> Tôi hiểu biểu mẫu sẽ không còn chỉnh sửa được</label><button disabled={busy||!canFlatten||!flattenAck} onClick={()=>writeForm(true)}>Tải PDF đã làm phẳng</button></ToolCard></>}
  </>}
  {tab==='structure'&&<div className="du-grid"><ToolCard Icon={FileText} title="Xuất mục lục" description="Tên mục, cấp và trang đích nếu đọc được."><button disabled={locked} onClick={()=>report('outline')}><Download size={16}/> CSV mục lục</button></ToolCard><ToolCard Icon={Link2} title="Kiểm kê liên kết" description="Liên kết và trang đích dưới dạng văn bản. Không mở liên kết; nguồn có thể không đáng tin cậy."><button disabled={locked} onClick={()=>report('links')}><Download size={16}/> CSV liên kết</button></ToolCard><ToolCard Icon={Files} title="Kích thước & hướng trang" description="Chiều rộng, chiều cao (pt), góc xoay và hướng hiển thị."><button disabled={locked} onClick={()=>report('geometry')}><Download size={16}/> CSV kích thước</button></ToolCard></div>}
  {tab==='text'&&<div className="du-grid"><ToolCard Icon={Table2} title="Thống kê văn bản" description="Đếm từ ước lượng, ký tự Unicode và trạng thái có lớp chữ theo trang. Không OCR."><button disabled={locked} onClick={()=>report('stats')}><Download size={16}/> CSV thống kê</button></ToolCard><ToolCard Icon={FileSpreadsheet} title="Văn bản theo trang" description="Mỗi trang một dòng CSV. Chỉ chữ có sẵn, không giữ cấu trúc bảng/bố cục; ô dài có thể bị Excel giới hạn."><button disabled={locked} onClick={()=>report('text')}><Download size={16}/> CSV văn bản</button></ToolCard></div>}
  {tab==='compare'&&<ToolCard Icon={GitCompareArrows} title="So sánh lớp chữ hai PDF" description="So sánh văn bản Unicode theo số trang; không so ảnh, font, bố cục hoặc chữ viết tay. Trang không có chữ không được xem là giống nhau."><label className="du-file-label du-file-second" htmlFor="du-file-b"><input className="du-file-input" id="du-file-b" type="file" accept="application/pdf,.pdf" disabled={busy} onChange={e=>select(e,true)}/><span className="du-file-button"><FileText size={18} aria-hidden="true"/>Chọn PDF B</span></label>{second&&<p className="du-filename">{second.name} · {mb(second.size)}</p>}<button className="du-primary" disabled={locked||!second} onClick={compare}>So sánh & tải CSV</button></ToolCard>}
  </section>
  {busy&&<div className="du-progress" role="status"><span>{canceling?'Đang hủy…':progress||'Đang xử lý…'}</span>{job.current&&<button disabled={canceling} onClick={()=>{setCanceling(true);job.current?.abort()}}>Hủy</button>}</div>}
  {error&&<p className="du-error" role="alert">{error}</p>}{notice&&<p className="du-notice" role="status">{notice}</p>}{summary&&<p className="du-summary">{summary}</p>}{lastPdf&&<div className="du-result-continue"><button disabled={busy} onClick={()=>download(lastPdf.bytes,lastPdf.name,'application/pdf')}>Tải PDF</button><button className="du-primary" disabled={busy} onClick={()=>void continueLast()}>Dùng PDF này để tiếp tục</button></div>}
  {tab!=='metadata'&&<p className="du-footnote">CSV bảo vệ ô có thể kích hoạt công thức; kiểm tra dữ liệu/đường dẫn trước khi mở trong ứng dụng khác.</p>}</div>
 </main>
}
