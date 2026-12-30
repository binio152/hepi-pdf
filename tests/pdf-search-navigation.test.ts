import assert from 'node:assert/strict';
import {test} from 'node:test';
import {searchNavigation,sameSearchCoverage} from '../src/pdf-search-navigation.ts';
const a={id:'a',rotation:0},b={id:'b',rotation:0},c={id:'c',rotation:0};
const hits=[a,b,c].flatMap(p=>[1,2].map(n=>({id:p.id+n,pageId:p.id,sourcePage:p})));
const ids=(v:ReturnType<typeof searchNavigation<typeof a,typeof hits[number]>>)=>v.hitsInOrder.map(h=>h.id);
test('deleted active result is unselected; next from -1 reaches first surviving match',()=>{
 const nav=searchNavigation([b,c],hits,'a1');
 assert.equal(nav.activeIndex,-1);assert.equal(nav.hitsInOrder[nav.activeIndex+1].id,'b1');
 assert.deepEqual(ids(nav),['b1','b2','c1','c2']);
 assert.equal(searchNavigation([b],hits.filter(h=>h.id==='a1'),'a1').activeIndex,-1);
});
test('reorder follows current pages while preserving active ID and stable within-page order',()=>{
 const nav=searchNavigation([c,b,a],hits,'b2');
 assert.deepEqual(ids(nav),['c1','c2','b1','b2','a1','a2']);assert.equal(nav.activeIndex,3);
 assert.deepEqual(hits.map(h=>h.id),['a1','a2','b1','b2','c1','c2']);
});
test('same ID replaced by edit/rotate invalidates its old matches; undo exact page restores',()=>{
 const changed={...b,rotation:90};
 const nav=searchNavigation([a,changed,c],hits,'b2');
 assert.deepEqual(ids(nav),['a1','a2','c1','c2']);assert.equal(nav.activeIndex,-1);
 const restored=searchNavigation([a,b,c],hits,'b2');
 assert.equal(restored.activeIndex,3);
 const blank={id:'blank',rotation:0},duplicate={...a,id:'a-copy'};
 assert.deepEqual(ids(searchNavigation([blank,duplicate,c,a,b],hits,'a1')),['c1','c2','a1','a2','b1','b2']);
});
test('coverage is stale when a new or changed page had no recorded match, reordered exact scope is current',()=>{
 assert.equal(sameSearchCoverage([a,b,c],[c,a,b]),true);
 assert.equal(sameSearchCoverage([a,b,c],[a,b,{...c}]),false);
 assert.equal(sameSearchCoverage([a,b],[a,{...a,id:'copy'},b]),false);
 assert.equal(sameSearchCoverage([a,b],[a,c]),false);
 assert.equal(sameSearchCoverage([a,b],[a]),false);
 assert.equal(sameSearchCoverage([a,b],[a,a]),false);
 assert.equal(sameSearchCoverage([],[]),true);
});
