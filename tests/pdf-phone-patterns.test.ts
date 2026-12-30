import test from 'node:test';
import assert from 'node:assert/strict';
import {findVietnamesePhoneMatches as find} from '../src/pdf-phone-patterns.ts';
test('Vietnamese mobile and landline formats, local and international with separators',()=>{
 for(const text of ['0912345678','035 123 4567','(0789) 123-456','+84 912 345 678','(+84) 912.345.678','0084-912-345-678','+84 (0) 912 345 678','024 1234 5678','(028) 1234-5678','(+84 24) 1234 5678','0084 28 1234 5678','SĐT: 0912\u00a0345\u202f678','05‐123‐45678']){
  const [match]=find(text);assert(match,text);assert.match(match.label,/•+/);assert(!/\d{7}/.test(match.label),text);assert(match.end>match.start);
 }
 const many=find('Phone: 0981234567; (028) 1234 5678');assert.equal(many.length,2);
});
test('reject dates, explicit IDs/tax numbers, embedded identifiers and longer digit runs',()=>{
 for(const text of ['2025-12-26','03/07/2025','03-07-2025-123','CCCD: 0912345678','CMND 0981234567','MST 02412345678','Tax code: 0312345678','Tax number: 0312345678','Ma so thue: 0312345678','ID 0912345678','Số định danh: 0912345678','x0912345678','0912345678x','009123456789','09123456789','123-0912345678','0912345678-99','0912\n345678','0123456789']){
  assert.deepEqual(find(text),[],text);
 }
 assert.equal(find('CCCD 123456789012; SĐT: 0912345678').length,1);
});
