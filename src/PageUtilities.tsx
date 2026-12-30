import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Upload,FileText,Trash2,Eye,Download,AlertCircle,Layers,Rows,Copy,ArrowDownUp,ScanLine,BookOpen,Split,Printer,Maximize2,LayoutGrid} from 'lucide-react';
import {Brand} from './icons';
import {PdfExportPreview} from './PdfExportPreview';
import {PAGE_UTILITY_TOOLS,PAGE_UTILITY_INPUT_LIMIT,planPageUtility,type PageUtilityId,type PageUtilityOptions,type UtilityInputInfo,type UtilityResult} from './pdf-page-utilities';
import type {PageUtilityMessage,PageUtilityRequest} from './pdf-page-utilities.worker';
import './page-utilities.css';
const groups=[{id:'order',name:'Sắp xếp'},{id:'split',name:'Tách tệp'},{id:'print',name:'Khổ giấy & in'}] as const;
const icons={duplicate:Copy,reverse:ArrowDownUp,duplex:ScanLine,insertBlank:Layers,breakpoints:Split,oddEven:Rows,normalize:Printer,margins:Maximize2,nup:LayoutGrid,booklet:BookOpen};
const defaults=(tool:PageUtilityId):PageUtilityOptions=>({tool,selection:'1',copies:1,reverseBacks:true,interval:1,includeLast:false,breakpoints:'1',paper:'a4',insetMm:8,topMm:10,rightMm:10,bottomMm:10,leftMm:10,nup:2});
const size=(n:number)=>(n/1024**2).toFixed(2)+' MiB';
function download(r:UtilityResult){const url=URL.createObjectURL(new Blob([new Uint8Array(r.bytes)],{type:'application/pdf'}));const a=document.createElement('a');a.href=url;a.download=r.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30_000)}
export default function PageUtilities({onClose,initialFile,onContinue}:{onClose:()=>void;initialFile?:File;onContinue?:(blob:Blob,name:string)=>Promise<boolean>}){
 const [group,setGroup]=useState<typeof groups[number]['id']>('order'),[opts,setOpts]=useState<PageUtilityOptions>(()=>defaults('duplicate'));
 const [files,setFiles]=useState<(File|null)[]>([null,null]),[infos,setInfos]=useState<(UtilityInputInfo|null)[]>([null,null]),[working,setWorking]=useState<'inspect'|'run'|null>(null),[progress,setProgress]=useState(''),[error,setError]=useState(''),[results,setResults]=useState<UtilityResult[]>([]),[preview,setPreview]=useState<UtilityResult|null>(null);
 const worker=useRef<Worker|null>(null),generation=useRef(0),busy=useRef(false),inputs=useRef<(HTMLInputElement|null)[]>([]);
 const initialHandled=useRef(false);
 useEffect(()=>{if(initialFile&&!initialHandled.current){initialHandled.current=true;pick(0,initialFile)}},[initialFile]);
 const selected=PAGE_UTILITY_TOOLS.find(t=>t.id===opts.tool)!;
 const slots=opts.tool==='duplex'?2:1;
 useEffect(()=>()=>{generation.current++;worker.current?.terminate()},[]);
 function stop(message='Đã dừng. Không tạo kết quả dở dang.'){
  generation.current++;worker.current?.terminate();worker.current=null;busy.current=false;setWorking(null);setProgress(message);
 }
 function back(){if((working||results.length)&&!window.confirm('Quay lại? Những kết quả chưa tải sẽ mất.'))return;stop('');onClose()}
 function invalidate(){setResults([]);setPreview(null);setProgress('');setError('')}
 function chooseTool(tool:PageUtilityId){if(busy.current)return;setOpts(defaults(tool));invalidate();if(tool!=='duplex'){setFiles(f=>[f[0],null]);setInfos(i=>[i[0],null])}}
 function chooseGroup(id:typeof group){if(busy.current)return;setGroup(id);chooseTool(PAGE_UTILITY_TOOLS.find(t=>t.group===id)!.id)}
 function change<K extends keyof PageUtilityOptions>(key:K,value:PageUtilityOptions[K]){if(busy.current)return;setOpts(old=>({...old,[key]:value}));invalidate()}
 function startWorker(request:PageUtilityRequest,onSuccess:(m:PageUtilityMessage)=>void){
  if(busy.current)return;busy.current=true;setWorking(request.kind);const id=++generation.current;
  try{
   const w=new Worker(new URL('./pdf-page-utilities.worker.ts',import.meta.url),{type:'module'});worker.current=w;
   const done=()=>{w.terminate();if(worker.current===w)worker.current=null;busy.current=false;setWorking(null)};
   w.onmessage=(event:MessageEvent<PageUtilityMessage>)=>{if(id!==generation.current)return;const m=event.data;
    if(m.kind==='progress'){setProgress('Đang xuất '+m.done+'/'+m.total+' tệp');return}
    done();if(m.kind==='error'){setError(m.message);setProgress('');return}onSuccess(m);
   };
   w.onerror=()=>{if(id!==generation.current)return;done();setError('Không thể chạy bộ xử lý PDF. Hãy thử lại với tệp nhỏ hơn.');setProgress('')};
   w.onmessageerror=()=>{if(id!==generation.current)return;done();setError('Không thể nhận kết quả từ bộ xử lý.');setProgress('')};
   w.postMessage(request);
  }catch{busy.current=false;worker.current?.terminate();worker.current=null;setWorking(null);setError('Không thể khởi tạo bộ xử lý PDF.');setProgress('')}
 }
 function pick(index:number,file:File|undefined){
  if(!file||busy.current)return;
  // Clear stale selected source immediately, before awaiting an inspection.
  invalidate();setFiles(old=>old.map((f,i)=>i===index?null:f));setInfos(old=>old.map((v,i)=>i===index?null:v));
  if(!(/\.pdf$/i.test(file.name)||file.type==='application/pdf')||file.size<=0){setError('Chỉ chọn PDF không rỗng.');return}
  if(file.size+(files[1-index]?.size??0)>PAGE_UTILITY_INPUT_LIMIT){setError('Tổng dung lượng tối đa 120 MiB.');return}
  setProgress('Đang kiểm tra PDF…');
  startWorker({kind:'inspect',files:[file]},m=>{if(m.kind!=='inspected'||m.infos.length!==1){setError('Không thể kiểm tra PDF.');setProgress('');return}setFiles(old=>old.map((f,i)=>i===index?file:f));setInfos(old=>old.map((v,i)=>i===index?m.infos[0]:v));setProgress('')});
 }
 function remove(index:number){if(busy.current)return;setFiles(old=>old.map((f,i)=>i===index?null:f));setInfos(old=>old.map((v,i)=>i===index?null:v));invalidate()}
 let plan:ReturnType<typeof planPageUtility>|null=null,planError='';
 if(files.slice(0,slots).every(Boolean)&&infos.slice(0,slots).every(Boolean)){try{plan=planPageUtility(infos.slice(0,slots) as UtilityInputInfo[],opts)}catch(e){planError=e instanceof Error?e.message:String(e)}}
 function run(){
  if(busy.current||!plan)return;const exact=files.slice(0,slots);
  if(exact.some(f=>!f))return;
  if(results.length&&!window.confirm('Tạo lại sẽ thay thế kết quả hiện tại. Tiếp tục?'))return;
  invalidate();setProgress('Đang tạo PDF…');
  startWorker({kind:'run',files:exact as File[],options:{...opts}},m=>{
   if(m.kind!=='result'||!m.results.length){setError('Không nhận được kết quả PDF.');setProgress('');return}setResults(m.results);setProgress('Đã tạo '+m.results.length+' PDF. Xem trước rồi tải.');
  });
 }
 const format=(key:'paper',label:string)=><fieldset className="pu-inline" disabled={!!working}><legend>{label}</legend>{(['a4','letter'] as const).map(v=><button key={v} type="button" aria-pressed={opts[key]===v} onClick={()=>change(key,v)}>{v==='a4'?'A4':'Letter'}</button>)}</fieldset>;
 const numeric=(key:keyof PageUtilityOptions,label:string,min:number,max:number,step=1)=><label className="pu-field" key={key}>{label}<input type="number" disabled={!!working} min={min} max={max} step={step} value={Number.isFinite(opts[key])?String(opts[key]):''} onChange={e=>change(key,e.target.value===''?NaN:Number(e.target.value))}/></label>;
 const textfield=(key:'selection'|'breakpoints',label:string,placeholder:string)=><label className="pu-field">{label}<input type="text" disabled={!!working} maxLength={5000} placeholder={placeholder} value={opts[key]??''} onChange={e=>change(key,e.target.value)}/></label>;
 const checkbox=(key:'reverseBacks'|'includeLast',label:string)=><label className="pu-check"><input type="checkbox" checked={!!opts[key]} disabled={!!working} onChange={e=>change(key,e.target.checked)}/>{label}</label>;
 const n=infos[0]?.pages.length??500;
 return <div className="app home-app pu-shell"><header className="topbar"><button className="brand-button" onClick={back} aria-label="Về trang chủ Hepi PDF"><Brand/></button><span className="header-privacy">Xử lý trực tiếp trên thiết bị</span><button className="btn" onClick={back}><ArrowLeft size={17}/> {initialFile?'Quay lại bản thảo':'Trang chủ'}</button></header>
  <main className="pu-home"><div className="pu-heading"><h1>Công cụ trang PDF</h1><p>Chọn tác vụ và tạo tệp mới. PDF gốc không đổi.</p></div>
   <div className="pu-groups" aria-label="Nhóm công cụ">{groups.map(g=><button type="button" key={g.id} aria-pressed={g.id===group} disabled={!!working} onClick={()=>chooseGroup(g.id)}>{g.name}</button>)}</div>
   <div className="pu-tools" aria-label="Chọn công cụ">{PAGE_UTILITY_TOOLS.filter(t=>t.group===group).map(tool=>{const Icon=icons[tool.id];return <button key={tool.id} aria-pressed={tool.id===opts.tool} disabled={!!working} onClick={()=>chooseTool(tool.id)}><Icon size={23}/><span>{tool.name}</span></button>})}</div>
   {error&&<div role="alert" className="pu-error"><AlertCircle size={18}/>{error}</div>}
   <div className="pu-columns"><section className="pu-card"><h2>1. Chọn PDF</h2><p>Tối đa 120 MiB / 500 trang nguồn. Dàn trang in: tối đa 60 MiB / 250 trang.</p>
    {Array.from({length:slots},(_,index)=><div className="pu-source" key={index}><label>{slots===2?(index===0?'PDF mặt trước':'PDF mặt sau'):'PDF nguồn'}</label><input hidden type="file" accept=".pdf,application/pdf" ref={el=>{inputs.current[index]=el}} onChange={e=>{pick(index,e.target.files?.[0]);e.target.value=''}}/>
     <button className="pu-upload" disabled={!!working} onClick={()=>inputs.current[index]?.click()}><Upload size={20}/>{files[index]?'Chọn lại PDF':'Chọn PDF'}</button>
     {files[index]&&infos[index]&&<div className="pu-file"><FileText size={18}/><div><strong>{files[index]!.name}</strong><small>{infos[index]!.pages.length} trang · {size(files[index]!.size)}</small></div><button className="btn icon-only" disabled={!!working} aria-label={'Bỏ '+files[index]!.name} onClick={()=>remove(index)}><Trash2 size={17}/></button></div>}
    </div>)}
    <p>Không xử lý PDF mã hóa, chữ ký số, XFA, biểu mẫu, chú thích, liên kết, dấu trang hoặc cấu trúc đặc biệt.</p>
   </section>
   <section className="pu-card"><h2>2. {selected.name}</h2><p>{selected.hint}</p>
    {opts.tool==='duplicate'&&<>{textfield('selection','Trang cần nhân đôi','1, 3-5')}{numeric('copies','Số bản bổ sung mỗi trang',1,5)}</>}
    {opts.tool==='duplex'&&<>{checkbox('reverseBacks','Đảo thứ tự tập mặt sau trước khi xen kẽ')}<p>Chọn đúng thứ tự scan. Số mặt sau bằng mặt trước, hoặc ít hơn một nếu trang cuối chỉ có mặt trước.</p></>}
    {opts.tool==='insertBlank'&&<>{numeric('interval','Chèn sau mỗi (trang)',1,n)}{checkbox('includeLast','Chèn thêm nếu nhóm cuối đủ số trang')}<p>Trang trắng có khổ tương ứng với trang ngay trước nó.</p></>}
    {opts.tool==='breakpoints'&&<>{textfield('breakpoints','Tách sau trang','3, 7, 12')}<p>Ví dụ 3, 7 tạo ba tệp: 1–3, 4–7, 8–cuối. Tối đa 20 tệp.</p></>}
    {opts.tool==='oddEven'&&<p>Xuất hai tệp PDF riêng theo vị trí trang trong nguồn.</p>}
    {opts.tool==='normalize'&&<>{format('paper','Khổ giấy')}{numeric('insetMm','Lề mỗi cạnh (mm)',0,50,.5)}<p>Giữ chiều dọc/ngang tương ứng mỗi trang nguồn.</p></>}
    {opts.tool==='margins'&&<div className="pu-form-grid">{numeric('topMm','Trên (mm)',0,100,.5)}{numeric('rightMm','Phải (mm)',0,100,.5)}{numeric('bottomMm','Dưới (mm)',0,100,.5)}{numeric('leftMm','Trái (mm)',0,100,.5)}</div>}
    {opts.tool==='nup'&&<><fieldset className="pu-inline" disabled={!!working}><legend>Trang mỗi mặt giấy</legend>{([2,4] as const).map(v=><button type="button" key={v} aria-pressed={opts.nup===v} onClick={()=>change('nup',v)}>{v} trang</button>)}</fieldset>{format('paper','Khổ giấy')}{numeric('insetMm','Lề & khoảng cách (mm)',0,25,.5)}<p>2 trang: giấy ngang. 4 trang: giấy dọc.</p></>}
    {opts.tool==='booklet'&&<>{format('paper','Khổ giấy ngang')}{numeric('insetMm','Lề & khoảng cách (mm)',0,25,.5)}<p>Thêm ô trắng để đủ bội số 4; in hai mặt, thường lật cạnh ngắn. Kiểm tra một tờ mẫu trước khi in cả tập.</p></>}
    {group==='print'&&<p className="pu-note">Dàn lại phần nội dung đang hiển thị, giữ tỷ lệ và chữ theo nguồn. Không phải xóa thông tin riêng tư; không giữ các lớp tương tác hoặc metadata gốc.</p>}
    {group!=='print'&&<p className="pu-note">Sao chép trang sang PDF riêng; metadata cấp tài liệu không được giữ nguyên.</p>}
    {planError&&<p role="alert" className="pu-error">{planError}</p>}
    {plan&&<p className="pu-plan" role="status">Sẽ tạo {plan.length} PDF · {plan.map(p=>p.pages.length).slice(0,5).join(' + ')}{plan.length>5?' + …':''} trang ({plan.reduce((s,p)=>s+p.pages.length,0)} tổng)</p>}
    <div className="pu-actions"><button className="btn primary" disabled={!!working||!plan} onClick={run}>{working==='run'?'Đang tạo…':'Tạo PDF mới'}</button>{working&&<button className="btn" onClick={()=>stop()}>Dừng</button>}</div>
   </section></div>
   {(progress||results.length>0)&&<section className="pu-card"><h2>3. Kiểm tra kết quả</h2><p role="status">{progress}</p><ul className="pu-results">{results.map((r,i)=><li key={i}><FileText size={18}/><div><strong>{r.filename}</strong><small>{r.pageCount} trang · {size(r.bytes.byteLength)}</small></div><button className="btn" onClick={()=>setPreview(r)} aria-label={'Xem '+r.filename}><Eye size={17}/> Xem</button><button className="btn" onClick={()=>download(r)} aria-label={'Tải '+r.filename}><Download size={17}/> Tải</button></li>)}</ul>{results.length>0&&<button className="btn" onClick={()=>{setResults([]);setPreview(null);setProgress('Đã dọn kết quả.')}}>Dọn kết quả</button>}</section>}
  </main>{preview&&<PdfExportPreview bytes={preview.bytes} pageCount={preview.pageCount} filename={preview.filename} onClose={()=>setPreview(null)} onDownload={()=>{download(preview);setPreview(null)}} onContinue={onContinue?()=>void onContinue(new Blob([new Uint8Array(preview.bytes)],{type:'application/pdf'}),preview.filename):undefined}/>}
 </div>;
}
