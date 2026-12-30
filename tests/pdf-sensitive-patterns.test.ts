import test from 'node:test';
import assert from 'node:assert/strict';
import {findSensitiveMatches as find,parseSensitiveTerms,hasUncoveredSensitiveHits,type SensitiveField} from '../src/pdf-sensitive-patterns.ts';
const check=(s:string,field:SensitiveField,expected:string[],customTerms?:string[])=>{
 const hits=find(s,{fields:[field],customTerms});
 assert.deepEqual(hits.map(h=>s.slice(h.start,h.end)),expected,s);
 assert(hits.every(h=>h.field===field&&!expected.some(raw=>h.label===raw)));
};
test('phone compatibility and selected field isolation',()=>{
 check('Phone: 0912 345 678; email: test@example.com','phone',['0912 345 678']);
 check('Phone: 0912 345 678; email: test@example.com','email',['test@example.com']);
 check('CCCD 0912345678; MST: 0312345678','phone',[]);
 check('Phone: 0912345678','tax',[]);
});
test('email common Unicode and ASCII variants, punctuation and invalid boundaries',()=>{
 check('Email: binh.test+note@sub.example.vn, another@domain.org.','email',['binh.test+note@sub.example.vn','another@domain.org']);
 check('Liên hệ: bình@vídụ.vn','email',['bình@vídụ.vn']);
 for(const s of ['a@localhost','a..b@example.com','a@example..com','a@example.com-','a@-example.com','a@example.c','a@foo','@example.com','a@foo.com@evil.vn'])check(s,'email',[]);
});
test('Vietnamese tax code requires an explicit field label; reject other IDs/dates',()=>{
 check('MST: 0312345678; Mã số thuế: 0101234567-001; Tax ID 0309876543002','tax',['0312345678','0101234567-001','0309876543002']);
 check('Tax code: 0312345678; CCCD 031234567890; 0311234567; Phone 0912345678','tax',['0312345678']);
 for(const s of ['MST: 123456789','MST: 031234567891','MST: 0312345678-0012','MST: 0312345678x','MST: 2025-01-02','notmst: 0312345678'])check(s,'tax',[]);
});
test('labeled address value only, stops at next field and does not infer addresses',()=>{
 check('Địa chỉ: 12 Lê Lợi, Q. 1; Email: test@example.com','address',['12 Lê Lợi, Q. 1']);
 check('Address: 12 Main St Email: test@example.com','address',['12 Main St']);
 check('12 Lê Lợi','address',[]);
 check('Address: 123','address',[]);
 check('Address\n12 Main St','address',[]);
});
test('custom exact case-insensitive Unicode with offsets, not accent-insensitive or regex',()=>{
 const s='Tên: BÌNH; Bình; Binh; a.b; axb; bí mật';
 check(s,'custom',['BÌNH','Bình','a.b'],['bình','a.b']);
 check('bí mật\nkhác','custom',[],['bí mật']);
 assert.deepEqual(parseSensitiveTerms('BÌNH\nBình\n  a.b  \n'),['Bình','a.b']);
 assert.throws(()=>parseSensitiveTerms('x'.repeat(161)),/Tối đa/);
 assert.throws(()=>parseSensitiveTerms(Array.from({length:13},(_,i)=>String(i)).join('\n')),/Tối đa/);
});
test('multitype matches in offset order without leaking matched values',()=>{
 const s='Phone: 0912345678; email: t@x.vn; MST 0312345678; secret';
 const hits=find(s,{fields:['phone','email','tax','custom'],customTerms:['secret']});
 assert.deepEqual(hits.map(x=>x.field),['phone','email','tax','custom']);
 assert.deepEqual(hits.map(x=>s.slice(x.start,x.end)),['0912345678','t@x.vn','0312345678','secret']);
 assert(!JSON.stringify(hits).includes('secret'));
});

test('explicit tax labels win over phone in every field selection without hiding unrelated phones',()=>{
 const all:SensitiveField[]=['phone','email','tax','address','custom'];
 for(const label of ['Tax code','Tax number','TAX ID','MST','Mã số thuế','Ma so thue','Tax'+' '.repeat(54)+'code']){
  for(const value of ['0312345678','0312345678-001','0312345678001','0241234567001']){
   const s=label+': '+value+'; Phone: 0312345678; 0912345678';
   for(let mask=0;mask<32;mask++){
    const fields=all.filter((_,i)=>mask&(1<<i)),hits=find(s,{fields,customTerms:['unrelated']});
    assert.deepEqual(hits.map(m=>[m.field,s.slice(m.start,m.end)]),[
     ...(fields.includes('tax')?[['tax',value]]:[]),
     ...(fields.includes('phone')?[['phone','0312345678'],['phone','0912345678']]:[])
    ],JSON.stringify({label,value,fields}));
   }
  }
 }
});


test('uncovered-sensitive export guard respects selected page scope and complete masks',()=>{
 const hits=[{pageId:'page-1',covered:false},{pageId:'page-2',covered:true},{pageId:'page-3',covered:false}];
 const isApplied=(hit:typeof hits[number])=>hit.covered;
 assert.equal(hasUncoveredSensitiveHits(hits,isApplied),true);
 assert.equal(hasUncoveredSensitiveHits(hits,isApplied,new Set(['page-1'])),true);
 assert.equal(hasUncoveredSensitiveHits(hits,isApplied,new Set(['page-2'])),false);
 assert.equal(hasUncoveredSensitiveHits(hits,isApplied,new Set(['page-3','page-2'])),true);
 assert.equal(hasUncoveredSensitiveHits(hits,isApplied,new Set(['unscanned'])),false);
 assert.equal(hasUncoveredSensitiveHits([],isApplied),false);
});
