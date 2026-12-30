import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFNumber,PDFArray,degrees,rgb,StandardFonts} from 'pdf-lib';
import {createCanvas} from '@napi-rs/canvas';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {inspectPdf} from '../src/pdf-engine.ts';
import {inspectPageUtilityInputs,runPageUtilities,planPageUtility,parseUtilitySelection,PAGE_UTILITY_TOOLS,PAGE_UTILITY_INPUT_LIMIT,PAGE_UTILITY_SOURCE_PAGES,type UtilityInput,type PageUtilityOptions} from '../src/pdf-page-utilities.ts';
const fonts=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const mm=(v:number)=>v*72/25.4;
async function synthetic(n:number,prefix='P'){
 const doc=await PDFDocument.create();const font=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=1;i<=n;i++){const p=doc.addPage([220+i,330]);p.drawText(prefix+i,{x:30,y:280,font,size:24});}
 return {name:prefix+'.pdf',bytes:await doc.save()};
}
async function texts(bytes:Uint8Array){
 const pdf=await getDocument({data:new Uint8Array(bytes),standardFontDataUrl:fonts,useSystemFonts:true}).promise;
 try{const out=[];for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);out.push((await page.getTextContent()).items.map(v=>'str'in v?v.str:'').join(' ').trim());}return out;}finally{await pdf.destroy()}
}
const one=async(input:UtilityInput,options:PageUtilityOptions)=>{const r=await runPageUtilities([input],options);assert.equal(r.length,1);return r[0]};
const count=async(u:UtilityInput)=> (await inspectPageUtilityInputs([u]))[0].pages.length;

