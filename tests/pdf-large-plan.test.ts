import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {largeProfile,largePages,makeLargeUnits,sameLargePages,partFilename} from '../src/pdf-large-plan.ts';
test('500 page selection: mobile stages 5–10, desktop 10–25, no duplication',()=>{
 for(const bytes of [25*1024*1024,250*1024*1024]){
  for(const mobile of [true,false]){
   const p=largeProfile(bytes,500,'ocr-txt',{mobile,memory:6});
   const pages=largePages('',500,p.maxPages),units=makeLargeUnits(pages,p.batchSize);
   assert.equal(pages.length,500);assert.ok(units.every(u=>u.length<=(mobile?10:25)));
   assert.deepEqual(units.flat(),Array.from({length:500},(_,i)=>i));assert.ok(sameLargePages(units,pages));
   assert.equal(p.maxPixels,mobile?4_500_000:7_000_000)
  }
 }
});
test('range selection normalized, malformed or over-budget inputs rejected',()=>{
 assert.deepEqual(largePages('3-4, 1, 3',5,5),[0,2,3]);
 assert.throws(()=>largePages('',501,500));
 assert.throws(()=>largePages('0,1',500,500));
 assert.throws(()=>largePages('1-501',500,500));
 assert.throws(()=>makeLargeUnits([1,1],5));
 assert.equal(partFilename('ocr-txt',[[0,2]],0),'hepi-ocr-001-trang-1-3.txt');
 assert.equal(partFilename('pdf-images',[[0,2]],0),'hepi-anh-001-trang-1-3.zip');
});
test('real 250-page lightweight PDF can plan every page without exceeding mobile batch cap',async()=>{
 const pdf=await PDFDocument.create();
 for(let i=0;i<250;i++)pdf.addPage([100,100]);
 const bytes=await pdf.save(),opened=await PDFDocument.load(bytes);
 const profile=largeProfile(bytes.byteLength,opened.getPageCount(),'raster-pdf',{mobile:true,memory:6});
 const units=makeLargeUnits(largePages('',opened.getPageCount(),profile.maxPages),profile.batchSize);
 assert.equal(units.length,25);assert.equal(units.flat().length,250);assert.ok(units.every(u=>u.length===10))
});
