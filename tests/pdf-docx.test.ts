import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8} from 'fflate';
import {createTextDocx} from '../src/pdf-docx.ts';
test('editable DOCX is valid package with escaped Vietnamese paragraphs, no external links or original PDF',()=>{
 const doc=unzipSync(createTextDocx('Xin chào Việt Nam & <tài liệu>\n\nDòng thứ hai\u0001\nC:\\tệp'));
 assert.deepEqual(Object.keys(doc).sort(),['[Content_Types].xml','_rels/.rels','word/_rels/document.xml.rels','word/document.xml','word/styles.xml'].sort());
 const xml=strFromU8(doc['word/document.xml']);assert.match(xml,/Xin chào Việt Nam &amp; &lt;tài liệu&gt;/);assert.match(xml,/Dòng thứ hai/);assert.equal((xml.match(/<w:p>/g)||[]).length,4);assert.ok(!xml.includes('\u0001'));assert.ok(!Object.values(doc).some(b=>strFromU8(b).includes('TargetMode="External"')));
});
test('DOCX rejects unbounded input',()=>{assert.throws(()=>createTextDocx('a'.repeat(10_000_001)));assert.throws(()=>createTextDocx('\n'.repeat(100_000)));});
