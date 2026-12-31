import test from 'node:test';
import assert from 'node:assert/strict';
import {recolorDetectedCovers} from '../src/pdf-cover-color.ts';
test('bulk detected cover recolor changes only linked cover objects across pages',()=>{
 const manual={id:'manual',kind:'cover',color:'#000000'},detected={id:'auto',kind:'cover',color:'#000000',x:0.2,width:0.3},text={id:'text',kind:'text',color:'#000000'};
 const pages=[{id:'p1',overlays:[manual,detected,text]},{id:'p2',overlays:[detected]},{id:'p3',overlays:[manual]}],hits=[{id:'auto',pageId:'p1'},{id:'auto',pageId:'p2'},{id:'text',pageId:'p1'}];
 const next=recolorDetectedCovers(pages,hits,'#ffffff');
 assert.equal(next.changed,2);assert.equal(next.pages[0].overlays[1].color,'#ffffff');
 assert.equal((next.pages[0].overlays[1] as typeof detected).x,0.2);assert.equal(next.pages[0].overlays[0],manual);assert.equal(next.pages[0].overlays[2],text);assert.equal(next.pages[2],pages[2]);assert.equal(detected.color,'#000000');
 assert.equal(recolorDetectedCovers(next.pages,hits,'#ffffff').pages,next.pages);
});
