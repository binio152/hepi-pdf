import test from 'node:test';
import assert from 'node:assert/strict';
import {isTransientLargeError,retryLargeOperation} from '../src/pdf-large-retry.ts';
test('retry transient network errors with strict bounded backoff',async()=>{
 let calls=0;const waits:number[]=[],notices:number[]=[];
 const value=await retryLargeOperation(async()=>{if(++calls<4)throw new TypeError('Failed to fetch dynamically imported module');return 'ok'},{
  online:()=>false,wait:async(ms)=>{waits.push(ms)},onRetry:n=>{assert.equal(n.offline,true);notices.push(n.attempt)}
 });
 assert.equal(value,'ok');assert.equal(calls,4);assert.deepEqual(waits,[500,1500,4000]);assert.deepEqual(notices,[1,2,3]);
});
test('non-transient, quota, invalid document and abort errors never retry',async()=>{
 for(const e of [new DOMException('full','QuotaExceededError'),new DOMException('cancel','AbortError'),Error('Tiến trình đã lưu không hợp lệ hoặc bị hỏng.'),Error('PDF được mã hóa'),Error('Không thể xác nhận OCR cũ đã đóng.')]){
  assert.equal(isTransientLargeError(e),false);let count=0;await assert.rejects(()=>retryLargeOperation(async()=>{count++;throw e},{wait:async()=>{throw Error('unexpected wait')}}));assert.equal(count,1)
 }
});
test('bounded retries stop at three; cancellation while waiting blocks rerun',async()=>{
 let n=0;await assert.rejects(()=>retryLargeOperation(async()=>{n++;throw new DOMException('offline','NetworkError')},{wait:async()=>{}}));assert.equal(n,4);
 const c=new AbortController();n=0;await assert.rejects(()=>retryLargeOperation(async()=>{n++;throw new DOMException('offline','NetworkError')},{signal:c.signal,wait:async()=>{c.abort()}}),{name:'AbortError'});assert.equal(n,1)
});
