import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectBlankPixels} from '../src/pdf-blank-math.ts';
function white(){return new Uint8ClampedArray(100*100*4).fill(255)}
test('pure white and transparent white are candidates',()=>{
 const img=white();assert.equal(inspectBlankPixels(img,100,100).likelyBlank,true);
 img[0]=img[1]=img[2]=img[3]=0;assert.equal(inspectBlankPixels(img,100,100).likelyBlank,true);
});
test('single dark, faint, coloured mark excludes candidate',()=>{
 for(const v of [0,250]){const img=white();img[0]=v;assert.equal(inspectBlankPixels(img,100,100).likelyBlank,false)}
});
test('small near-white noise allowed, diffuse faint texture rejected',()=>{
 const img=white();img[0]=252;assert.equal(inspectBlankPixels(img,100,100).likelyBlank,true);
 for(let i=0;i<25;i++)img[i*4]=253;
 assert.equal(inspectBlankPixels(img,100,100).likelyBlank,false);
 const offwhite=white();offwhite.fill(254);for(let i=3;i<offwhite.length;i+=4)offwhite[i]=255;
 assert.equal(inspectBlankPixels(offwhite,100,100).likelyBlank,false);
});
