import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {streamSecureMerge} from '../src/pdf-secure-stream-merge.ts';
import type {ExportSink} from '../src/pdf-large-export.ts';
async function stage(widths:number[]){
 const doc=await PDFDocument.create({updateMetadata:false}),canvas=createCanvas(14,12),ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,14,12);ctx.fillStyle='#000';ctx.fillRect(0,0,7,7);
 const jpeg=await doc.embedJpg(canvas.toBuffer('image/jpeg',94));
 for(const width of widths)doc.addPage([width,100]).drawImage(jpeg,{x:0,y:0,width,height:100});
 return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
}
function memorySink(){
 const parts:BlobPart[]=[];let aborted=false,finished=false;
 const sink:ExportSink={async write(bytes){parts.push(bytes.slice())},async finish(type){finished=true;return{blob:new Blob(parts,{type}),dispose:async()=>{}}},async abort(){aborted=true;parts.length=0}};
 return {sink,get aborted(){return aborted},get finished(){return finished}};
}
test('stream merge preserves image-only page order, dimensions, and valid xref',async()=>{
 const blobs=await Promise.all([stage([101,102]),stage([103])]),progress:number[]=[],read:number[]=[];
 const chunks=blobs.map((blob,i)=>({range:{start:i*2,end:i===0?2:3},pages:i===0?[1,2]:[3],size:blob.size,readBlob:async()=>{read.push(i);return blob}}));
 const mem=memorySink(),out=await streamSecureMerge(chunks,3,{device:{mobile:false,memory:8},sinkFactory:async()=>mem.sink,onProgress:n=>progress.push(n)});
 assert.deepEqual(read,[0,1]);assert.deepEqual(progress,[1,2]);assert(mem.finished&&!mem.aborted);
 const pdf=await PDFDocument.load(await out.blob.arrayBuffer(),{updateMetadata:false});assert.equal(pdf.getPageCount(),3);assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[101,102,103]);assert.equal(pdf.getTitle(),undefined);
 assert.equal(pdf.getPages().every(p=>p.node.Annots()?.size()===undefined||p.node.Annots()?.size()===0),true);
});
test('rejects unsanitized parts and aborts sink without a downloadable partial file',async()=>{
 const raw=await PDFDocument.create({updateMetadata:false}),font=await raw.embedFont(StandardFonts.Helvetica);raw.addPage([100,100]).drawText('secret',{font});
 const blob=new Blob([new Uint8Array(await raw.save())]),mem=memorySink();
 await assert.rejects(streamSecureMerge([{range:{start:0,end:1},pages:[1],blob}],1,{device:{mobile:false,memory:8},sinkFactory:async()=>mem.sink}),/ảnh/);
 assert(mem.aborted&&!mem.finished);
});
test('cancel during serial merge cleans incomplete sink; rejects missing ranges before opening',async()=>{
 const blob=await stage([100]),mem=memorySink(),controller=new AbortController();
 const chunks=[{range:{start:0,end:1},pages:[1],blob},{range:{start:1,end:2},pages:[2],blob}];
 await assert.rejects(streamSecureMerge(chunks,2,{device:{mobile:true,memory:4},signal:controller.signal,sinkFactory:async()=>mem.sink,onProgress:()=>controller.abort()}),{name:'AbortError'});
 assert(mem.aborted&&!mem.finished);
 await assert.rejects(streamSecureMerge(chunks.slice(0,1),2,{device:{mobile:false},sinkFactory:async()=>{throw Error('unexpected sink')}}),/Chưa xử lý/);
});
test('incremental writer accepts only next committed range and cannot finish early',async()=>{
 const {openSecureStreamWriter}=await import('../src/pdf-secure-stream-merge.ts');
 const blob=await stage([100]),mem=memorySink(),writer=await openSecureStreamWriter<number>(2,100000,{device:{mobile:false,memory:8},sinkFactory:async()=>mem.sink});
 const a={range:{start:0,end:1},pages:[1],blob},b={range:{start:1,end:2},pages:[2],blob};
 await assert.rejects(writer.append(b),/thứ tự/);await writer.append(a);await assert.rejects(writer.finish(),/Số trang/);
 await writer.append(b);const output=await writer.finish();await writer.abort();
 assert(mem.finished&&!mem.aborted);assert.equal((await PDFDocument.load(await output.blob.arrayBuffer())).getPageCount(),2);
});
