/** Fold Unicode in grapheme clusters so original UTF-16 offsets remain
 * accurate even with decomposed accents and lower-case expansions. */
export type TextMatch={start:number;end:number};
type Folded={text:string;starts:number[];ends:number[]};
const marks=/\p{M}/gu;
function foldClusters(input:string,accentInsensitive:boolean):Folded{
 let text='';const starts:number[]=[],ends:number[]=[];
 const append=(value:string,start:number,end:number)=>{for(let i=0;i<value.length;i++){
  const char=value[i];
  if(/\s/u.test(char)){if(text.endsWith(' ')){ends[ends.length-1]=end;continue}text+=' ';starts.push(start);ends.push(end)}
  else{text+=char;starts.push(start);ends.push(end)}
 }};
 // A base codepoint plus combining marks covers canonical Vietnamese
 // decompositions without relying on a locale-specific browser API.
 const clusters=Array.from(input.matchAll(/\P{M}\p{M}*|\p{M}+/gu));
 for(const cluster of clusters){
  const start=cluster.index!,end=start+cluster[0].length;
  let value=cluster[0].normalize(accentInsensitive?'NFD':'NFC').toLowerCase();
  if(accentInsensitive)value=value.replace(marks,'').replace(/đ/g,'d');
  append(value,start,end)
 }
 return {text,starts,ends};
}
export function foldPdfQuery(query:string,accentInsensitive=false){return foldClusters(query,accentInsensitive).text.trim()}
export function findPdfTextMatches(text:string,query:string,accentInsensitive=false,maxResults=1000):{matches:TextMatch[];truncated:boolean}{
 const needle=foldPdfQuery(query,accentInsensitive);if(!needle)return {matches:[],truncated:false};
 const folded=foldClusters(text,accentInsensitive),matches:TextMatch[]=[];
 let at=0;
 while(at<folded.text.length){
  const position=folded.text.indexOf(needle,at);if(position<0)break;
  if(matches.length>=maxResults)return {matches,truncated:true};
  const start=folded.starts[position],end=folded.ends[position+needle.length-1];
  if(start!==undefined&&end!==undefined&&end>start)matches.push({start,end});
  at=position+Math.max(1,needle.length);
 }
 return {matches,truncated:false};
}
