import React,{useEffect,useRef,useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {DraftCrop} from './pdf-workspace-math';
import type {RedactionMask} from './pdf-redact';
export type SecurePreviewInput={source?:{doc:PDFDocumentProxy};index:number;rotation:number;width:number;height:number;crop?:DraftCrop;overlays:{kind:string;x?:number;y?:number;width?:number;height?:number;color?:string}[]};
/** A current-page-only opaque pixel preview, debounced after commit.
 * Source remains in the editor; final export uses its own full secure raster. */
export function SecurePagePreview({page,editing}:{page:SecurePreviewInput;editing:boolean}){
 const ref=useRef<HTMLCanvasElement>(null),[state,setState]=useState<'pending'|'ready'|'error'>('pending'),[readyToken,setReadyToken]=useState('');
 const masks:RedactionMask[]=page.overlays.filter(o=>o.kind==='cover').map(o=>({page:0,x:o.x!,y:o.y!,width:o.width!,height:o.height!,color:o.color==='#000000'?'#000000':'#ffffff'}));
 const token=JSON.stringify([page.rotation,page.crop,masks]);
 useEffect(()=>{
  const visible=ref.current;if(!visible||editing||!masks.length){setState('pending');return}
  setState('pending');const ctl=new AbortController();
  const timer=setTimeout(async()=>{try{
   const {renderSecurePreviewCanvas}=await import('./pdf-redact');
   const raster=await renderSecurePreviewCanvas({doc:page.source?.doc,index:page.index,rotation:page.rotation,width:page.width,height:page.height,crop:page.crop},masks,ctl.signal);
   try{
    if(ctl.signal.aborted||ref.current!==visible)return;
    visible.width=raster.width;visible.height=raster.height;const ctx=visible.getContext('2d');if(!ctx)throw Error('Không thể hiển thị trang đã che.');ctx.drawImage(raster,0,0);setReadyToken(token);setState('ready')
   }finally{raster.width=raster.height=1}
  }catch{if(!ctl.signal.aborted)setState('error')}},250);
  return()=>{clearTimeout(timer);ctl.abort();visible.width=visible.height=1}
 // token changes only committed visible geometry/masks, not each pointer move.
 },[page.source,page.index,token,editing]);
 if(!masks.length||editing)return null;
 const ready=state==='ready'&&readyToken===token;return <div className="secure-page-preview" aria-live="polite"><canvas ref={ref} width={1} height={1} className="secure-preview-canvas" data-preview-state={ready?'ready':state==='error'?'error':'pending'} style={{visibility:ready?'visible':'hidden'}} aria-label="Ảnh xem trước trang đã che"/><span className="secure-preview-badge">{ready?'Ảnh đã che · trang này':state==='error'?'Chưa dựng được ảnh đã che':'Đang dựng ảnh đã che…'}</span></div>
}
