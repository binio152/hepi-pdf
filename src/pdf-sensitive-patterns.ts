/** Conservative local candidates only: a match is not proof of sensitive data.
 * The caller supplies one geometric line at a time. Labels do not expose raw
 * matched text (phone preserves only the last 3 digits, as in v0.6). */
import {findVietnamesePhoneMatches} from './pdf-phone-patterns.ts';
import {findPdfTextMatches,foldPdfQuery} from './pdf-search-patterns.ts';
export const SENSITIVE_FIELDS=[
 {id:'phone',label:'Số điện thoại'},
 {id:'email',label:'Email'},
 {id:'tax',label:'Mã số thuế (VN)'},
 {id:'address',label:'Địa chỉ có nhãn'},
 {id:'custom',label:'Chữ tùy chọn'}
] as const;
export type SensitiveField=typeof SENSITIVE_FIELDS[number]['id'];
export type SensitiveMatch={start:number;end:number;label:string;field:SensitiveField};
export type SensitiveSelection={fields:readonly SensitiveField[];customTerms?:readonly string[]};
export const MAX_CUSTOM_TERMS=12,MAX_CUSTOM_TERM_LENGTH=160;
/** Narrow export warnings to detected, unmasked hits on the pages being
 * exported. Omitting the scope preserves the whole-document check. */
export function hasUncoveredSensitiveHits<T extends {pageId:string}>(hits:readonly T[],isApplied:(hit:T)=>boolean,pageIds?:ReadonlySet<string>){
 return hits.some(hit=>(!pageIds||pageIds.has(hit.pageId))&&!isApplied(hit));
}
export function parseSensitiveTerms(input:string){
 const terms=[...new Map(input.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean).map(s=>[foldPdfQuery(s),s])).values()];
 if(terms.length>MAX_CUSTOM_TERMS||terms.some(s=>s.length>MAX_CUSTOM_TERM_LENGTH))throw Error('Tối đa 12 cụm chữ, mỗi cụm tối đa 160 ký tự.');
 return terms;
}
const EMAIL=/[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+(?:\.[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+)*@[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?)*\.[\p{L}]{2,63}/gu;
const EMAIL_EDGE=/[\p{L}\p{N}!#$%&'*+/=?^_`{|}~@-]/u;
// Tax codes are candidate only in explicit tax-field context: a bare
// 10-digit number can also be a phone, account or arbitrary identifier.
const TAX=/(?<![\p{L}\p{N}_])(?:mã\s*số\s*thuế|ma\s*so\s*thue|mst|tax\s*(?:id|code|number))\s*[:#-]?\s*(\d{10}(?:\s*[-‐‑–]\s*\d{3}|\d{3})?)(?![\p{L}\p{N}_]|[.\-‐‑–]\d)/giu;
const ADDRESS=/(?<![\p{L}\p{N}_])(?:địa\s*chỉ|dia\s*chi|address)\s*:\s*([^;|\r\n]+)/giu;
const NEXT_LABEL=/(?:\s+|[,·]\s*)(?:sđt|sdt|điện\s*thoại|phone|tel|email|e-mail|mst|mã\s*số\s*thuế|tax\s*id|cccd|cmnd|họ\s*tên|name|ngày\s*sinh|date)\s*:/iu;
export function findSensitiveMatches(text:string,selection:SensitiveSelection):SensitiveMatch[]{
 if(/[\r\n]/u.test(text))return []; // never span physical lines
 const fields=new Set(selection.fields),out:SensitiveMatch[]=[];
 const add=(field:SensitiveField,start:number,end:number,label:string)=>{if(end>start)out.push({field,start,end,label})};
 // Explicit tax context wins even when only phone detection is selected.
 // Compare spans, not number values: an unrelated phone elsewhere remains valid.
 const taxMatches=(fields.has('phone')||fields.has('tax'))?[...text.matchAll(TAX)].map(m=>{
  const raw=m[1],start=m.index!+m[0].length-raw.length;return {raw,start,end:start+raw.length};
 }):[];
 if(fields.has('phone'))for(const m of findVietnamesePhoneMatches(text)){
  if(!taxMatches.some(t=>t.start<m.end&&t.end>m.start))add('phone',m.start,m.end,m.label);
 }
 if(fields.has('email'))for(const m of text.matchAll(EMAIL)){
  const start=m.index!,end=start+m[0].length,before=text[start-1]||'',after=text[end]||'';
  // Reject partial match inside malformed dotted addresses.
  if(EMAIL_EDGE.test(before)||before==='.'||EMAIL_EDGE.test(after)||after==='.'&&/[\p{L}\p{N}.@-]/u.test(text[end+1]||''))continue;
  add('email',start,end,'•••@•••');
 }
 if(fields.has('tax'))for(const m of taxMatches)add('tax',m.start,m.end,'•'.repeat(m.raw.replace(/\D/g,'').length));
 if(fields.has('address'))for(const m of text.matchAll(ADDRESS)){
  const raw=m[1],value=raw.split(NEXT_LABEL)[0].trimEnd();
  const start=m.index!+m[0].length-raw.length;
  // Only values with plausible content; no inference of unlabeled or
  // multiline addresses, and no claim of full address recognition.
  if(value.length>=3&&/[\p{L}]/u.test(value))add('address',start,start+value.length,'Địa chỉ có nhãn');
 }
 if(fields.has('custom'))for(const [index,term] of (selection.customTerms??[]).entries()){
  if(!term.trim()||term.length>MAX_CUSTOM_TERM_LENGTH)continue;
  for(const match of findPdfTextMatches(text,term,false,1000).matches)add('custom',match.start,match.end,'Cụm chữ '+(index+1));
 }
 // Overlap is intentional if a user explicitly selected multiple kinds;
 // dedup exact spans, prioritize classified structured fields.
 const unique=new Map<string,SensitiveMatch>();
 for(const m of out)if(!unique.has(m.start+':'+m.end))unique.set(m.start+':'+m.end,m);
 return [...unique.values()].sort((a,b)=>a.start-b.start||a.end-b.end);
}
