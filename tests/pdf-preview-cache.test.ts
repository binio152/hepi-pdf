import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PreviewDraftCache,MAX_PREVIEW_CACHE_BYTES,type PdfPreviewDraft} from '../src/pdf-preview-cache.ts';
const draft:PdfPreviewDraft={bytes:new Uint8Array([1,2,3]),filename:'test.pdf',pageCount:3,initialPage:0,fullDocument:true};
test('one exact draft, same bytes when navigating, settings or page changes invalidate',()=>{
 const c=new PreviewDraftCache(),pages={},key={pages,settings:'a'};
 c.put(key,draft);assert.equal(c.get({pages,settings:'a'},2)?.bytes,draft.bytes);assert.equal(c.get(key,2)?.initialPage,2);
 assert.equal(c.get({pages:{},settings:'a'},2),null);assert.equal(c.get({pages,settings:'b'},2),null);
 c.invalidate({pages,settings:'b'});assert.equal(c.get(key,2),null);
 c.put(key,{...draft,fullDocument:false});assert.equal(c.get(key,2)?.initialPage,0);c.clear();assert.equal(c.get(key,0),null);
});
test('privacy/null key and large results are not retained',()=>{
 const c=new PreviewDraftCache(),key={pages:{},settings:'a'};
 c.put(null,draft);assert.equal(c.get(key,0),null);
 c.put(key,{...draft,pageCount:251});assert.equal(c.get(key,0),null);
 c.put(key,{...draft,bytes:new Uint8Array(MAX_PREVIEW_CACHE_BYTES+1)});assert.equal(c.get(key,0),null);
});
