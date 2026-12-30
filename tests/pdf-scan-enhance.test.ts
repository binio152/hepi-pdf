import test from 'node:test';
import assert from 'node:assert/strict';
import {enhanceScanPixels} from '../src/pdf-scan-enhance.ts';
import {inspectPhoto} from '../src/pdf-photo.ts';
function photo(){const w=256,h=128,data=new Uint8ClampedArray(w*h*4);for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i+=4){const bg=x<128?120:190,gray=y>50&&y<65?bg-22:bg;data[i]=data[i+1]=data[i+2]=gray;data[i+3]=255}return {w,h,data}}
test('optional grayscale and none preserve geometry; none preserves exact pixels',()=>{
 const {w,h,data}=photo();data[0]=255;data[1]=0;data[2]=0;const original=new Uint8ClampedArray(data);
 enhanceScanPixels(data,w,h,'none');assert.deepEqual(data,original);
 enhanceScanPixels(data,w,h,'grayscale');assert.equal(data[0],54);assert.equal(data[1],54);assert.equal(data[2],54);assert.equal(data.length,original.length);
});
test('contrast and binary increase legibility in both dim and bright halves',()=>{
 for(const mode of ['contrast','binary'] as const){const {w,h,data}=photo();enhanceScanPixels(data,w,h,mode);for(const x of [30,220]){const bg=data[(15*w+x)*4],ink=data[(58*w+x)*4];assert.ok(bg>=240);assert.ok(bg-ink>100)}}
});
test('RGBA transparency, malformed dimensions and caps',()=>{
 const data=new Uint8ClampedArray([0,0,0,0]);enhanceScanPixels(data,1,1,'grayscale');assert.deepEqual([...data],[255,255,255,255]);
 assert.throws(()=>enhanceScanPixels(data,2,2,'contrast'));assert.throws(()=>enhanceScanPixels(data,8193,1,'contrast'));
});
test('JPEG EXIF orientation and SOF header inspected, malformed dimensions rejected',()=>{
 const data=new Uint8Array([0xff,0xd8,0xff,0xe1,0,34,69,120,105,102,0,0,0x49,0x49,42,0,8,0,0,0,1,0,0x12,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0,0xff,0xc0,0,8,8,0,100,0,200,1,0xff,0xda]);
 assert.deepEqual(inspectPhoto(data,'image/jpeg'),{width:200,height:100,orientation:6});assert.throws(()=>inspectPhoto(data.subarray(0,30),'image/jpeg'));
});