test('ten distinct actions and strict 1-based selection',()=>{
 assert.equal(PAGE_UTILITY_TOOLS.length,10);assert.equal(new Set(PAGE_UTILITY_TOOLS.map(x=>x.id)).size,10);
 assert.deepEqual(parseUtilitySelection('3, 1-2',5),[2,0,1]);
 for(const input of ['','0','2-1','1,1','1, 1-2','1-6','1,,2','1.1','1e3','-1','1;2','1-999999999999999999'])assert.throws(()=>parseUtilitySelection(input,5),{code:'invalid_range'});
});
test('batch duplicate, reverse, interval blank output order and source bytes unchanged',async()=>{
 const source=await synthetic(5),original=new Uint8Array(source.bytes);
 const dup=await one(source,{tool:'duplicate',selection:'2,4',copies:2});
 assert.deepEqual(await texts(dup.bytes),['P1','P2','P2','P2','P3','P4','P4','P4','P5']);
 assert.deepEqual((await inspectPdf(dup.bytes)).map(p=>p.width),[221,222,222,222,223,224,224,224,225]);
 const reversed=await one(source,{tool:'reverse'});assert.deepEqual(await texts(reversed.bytes),['P5','P4','P3','P2','P1']);
 const added=await one(source,{tool:'insertBlank',interval:2,includeLast:false});
 assert.deepEqual(await texts(added.bytes),['P1','P2','','P3','P4','','P5']);
 assert.deepEqual((await inspectPdf(added.bytes)).map(p=>p.width),[221,222,222,223,224,224,225]);
 const all=await one(source,{tool:'insertBlank',interval:1,includeLast:true});assert.equal(all.pageCount,10);assert.deepEqual(source.bytes,original);
});
test('duplex with natural or reversed back order, odd physical final front',async()=>{
 const fronts=await synthetic(3,'F'),backs=await synthetic(2,'B');
 const result=await runPageUtilities([fronts,backs],{tool:'duplex',reverseBacks:true});
 assert.deepEqual(await texts(result[0].bytes),['F1','B2','F2','B1','F3']);
 assert.deepEqual(await texts((await runPageUtilities([fronts,backs],{tool:'duplex',reverseBacks:false}))[0].bytes),['F1','B1','F2','B2','F3']);
 await assert.rejects(runPageUtilities([fronts,await synthetic(1,'B')],{tool:'duplex',reverseBacks:false}),{code:'page_limit'});
});
test('breakpoint and odd/even outputs preserve order, disjoint exact coverage',async()=>{
 const source=await synthetic(7),splits=await runPageUtilities([source],{tool:'breakpoints',breakpoints:'5,2'});
 assert.deepEqual(splits.map(s=>s.filename),['P-trang-1-2.pdf','P-trang-3-5.pdf','P-trang-6-7.pdf']);
 assert.deepEqual(await Promise.all(splits.map(s=>texts(s.bytes))),[['P1','P2'],['P3','P4','P5'],['P6','P7']]);
 const pair=await runPageUtilities([source],{tool:'oddEven'});
 assert.deepEqual(await Promise.all(pair.map(s=>texts(s.bytes))),[['P1','P3','P5','P7'],['P2','P4','P6']]);
 await assert.rejects(runPageUtilities([source],{tool:'breakpoints',breakpoints:'7'}),{code:'invalid_range'});
});
async function coloredRotations(){
 const doc=await PDFDocument.create();
 for(const [i,rotation] of [0,90,180,270].entries()){
  const p=doc.addPage([260,330]);p.setCropBox(20,40,200,240);p.setRotation(degrees(rotation));
  if(i===3)p.node.set(PDFName.of('UserUnit'),PDFNumber.of(2));
  const colors=[rgb(1,0,0),rgb(0,1,0),rgb(0,0,1),rgb(1,1,0)];
  for(let j=0;j<4;j++)p.drawRectangle({x:20+(j%2)*100,y:40+Math.floor(j/2)*120,width:100,height:120,color:colors[j]});
  // Outside visible crop: should never paint in normalized page margins.
  p.drawRectangle({x:0,y:0,width:20,height:40,color:rgb(1,0,1)});
 }
 return{name:'rotated.pdf',bytes:await doc.save()};
}
async function rendered(bytes:Uint8Array,pageNo:number){
 const pdf=await getDocument({data:new Uint8Array(bytes),standardFontDataUrl:fonts,useSystemFonts:true}).promise;
 try{
  const p=await pdf.getPage(pageNo),v=p.getViewport({scale:1}),canvas=createCanvas(Math.ceil(v.width),Math.ceil(v.height)),ctx=canvas.getContext('2d');
  await p.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport:v}).promise;
  return {w:v.width,h:v.height,pixel:(x:number,y:number)=>Array.from(ctx.getImageData(Math.round(x),Math.round(y),1,1).data).slice(0,3)};
 }finally{await pdf.destroy()}
}
test('normalize rotated/cropped/UserUnit to A4 or Letter, content remains correctly oriented and fit',async()=>{
 const source=await coloredRotations(),sourceInfos=await inspectPdf(source.bytes);
 const r=await one(source,{tool:'normalize',paper:'a4',insetMm:8}),infos=await inspectPdf(r.bytes);
 assert.equal(infos.length,4);
 for(let i=0;i<4;i++){
  const src=sourceInfos[i],out=infos[i],sw=src.width,sh=src.height;
  assert(Math.abs(out.width-mm(sw>sh?297:210))<.02);assert(Math.abs(out.height-mm(sw>sh?210:297))<.02);
  const orig=await rendered(source.bytes,i+1),dest=await rendered(r.bytes,i+1),scale=Math.min((dest.w-mm(16))/orig.w,(dest.h-mm(16))/orig.h);
  for(const u of [.25,.75])for(const v of [.25,.75]){
   const expected=orig.pixel(orig.w*u,orig.h*v),actual=dest.pixel((dest.w-orig.w*scale)/2+orig.w*scale*u,(dest.h-orig.h*scale)/2+orig.h*scale*v);
   assert.deepEqual(actual,expected,'rotation '+src.rotation+' quadrant '+u+','+v);
  }
  assert.deepEqual(dest.pixel(4,4),[255,255,255]);
 }
 const letter=await one(await synthetic(2),{tool:'normalize',paper:'letter',insetMm:0});
 assert.deepEqual((await inspectPdf(letter.bytes)).map(p=>[p.width,p.height]),[[612,792],[612,792]]);
});
test('add asymmetric margins retains visible rotated content and physical dimensions',async()=>{
 const source=await coloredRotations(),r=await one(source,{tool:'margins',topMm:7,rightMm:13,bottomMm:3,leftMm:11});
 for(let i=1;i<=4;i++){
  const orig=await rendered(source.bytes,i),dest=await rendered(r.bytes,i);
  assert(Math.abs(dest.w-orig.w-mm(24))<.02);assert(Math.abs(dest.h-orig.h-mm(10))<.02);
  for(const u of [.25,.75])for(const v of [.25,.75])assert.deepEqual(dest.pixel(mm(11)+orig.w*u,mm(7)+orig.h*v),orig.pixel(orig.w*u,orig.h*v));
  assert.deepEqual(dest.pixel(2,2),[255,255,255]);
 }
});
test('2-up/4-up and booklet preserve exact contents and reading-position order',async()=>{
 const source=await synthetic(5);
 const two=await one(source,{tool:'nup',paper:'letter',nup:2,insetMm:7});
 assert.equal(two.pageCount,3);assert.deepEqual(await texts(two.bytes),['P1 P2','P3 P4','P5']);
 assert.deepEqual((await inspectPdf(two.bytes)).map(p=>[p.width,p.height]),[[792,612],[792,612],[792,612]]);
 const four=await one(source,{tool:'nup',paper:'letter',nup:4,insetMm:7});
 assert.equal(four.pageCount,2);assert.deepEqual(await texts(four.bytes),['P1 P2 P3 P4','P5']);
 const book=await one(source,{tool:'booklet',paper:'letter',insetMm:7});
 assert.equal(book.pageCount,4);assert.deepEqual(await texts(book.bytes),['P1','P2','P3','P4 P5']);
 // At 8 pages, every spread order is visible in its text streams.
 const eight=await one(await synthetic(8),{tool:'booklet',paper:'a4',insetMm:8});
 assert.deepEqual(await texts(eight.bytes),['P8 P1','P2 P7','P6 P3','P4 P5']);
});
test('blank/crop geometry and malformed inputs fail closed',async()=>{
 const doc=await PDFDocument.create();doc.addPage([300,400]);const blank={name:'blank.pdf',bytes:await doc.save()};
 const norm=await one(blank,{tool:'normalize',paper:'letter',insetMm:10});assert.deepEqual(await texts(norm.bytes),['']);
 const malformed=await PDFDocument.create();const p=malformed.addPage([200,300]);p.setCropBox(250,350,30,30);
 await assert.rejects(inspectPageUtilityInputs([{name:'bad.pdf',bytes:await malformed.save()}]),{code:'invalid_geometry'});
 await assert.rejects(inspectPageUtilityInputs([{name:'bad.pdf',bytes:new Uint8Array([1,2,3])}]),{code:'invalid_pdf'});
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));
 await assert.rejects(runPageUtilities([{name:'e.pdf',bytes:encrypted}],{tool:'reverse'}),{code:'encrypted_pdf'});
});
test('refuse signed, XFA, AcroForm, annotations, bookmarks and active structures',async()=>{
 const protectedDoc=async(kind:string)=>{
  const d=await PDFDocument.create(),p=d.addPage([200,300]);
  if(kind==='signed')d.catalog.set(PDFName.of('Perms'),d.context.obj({}));
  else if(kind==='form'){const f=d.getForm().createTextField('name');f.addToPage(p,{x:20,y:20,width:80,height:20});}
  else if(kind==='xfa'){d.getForm();d.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'),d.context.obj([]));}
  else if(kind==='annot'){const dict=d.context.obj({Type:'Annot',Subtype:'Link',Rect:[0,0,10,10]});const annots=d.context.obj([d.context.register(dict)]) as PDFArray;p.node.set(PDFName.of('Annots'),annots);}
  else d.catalog.set(PDFName.of(kind),d.context.obj({}));
  return{name:kind+'.pdf',bytes:await d.save()};
 };
 for(const [kind,code] of [['signed','signed_pdf'],['xfa','xfa_unsupported'],['form','interactive_pdf'],['annot','interactive_pdf'],['Outlines','interactive_pdf'],['Names','interactive_pdf'],['OpenAction','interactive_pdf']]){
  const source=await protectedDoc(kind);
  await assert.rejects(inspectPageUtilityInputs([source]),{code});
  await assert.rejects(runPageUtilities([source],{tool:'reverse'}),{code});
 }
});
test('planner budgets and parameters validated without allocating oversized files',async()=>{
 const source=await synthetic(3),info=(await inspectPageUtilityInputs([source]))[0];
 assert.throws(()=>planPageUtility([{...info,byteLength:PAGE_UTILITY_INPUT_LIMIT+1}],{tool:'reverse'}),{code:'file_limit'});
 assert.throws(()=>planPageUtility([{...info,pages:Array.from({length:PAGE_UTILITY_SOURCE_PAGES+1},()=>info.pages[0])}],{tool:'reverse'}),{code:'page_limit'});
 assert.throws(()=>planPageUtility([{...info,pages:Array.from({length:500},()=>info.pages[0])}],{tool:'duplicate',selection:'1-500',copies:5}),{code:'page_limit'});
 assert.throws(()=>planPageUtility([info],{tool:'booklet',paper:'bad' as 'a4',insetMm:2}),{code:'invalid_input'});
 assert.throws(()=>planPageUtility([info],{tool:'margins',topMm:0,bottomMm:0,leftMm:0,rightMm:0}),{code:'invalid_input'});
 assert.throws(()=>planPageUtility([info],{tool:'normalize',paper:'a4',insetMm:NaN}),{code:'invalid_input'});
 assert.throws(()=>planPageUtility([info],{tool:'insertBlank',interval:3,includeLast:false}),{code:'invalid_input'});
 const plan=planPageUtility([info],{tool:'booklet',paper:'a4',insetMm:5});assert.equal(plan[0].pages.length,2);assert.equal(await count(source),3);
});
