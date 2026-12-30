import test from 'node:test';
import assert from 'node:assert/strict';
import {preflightNativeWorker} from '../src/pdf-native-worker-preflight.ts';
import {retryLargeOperation,isTransientLargeError} from '../src/pdf-large-retry.ts';
const url='/assets/pdf-native-split.worker.test.js',page='https://local.example/';
const ok=()=>new Response('/* worker */',{headers:{'content-type':'text/javascript'}});
test('first two static native worker network failures retry, then warm exact asset only',async()=>{
 let calls=0,retries=0;
 const req:typeof fetch=async(input,options)=>{assert.equal(input,'https://local.example'+url);assert.equal(options?.credentials,'same-origin');assert.equal(options?.redirect,'error');assert.equal(options?.cache,'force-cache');calls++;if(calls===1)throw new TypeError('Failed to fetch');if(calls===2)return new Response('',{status:503});return ok()};
 await retryLargeOperation(()=>preflightNativeWorker(url,page,undefined,req),{wait:async()=>{},onRetry:()=>retries++});assert.equal(calls,3);assert.equal(retries,2)
});
test('no retry on 403, 404, MIME, empty payload, cross-origin or user abort',async()=>{
 for(const response of [new Response('',{status:403}),new Response('',{status:404}),new Response('<html>',{headers:{'content-type':'text/html'}}),new Response('',{headers:{'content-type':'text/javascript'}})]){
  let calls=0;
  await assert.rejects(()=>retryLargeOperation(()=>preflightNativeWorker(url,page,undefined,async()=>{calls++;return response}),{wait:async()=>{}}),e=>!isTransientLargeError(e));assert.equal(calls,1)
 }
 await assert.rejects(()=>preflightNativeWorker('https://other.invalid/a.js',page,undefined,async()=>{throw Error('unexpected fetch')}));
 const cancel=new AbortController();cancel.abort();await assert.rejects(()=>preflightNativeWorker(url,page,cancel.signal,async()=>{throw Error('unexpected fetch')}),{name:'AbortError'});
 const active=new AbortController();await assert.rejects(()=>preflightNativeWorker(url,page,active.signal,async(_url,options)=>{active.abort();assert.equal(options?.signal?.aborted,true);throw new DOMException('aborted','AbortError')}),{name:'AbortError'})
});
