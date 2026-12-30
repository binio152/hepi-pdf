import test from 'node:test';
import assert from 'node:assert/strict';
import {composeDraftCrop,rotateDraftCrop,uncroppedSize,croppedSize,cropSignature} from '../src/pdf-workspace-math.ts';
const close=(a:number,b:number)=>assert(Math.abs(a-b)<1e-8);
test('multiple crops compose in original rotated view; visible dimensions and reset exact',()=>{
 const first={left:.2,right:.1,top:.1,bottom:0},a=croppedSize(300,400,first),next={left:.1,right:.1,top:0,bottom:.2},combined=composeDraftCrop(first,next),b=croppedSize(a.width,a.height,next);
 close(combined.left,.27);close(combined.right,.17);close(combined.top,.1);close(combined.bottom,.18);
 const restored=uncroppedSize(b.width,b.height,combined);close(restored.width,300);close(restored.height,400);assert.notEqual(cropSignature(first),cropSignature(combined));assert.equal(cropSignature(undefined),'');
});
test('clockwise rotated visible margins and aspect ratio preserved',()=>{
 const crop={left:.2,top:.1,right:.05,bottom:.3},a=rotateDraftCrop(crop)!;assert.deepEqual(a,{left:.3,top:.2,right:.1,bottom:.05});
 assert.deepEqual(rotateDraftCrop(rotateDraftCrop(rotateDraftCrop(a))),crop);
 const normal=croppedSize(300,400,crop),rotated=croppedSize(400,300,a);close(normal.width,rotated.height);close(normal.height,rotated.width);
});
test('invalid or tiny cumulative crop rejected before mutation',()=>{
 assert.throws(()=>composeDraftCrop(undefined,{left:.5,right:.5,top:0,bottom:0}));assert.throws(()=>croppedSize(2,2,{left:.45,right:.45,top:0,bottom:0}));assert.throws(()=>croppedSize(100,100,{left:NaN,right:0,top:0,bottom:0}));
});
