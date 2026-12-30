import test from 'node:test';import assert from 'node:assert/strict';import {rotateDraftPage,rotateOverlayRect,rotateOverlayPoint} from '../src/pdf-overlay-rotate.ts';import type {Overlay} from '../src/pdf-engine.ts';
const near=(a:number,b:number)=>assert(Math.abs(a-b)<1e-10);
test('rectangular cover rotates all four corners without shrinking area; inverse restores',()=>{
 const source={x:.1,y:.2,width:.3,height:.25};
 const r=rotateOverlayRect(source,90);near(r.x,.55);near(r.y,.1);near(r.width,.25);near(r.height,.3);
 const inverse=rotateOverlayRect(r,-90);for(const k of ['x','y','width','height'] as const)near(inverse[k],source[k]);
 const two=rotateOverlayRect(source,180),three=rotateOverlayRect(source,270);near(two.x,.6);near(two.y,.55);near(three.x,.2);near(three.y,.6)
});
test('page and crop transform atomic, cover id/color and ink preserved, original unchanged',()=>{
 const mask={kind:'cover' as const,page:0,id:'mask',x:.2,y:.3,width:.25,height:.1,color:'#000000' as const,opacity:1};
 const ink={kind:'ink' as const,page:0,id:'ink',points:[{x:.1,y:.2},{x:.3,y:.4}],width:2};
 const page={rotation:0,width:300,height:400,crop:{left:.1,top:.2,right:.05,bottom:.1},overlays:[mask,ink]};
 const p=rotateDraftPage(page,90);assert.equal(p.width,400);assert.equal(p.height,300);assert.deepEqual(p.crop,{left:.1,top:.1,right:.2,bottom:.05});assert.equal(p.overlays[0].id,'mask');assert.equal((p.overlays[0] as typeof mask).color,'#000000');assert.deepEqual((p.overlays[1] as typeof ink).points,[{x:.8,y:.1},{x:.6,y:.3}]);assert.equal(page.rotation,0);assert.equal(mask.x,.2)
});
test('unsupported text/image fail closed before mutation; zero/invalid region refused',()=>{
 const overlay:Overlay={kind:'text',page:0,x:.1,y:.1,text:'x',size:10};
 assert.throws(()=>rotateDraftPage({rotation:0,width:100,height:100,overlays:[overlay]},90),/chữ hoặc ảnh/);
 assert.throws(()=>rotateOverlayRect({x:.9,y:0,width:.2,height:.2},90));
 assert.deepEqual(rotateOverlayPoint({x:0,y:0},-90),{x:0,y:1});
});
