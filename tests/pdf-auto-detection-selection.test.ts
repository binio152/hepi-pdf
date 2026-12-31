import test from 'node:test';
import assert from 'node:assert/strict';
import {planImageOcr} from '../src/pdf-ocr-regions.ts';
import {selectionBox,selectedByBox,selectedByClick} from '../src/pdf-page-selection.ts';
import {OCR_PAGE_LIMIT,scanSequential} from '../src/pdf-scan-batches.ts';
const ops={save:1,restore:2,transform:3,paintImageXObject:4,paintInlineImageXObject:5,paintImageMaskXObject:6,paintImageMaskXObjectGroup:7,paintInlineImageXObjectGroup:8,paintImageXObjectRepeat:9,paintImageMaskXObjectRepeat:10,paintSolidColorImageMask:11,paintFormXObjectBegin:12,paintFormXObjectEnd:13,beginGroup:14,endGroup:15,beginAnnotation:16,endAnnotation:17,paintXObject:18};
const viewport={width:100,height:100,convertToViewportPoint:(x:number,y:number)=>[x,100-y]};
test('native text skips OCR, scan-only and complex mixed pages fall back to full OCR',()=>{
 assert.equal(planImageOcr(40,[],[],ops,viewport).kind,'none');
 assert.equal(planImageOcr(0,[],[],ops,viewport).kind,'full');
 assert.equal(planImageOcr(40,[ops.paintImageXObjectRepeat],[],ops,viewport).kind,'full');
 assert.equal(planImageOcr(40,[ops.paintFormXObjectBegin,ops.paintImageXObject],[],ops,viewport).kind,'full');
});
test('simple raster region is transformed into rotated normalized viewport coordinates',()=>{
 const cmds=[ops.save,ops.transform,ops.paintImageXObject,ops.restore],args=[[],[30,0,0,20,10,40],[],[]];
 const result=planImageOcr(35,cmds,args,ops,viewport);assert.equal(result.kind,'regions');assert.equal(result.regions.length,1);
 const r=result.regions[0];assert(Math.abs(r.x-.085)<1e-9);assert(Math.abs(r.y-.385)<1e-9);assert(Math.abs(r.width-.33)<1e-9);assert(Math.abs(r.height-.23)<1e-9);
 const rotated=planImageOcr(35,cmds,args,ops,{width:100,height:100,convertToViewportPoint:(x,y)=>[y,x]});assert.equal(rotated.kind,'regions');assert(Math.abs(rotated.regions[0].x-.385)<1e-9);
});
test('ctrl toggle, range across groups and marquee intersection preserve document order',()=>{
 const ids=['a','b','c','d','e'];
 assert.deepEqual([...selectedByClick(ids,new Set(),'a',undefined,'c',{toggle:true,range:false},false)],['a','c']);
 assert.deepEqual([...selectedByClick(ids,new Set(['a','c']),'c','c','c',{toggle:true,range:false},true)],['a']);
 assert.deepEqual([...selectedByClick(ids,new Set(),'a','b','e',{toggle:false,range:true},true)],['b','c','d','e']);
 const box=selectionBox({x:100,y:190},{x:0,y:10});
 assert.deepEqual([...selectedByBox(box,[{id:'a',rect:{left:20,right:80,top:0,bottom:80}},{id:'b',rect:{left:20,right:80,top:90,bottom:170}},{id:'c',rect:{left:20,right:80,top:200,bottom:270}}])],['a','b']);
});
test('500 logical pages flow serially through five bounded OCR calls without user selection',async()=>{
 const ids=Array.from({length:500},(_,i)=>i),done:number[]=[];
 for(let offset=0;offset<ids.length;offset+=OCR_PAGE_LIMIT)await scanSequential(ids.slice(offset,offset+OCR_PAGE_LIMIT),async i=>{done.push(i)},{yieldControl:async()=>{}});
 assert.deepEqual(done,ids);
});
