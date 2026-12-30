import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateBatch,batchFilename,withinOutputBudget,MAX_BATCH_FILE_BYTES,MAX_BATCH_INPUT_BYTES,MAX_BATCH_OUTPUT_BYTES,MAX_BATCH_FILES} from '../src/pdf-batch.ts';
test('batch budget rejects empty, too many, oversized single and total, accepts ordinary batch',()=>{
 assert.throws(()=>validateBatch([]));assert.throws(()=>validateBatch(Array.from({length:MAX_BATCH_FILES+1},(_,i)=>({name:i+'.pdf',size:1}))));
 assert.throws(()=>validateBatch([{name:'x.pdf',size:MAX_BATCH_FILE_BYTES+1}]));
 assert.throws(()=>validateBatch([{name:'x.pdf',size:0}]));
 assert.throws(()=>validateBatch([{name:'x.pdf',size:MAX_BATCH_FILE_BYTES},{name:'y.pdf',size:MAX_BATCH_FILE_BYTES},{name:'z.pdf',size:MAX_BATCH_INPUT_BYTES-2*MAX_BATCH_FILE_BYTES+1}]));
 validateBatch([{name:'x.pdf',size:MAX_BATCH_FILE_BYTES},{name:'y.pdf',size:MAX_BATCH_FILE_BYTES}]);
 assert.equal(withinOutputBudget(MAX_BATCH_OUTPUT_BYTES,MAX_BATCH_OUTPUT_BYTES),true);
 assert.equal(withinOutputBudget(MAX_BATCH_OUTPUT_BYTES+1,MAX_BATCH_OUTPUT_BYTES),false);
 assert.equal(withinOutputBudget(0,0),false);
});
test('batch ZIP filenames are flat and unique even for identical input names',()=>{
 assert.equal(batchFilename('../test.pdf',0),'01-.._test-quy-trinh.pdf');
 assert.notEqual(batchFilename('same.pdf',0),batchFilename('same.pdf',1));
 assert(!batchFilename('C:\\folder/x:bad.pdf',2).match(/[\\/:]/));
});
