import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sidebarDefaults,resolveSidebarWidths,resizeSidebar,sidebarLimits,CENTER_MIN} from '../src/pdf-sidebar-widths.ts';
test('right rail defaults to 140 percent of prior desktop widths',()=>{
 assert.deepEqual(sidebarDefaults(1440,true),{left:156,right:381});
 assert.deepEqual(sidebarDefaults(1000,true),{left:128,right:347});
 assert.deepEqual(sidebarDefaults(1440,false),{left:172,right:364});
 assert.deepEqual(sidebarDefaults(910,false),{left:125,right:308});
});
test('both drag/keyboard directions clamp independently and preserve center',()=>{
 for(const width of [901,930,1100,1440,1920])for(const advanced of [false,true]){
  const defaults=resolveSidebarWidths(width,sidebarDefaults(width,advanced));
  for(const side of ['left','right'] as const){
   for(const desired of [-999,0,300,9999]){
    const next=resizeSidebar(width,defaults,side,desired);
    assert(next[side]>=sidebarLimits(width,defaults,side).min);
    assert(next[side]<=sidebarLimits(width,defaults,side).max);
    assert(width-next.left-next.right>=CENTER_MIN);
    assert.equal(next[side==='left'?'right':'left'],defaults[side==='left'?'right':'left']);
   }
  }
 }
});
test('resize to narrow desktop clamps without mutating preference; wide restores it',()=>{
 const preferred={left:330,right:550};const narrow=resolveSidebarWidths(901,preferred);
 assert(901-narrow.left-narrow.right>=CENTER_MIN);assert.deepEqual(preferred,{left:330,right:550});
 assert.deepEqual(resolveSidebarWidths(1440,preferred),preferred);
});
