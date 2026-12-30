/** Vietnamese phone-number format matching for local redaction candidates.
 * Raw strings never leave this matching function. */
export type PhoneMatch={start:number;end:number;label:string};
const SEP='[ \\t\\u00a0\\u202f.()\\-\\u2010-\\u2015]{0,4}';
const digits=(count:number)=>'(?:'+SEP+'\\d){'+count+'}';
const national='0'+SEP+'(?:[35789]'+digits(8)+'|2'+digits(9)+')';
const international='(?:\\+'+SEP+'8'+SEP+'4|0'+SEP+'0'+SEP+'8'+SEP+'4)'+SEP+'(?:0'+SEP+')?(?:[35789]'+digits(8)+'|2'+digits(9)+')';
const pattern='\\(?(?:'+international+'|'+national+')\\)?';
const word=/[\p{L}\p{N}_]/u;
const identifierContext=/(?:\b(?:cccd|cmnd|id|mst|passport|tax\s*(?:id|code|number)|account)\b|mã\s*số(?:\s*thuế)?|ma\s*so\s*thue|số\s*định\s*danh|số\s*tài\s*khoản)\s*[:#-]?\s*$/iu;
const phoneContext=/(?:điện\s*thoại|sđt|sdt|phone|mobile|tel|liên\s*hệ)\s*[:#-]?\s*$/iu;
function masked(raw:string){
 const numeric=raw.replace(/\D/g,'');
 const prefix=/^\(?\s*\+/.test(raw)?'+84 ':numeric.startsWith('0084')?'0084 ':'';
 const body=prefix?numeric.slice(prefix.startsWith('+')?2:4):numeric;
 return prefix+'•'.repeat(Math.max(4,body.length-3))+body.slice(-3);
}
function safeBoundary(text:string,start:number,end:number,raw:string){
 const before=text.slice(0,start),after=text.slice(end);
 if((before&&word.test(before.slice(-1)))||(after&&word.test(after[0])))return false;
 // Do not take a phone-looking substring from a larger dotted or dashed
 // identifier. A colon/comma/semicolon or separate labelled phone is fine.
 if(/\d[.\-\u2010-\u2015]$/.test(before)||/^[.\-\u2010-\u2015]\d/.test(after))return false;
 const context=before.slice(-48);
 if(identifierContext.test(context)&&!phoneContext.test(context))return false;
 // Numeric dates with dots/dashes are not phone numbers, even if another
 // numeric suffix pushes the digit count into a valid-looking length.
 if(/^\(?0[1-9][.\-](?:0[1-9]|[12]\d|3[01])[.\-](?:19|20)\d{2}/.test(raw))return false;
 return true;
}
export function findVietnamesePhoneMatches(text:string):PhoneMatch[]{
 const out:PhoneMatch[]=[];
 // A match is confined to one physical text line by the caller. Protect
 // standalone pure usage from accidentally spanning actual line breaks.
 for(const match of text.matchAll(new RegExp(pattern,'gu'))){
  const raw=match[0],start=match.index!,end=start+raw.length;
  if(safeBoundary(text,start,end,raw))out.push({start,end,label:masked(raw)});
 }
 return out;
}
