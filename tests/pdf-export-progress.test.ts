import test from 'node:test';
import assert from 'node:assert/strict';
import {displayedSecurePages,exportPercentage} from '../src/pdf-export-progress.ts';
import {secureStageSize,secureMergeBudget} from '../src/pdf-secure-job-identity.ts';
import {stageRanges} from '../src/pdf-redact-stages.ts';
const MiB=1024**2;
test('render progress starts as indeterminate and advances after first page before checkpoint',()=>{
 assert.equal(displayedSecurePages(300,0,null,true),undefined);
 assert.deepEqual(displayedSecurePages(300,0,1,true),{done:1,total:300});
 assert.equal(exportPercentage({done:1,total:300}),'0.3%');
 assert.deepEqual(displayedSecurePages(300,5,7,true),{done:7,total:300});
 assert.deepEqual(displayedSecurePages(300,5,7,false),{done:5,total:300});
 assert.deepEqual(displayedSecurePages(300,5,null,true),{done:5,total:300});
 assert.deepEqual(displayedSecurePages(300,300,400,true),{done:300,total:300});
});
test('size adapts to source density, mixed edits and conservative 4GB/8GB modes',()=>{
 for(const [memory,mobile] of [[4,true],[8,false]] as const){
  const light=secureStageSize(20*MiB,300,memory,mobile);
  const medium=secureStageSize(62*MiB,300,memory,mobile);
  const dense=secureStageSize(230*MiB,300,memory,mobile);
  const mixed=secureStageSize(20*MiB,300,memory,mobile,true);
  assert(light>=medium&&medium>=dense&&mixed<light);
  for(const size of [light,medium,dense,mixed,1,2]){
   const ranges=stageRanges(301,size);assert.equal(ranges[0].start,0);assert.equal(ranges.at(-1)?.end,301);
   assert.equal(ranges.reduce((n,r)=>n+r.end-r.start,0),301);
   assert(ranges.every((r,i)=>r.end-r.start<=size&&(!i||ranges[i-1].end===r.start)));
  }
 }
 assert(secureStageSize(62*MiB,300,4,true)<secureStageSize(62*MiB,300,8,false));
 assert.equal(secureMergeBudget(4,true),30*MiB);
 assert.equal(secureMergeBudget(8,false),80*MiB);
 assert.equal(secureStageSize(300*MiB,300,4,true),1);
});
