import test from 'node:test';
import assert from 'node:assert/strict';
import {cropLimits,maxCropMargin,setCropMargin,dragCropMargins} from '../src/pdf-crop-drag.ts';
import {composeDraftCrop,rotateDraftCrop,croppedSize} from '../src/pdf-workspace-math.ts';
const empty={left:0,top:0,right:0,bottom:0},limits=cropLimits(300,400);
test('edge delta follows pointer normalized to preview, relative to original draft',()=>{
 assert.deepEqual(dragCropMargins(empty,'left',20,100,limits),{...empty,left:20});
 assert.deepEqual(dragCropMargins({...empty,right:30},'right',-10,0,limits),{...empty,right:40});
 assert.deepEqual(dragCropMargins(empty,'top-left',12.345,25.678,limits),{...empty,left:12.35,top:25.68})
});
test('asymmetric crop clamped to opposite side and minimum visible region; no crossing',()=>{
 const m={...empty,right:20,bottom:25};
 assert.equal(maxCropMargin(m,'left',limits),70);assert.equal(dragCropMargins(m,'left',200,0,limits).left,70);
 assert.equal(dragCropMargins(m,'top',0,300,limits).top,65);
 assert.equal(setCropMargin(m,'left',-10,limits).left,0);
 assert.equal(maxCropMargin(empty,'left',cropLimits(1,400)),0);
});
test('moving frame preserves size and stops at page edges',()=>{
 const m={left:15,right:25,top:10,bottom:20};const n=dragCropMargins(m,'move',200,-200,limits);
 assert.deepEqual(n,{left:40,right:0,top:0,bottom:30});
 assert.equal(n.left+n.right,m.left+m.right);assert.equal(n.top+n.bottom,m.top+m.bottom);
});
test('crop on rotated/cropped base remains normalized and composes once',()=>{
 const base={left:.2,right:.1,top:.1,bottom:0},rot=rotateDraftCrop(base)!;
 const size=croppedSize(400,300,rot),draft=dragCropMargins(empty,'bottom-right',-10,-20,cropLimits(size.width,size.height));
 const fractions=Object.fromEntries(Object.entries(draft).map(([k,v])=>[k,v/100])) as typeof base;
 const composed=composeDraftCrop(rot,fractions),actual=croppedSize(400,300,composed),expected=croppedSize(size.width,size.height,fractions);
 assert(Math.abs(actual.width-expected.width)<1e-8);assert(Math.abs(actual.height-expected.height)<1e-8);
});
