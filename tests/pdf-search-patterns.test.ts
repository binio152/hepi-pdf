import test from 'node:test';
import assert from 'node:assert/strict';
import {findPdfTextMatches,foldPdfQuery} from '../src/pdf-search-patterns.ts';
test('case insensitive and optional Vietnamese accent folding preserve UTF-16 source offsets',()=>{
 const text='Đọc Việt Nam và Vie\u0323\u0302t Nam.';
 const found=findPdfTextMatches(text,'viet nam',true);
 assert.equal(found.matches.length,2);
 assert.deepEqual(found.matches.map(m=>text.slice(m.start,m.end)),['Việt Nam','Vie\u0323\u0302t Nam']);
 assert.equal(findPdfTextMatches(text,'VIỆT NAM',false).matches.length,2);
 assert.equal(findPdfTextMatches(text,'viet nam',false).matches.length,0);
 assert.equal(findPdfTextMatches(text,'DOC',true).matches.length,1);
 assert.equal(foldPdfQuery('   ĐỌC  VIỆT   ',true),'doc viet');
});
test('whitespace fold, literal queries (not regex), result cap and no overlap',()=>{
 const text='Hepi\u00a0   PDF, hepi PDF, Hepi PDF [literal]';
 const found=findPdfTextMatches(text,'hepi pdf',false,2);
 assert.equal(found.matches.length,2);assert.equal(found.truncated,true);
 assert.equal(text.slice(found.matches[0].start,found.matches[0].end),'Hepi\u00a0   PDF');
 assert.equal(findPdfTextMatches(text,'[literal]',false).matches.length,1);
 assert.equal(findPdfTextMatches('aaaa','aa').matches.length,2);
 assert.deepEqual(findPdfTextMatches('x',' '),{matches:[],truncated:false});
});
