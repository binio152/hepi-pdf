import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {stageRanges,chunkCurrent,mergeReviewedChunks,packetSize,STAGE_MAX_BYTES,type ReviewedChunk} from '../src/pdf-redact-stages.ts';
async function imagePages(count:number){
 const doc=await PDFDocument.create({updateMetadata:false}),canvas=createCanvas(10,10),ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,10,10);
 const jpeg=await doc.embedJpg(canvas.toBuffer('image/jpeg',94));
 for(let i=0;i<count;i++)doc.addPage([100+i,100]).drawImage(jpeg,{x:0,y:0,width:100+i,height:100});
 return new Blob([new Uint8Array(await doc.save())],{type:'application/pdf'});
}
test('stage plan respects total, contiguous coverage and validated size',()=>{
 assert.deepEqual(stageRanges(251,25).at(-1),{start:250,end:251});
 assert.equal(stageRanges(1500,50).length,30);
 for(const args of [[0,25],[1501,25],[30,6],[30,NaN]])assert.throws(()=>stageRanges(args[0],args[1]));
});
test('changes invalidate only affected snapshots',async()=>{
 const pages=[{}, {}, {}],chunk={range:{start:0,end:2},pages:pages.slice(0,2),blob:await imagePages(2)};
 assert(chunkCurrent(chunk,pages));assert(chunkCurrent(chunk,[pages[0],pages[1],{}]));assert(!chunkCurrent(chunk,[{},pages[1],pages[2]]));
});
test('safe merger ordered image-only pages; no metadata or missing ranges',async()=>{
 const chunks:ReviewedChunk<string>[]=[{range:{start:0,end:2},pages:['a','b'],blob:await imagePages(2)},{range:{start:2,end:3},pages:['c'],blob:await imagePages(1)}];
 const progress:number[]=[],out=await mergeReviewedChunks(chunks,3,{onProgress:n=>progress.push(n)});
 assert.equal(packetSize(chunks),chunks[0].blob.size+chunks[1].blob.size);assert.deepEqual(progress,[1,2]);
 const d=await PDFDocument.load(out,{updateMetadata:false});assert.equal(d.getPageCount(),3);assert.equal(d.getTitle(),undefined);assert.deepEqual(d.getPages().map(p=>p.getWidth()),[100,101,100]);
 await assert.rejects(mergeReviewedChunks(chunks.slice(0,1),3),/Chưa xử lý/);
 await assert.rejects(mergeReviewedChunks(chunks.slice().reverse(),3),/thứ tự/);
 const wrong=await imagePages(2);await assert.rejects(mergeReviewedChunks([chunks[0],{...chunks[1],blob:wrong}],3),/Số trang/);
 const controller=new AbortController();controller.abort();await assert.rejects(mergeReviewedChunks(chunks,3,{signal:controller.signal}),{name:'AbortError'});
 await assert.rejects(mergeReviewedChunks([{...chunks[0],blob:{size:STAGE_MAX_BYTES+1} as Blob}],2),/giới hạn/);
});
test('merge rejects raw source/text/vector/malformed chunks, retains input',async()=>{
 const raw=await PDFDocument.create({updateMetadata:false}),font=await raw.embedFont(StandardFonts.Helvetica);raw.addPage([100,100]).drawText('secret',{font,x:10,y:10,size:10});
 const bytes=await raw.save(),blob=new Blob([new Uint8Array(bytes)]);
 await assert.rejects(mergeReviewedChunks([{range:{start:0,end:1},pages:[{}],blob}],1),/đối tượng ngoài ảnh/);
 assert.equal(blob.size,bytes.byteLength);
});
