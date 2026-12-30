import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRenderSize,normalizeRotation,MAX_CANVAS_PIXELS,MAX_CANVAS_SIDE,checkAbort} from '../src/pdf-render-math.ts';
test('fit requested scale and thumbnail limits, preserve ratio and valid dimensions',()=>{
 const native=calculateRenderSize(612,792,{scale:1});assert.deepEqual(native,{width:612,height:792,scale:1,pageWidth:612,pageHeight:792});
 const thumb=calculateRenderSize(612,792,{scale:3,maxWidth:150,maxHeight:200});assert.equal(thumb.width,150);assert(thumb.height<=200);assert(Math.abs(thumb.height/thumb.width-792/612)<.01);
});
test('bound side and pixel area even for huge, tall, narrow and invalid requests',()=>{
 for(const [w,h] of [[100000,100000],[1,10000000],[10000000,1],[4000,5000],[612,792]]){
  const result=calculateRenderSize(w,h,{scale:100,maxWidth:50000,maxHeight:50000,maxPixels:Number.MAX_SAFE_INTEGER});
  assert(result.width>=1&&result.height>=1);assert(result.width<=MAX_CANVAS_SIDE&&result.height<=MAX_CANVAS_SIDE);assert(result.width*result.height<=MAX_CANVAS_PIXELS);
 }
 const cap=calculateRenderSize(10000000,.0001,{scale:1,maxPixels:5});assert(cap.width*cap.height<=5);
 assert.throws(()=>calculateRenderSize(0,100));assert.throws(()=>calculateRenderSize(Infinity,100));
});
test('relative rotation normalization and AbortError',()=>{
 assert.equal(normalizeRotation(-90),270);assert.equal(normalizeRotation(450),90);assert.equal(normalizeRotation(360),0);
 assert.throws(()=>normalizeRotation(45));const controller=new AbortController();controller.abort();assert.throws(()=>checkAbort(controller.signal),e=>e instanceof DOMException&&e.name==='AbortError');
});

test('text assembler preserves styled word fragments and physical gaps without corrupting words',async()=>{
 const {PdfTextAssembler}=await import('../src/pdf-render-math.ts');
 const text=new PdfTextAssembler();
 const frag=(str:string,x:number,y:number,width:number,hasEOL=false)=>({str,width,height:10,transform:[10,0,0,10,x,y],dir:'ltr',hasEOL});
 text.push(frag('Hep',10,100,15));
 text.push(frag('i',25.05,100,3));
 text.push(frag('PDF',32,100,18,true));
 text.push(frag('Second line',10,80,52,true));
 assert.equal(text.finish(),'Hepi PDF\nSecond line');
});
