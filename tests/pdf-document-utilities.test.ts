import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFString,PDFDict,StandardFonts,degrees} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
 validateUtilityBudget,UTILITY_MAX_BYTES,UTILITY_MAX_PAGES,inspectDocumentMetadata,editDocumentMetadata,
 inspectUtilityForm,fillUtilityForm,formAsCsv,formAsJson,safeCsvCell,utilityCsv,outlineInventory,outlineCsv,
 linkInventory,linkCsv,pageGeometry,geometryCsv,nativeTextPages,nativeTextStats,nativeStatsCsv,nativeTextCsv,
 compareNativeText,compareCsv,assertReadableUtility
} from '../src/pdf-document-utilities.ts';
const fontData=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const fontBytes=await readFile(new URL('../src/assets/NotoSans-Regular.ttf',import.meta.url));
const open=(bytes:Uint8Array)=>{const options={data:new Uint8Array(bytes),standardFontDataUrl:fontData,useSystemFonts:true,isEvalSupported:false,enableXfa:false};return getDocument(options).promise};
async function synthetic(){
 const doc=await PDFDocument.create();doc.setTitle('Example title');doc.setAuthor('Test owner');doc.setSubject('Sample report');doc.setKeywords(['fixture','local']);doc.setCreator('Fixture tool');doc.setProducer('Fixture producer');doc.setCreationDate(new Date('2020-01-01T00:00:00Z'));doc.setModificationDate(new Date('2020-01-02T00:00:00Z'));
 const f=await doc.embedFont(StandardFonts.Helvetica),p1=doc.addPage([300,400]),p2=doc.addPage([500,300]),p3=doc.addPage([200,200]);
 p1.drawText('Alpha beta 12',{x:30,y:300,size:14,font:f});p2.drawText('Another page',{x:30,y:220,size:14,font:f});
 p2.setRotation(degrees(90));p1.setCropBox(10,20,250,350);
 const root=doc.context.obj({Type:'Outlines',Count:2}),rootRef=doc.context.register(root);
 const first=doc.context.obj({Title:PDFString.of('Chapter one'),Parent:rootRef,Dest:[p1.ref,PDFName.of('Fit')]}),firstRef=doc.context.register(first);
 const child=doc.context.obj({Title:PDFString.of('Subsection'),Parent:firstRef,Dest:[p2.ref,PDFName.of('Fit')]}),childRef=doc.context.register(child);
 first.set(PDFName.of('First'),childRef);first.set(PDFName.of('Last'),childRef);first.set(PDFName.of('Count'),doc.context.obj(1));
 root.set(PDFName.of('First'),firstRef);root.set(PDFName.of('Last'),firstRef);doc.catalog.set(PDFName.of('Outlines'),rootRef);
 const uri=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[30,30,130,50],A:{S:'URI',URI:PDFString.of('https://example.test/local-sample')}}));p1.node.addAnnot(uri);
 const internal=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[30,30,130,50],Dest:[p3.ref,PDFName.of('Fit')]}));p2.node.addAnnot(internal);
 const form=doc.getForm(),name=form.createTextField('name');name.setText('Original');name.setMaxLength(40);name.addToPage(p1,{x:30,y:100,width:180,height:24});
 const check=form.createCheckBox('agree');check.addToPage(p1,{x:30,y:66,width:18,height:18});
 const locked=form.createTextField('locked');locked.setText('Read only');locked.enableReadOnly();locked.addToPage(p1,{x:70,y:65,width:120,height:22});
 // Test XMP remains explicitly separate from common /Info metadata.
 const xmp=doc.context.register(doc.context.stream('<?xpacket begin=""?><sample>separate XMP</sample><?xpacket end="w"?>',{Type:'Metadata',Subtype:'XML'}));doc.catalog.set(PDFName.of('Metadata'),xmp);
 return doc;
}
test('bounded utility size and page budgets, no negative or excess input',()=>{
 assert.doesNotThrow(()=>validateUtilityBudget(1,1));assert.doesNotThrow(()=>validateUtilityBudget(UTILITY_MAX_BYTES,UTILITY_MAX_PAGES));for(const n of [0,-1,Infinity,UTILITY_MAX_BYTES+1])assert.throws(()=>validateUtilityBudget(n));assert.throws(()=>validateUtilityBudget(1,UTILITY_MAX_PAGES+1));
});
test('inspect metadata and edit only requested common fields; clear standard Info, preserve XMP/other data/source',async()=>{
 const original=await (await synthetic()).save(),copy=new Uint8Array(original);
 const meta=await inspectDocumentMetadata(original);assert.equal(meta.values.title,'Example title');assert.equal(meta.values.author,'Test owner');assert.equal(meta.pages,3);assert(meta.hasXmp&&meta.modifiable);assert.match(meta.created,/2020/);assert(meta.warnings.some(v=>v.includes('XMP')));
 const output=await editDocumentMetadata(original,{title:'Tài liệu mới',keywords:'alpha beta'});const updated=await inspectDocumentMetadata(output);
 assert.equal(updated.values.title,'Tài liệu mới');assert.equal(updated.values.keywords,'alpha beta');assert.equal(updated.values.author,meta.values.author);
 const reset=await editDocumentMetadata(output,{},true),cleared=await inspectDocumentMetadata(reset);
 assert.deepEqual(Object.values(cleared.values),['','','','','','']);assert.equal(cleared.created,'');assert.equal(cleared.modified,'');assert(cleared.hasXmp);
 const reloaded=await PDFDocument.load(reset,{updateMetadata:false});assert.equal(reloaded.getPageCount(),3);assert.equal(reloaded.getForm().getTextField('name').getText(),'Original');assert.deepEqual(original,copy);
 await assert.rejects(editDocumentMetadata(original,{unknown:'no'} as never));await assert.rejects(editDocumentMetadata(original,{title:'x'.repeat(4097)}));
});
test('existing form inspection/export JSON/CSV, actual field editing and separate flatten; unchanged source and read-only protection',async()=>{
 const original=await (await synthetic()).save(),copy=new Uint8Array(original);
 const form=await inspectUtilityForm(original);assert.equal(form.fields.length,3);assert(form.canFill);
 const json=JSON.parse(formAsJson(form));assert.equal(json.fields.find((f:{name:string})=>f.name==='name').value,'Original');
 const csv=formAsCsv(form);assert.match(csv,/"name","text","Original"/);assert.match(csv,/"locked","text","Read only","\[\]","true"/);
 const filled=await fillUtilityForm(original,{name:'Bản thử',agree:true},false,{fontBytes});const out=await PDFDocument.load(filled,{updateMetadata:false});assert.equal(out.getForm().getTextField('name').getText(),'Bản thử');assert(out.getForm().getCheckBox('agree').isChecked());
 const flat=await fillUtilityForm(filled,{},true,{fontBytes});const flatDoc=await PDFDocument.load(flat,{updateMetadata:false});assert.equal(flatDoc.getForm().getFields().length,0);assert.equal(flatDoc.getPageCount(),3);
 const reader=await open(flat);try{const rows=await nativeTextPages(reader);assert(rows.some(r=>r.text.includes('Bản thử')))}finally{await reader.destroy()}
 await assert.rejects(fillUtilityForm(original,{locked:'No'},false),{code:'field_readonly'});assert.deepEqual(original,copy);
});
test('reject encrypted, signed and XFA changes; no bypass of unsupported controls',async()=>{
 const signed=await synthetic();signed.catalog.set(PDFName.of('Perms'),signed.context.obj({DocMDP:signed.getPage(0).ref}));const sb=await signed.save({updateFieldAppearances:false});assert(!(await inspectDocumentMetadata(sb)).modifiable);await assert.rejects(editDocumentMetadata(sb,{title:'No'}),{code:'signed_pdf'});await assert.rejects(fillUtilityForm(sb,{},true));
 const xfa=await synthetic();xfa.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'),PDFString.of('sample'));const xb=await xfa.save({updateFieldAppearances:false});assert(!(await inspectDocumentMetadata(xb)).modifiable);await assert.rejects(editDocumentMetadata(xb,{},true),{code:'xfa_unsupported'});await assert.rejects(fillUtilityForm(xb,{},false));
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));await assert.rejects(inspectDocumentMetadata(encrypted));await assert.rejects(inspectUtilityForm(encrypted));
 await assert.rejects(assertReadableUtility({numPages:1,getPermissions:async()=>[]} as never),/mã hóa/);
});
test('outline, links, geometry and native text reports use actual PDF.js parsed structure; no network or target execution',async()=>{
 const bytes=await (await synthetic()).save(),doc=await open(bytes);
 try{
  const geometry=await pageGeometry(doc);assert.deepEqual(geometry.map(x=>[x.page,x.width,x.height,x.rotation,x.orientation]),[[1,250,350,0,'portrait'],[2,300,500,90,'portrait'],[3,200,200,0,'square']]);assert.match(geometryCsv(geometry),/"2","300","500","90","portrait"/);
  const outline=await outlineInventory(doc);assert.deepEqual(outline.map(x=>[x.depth,x.title,x.page]),[[0,'Chapter one',1],[1,'Subsection',2]]);assert.match(outlineCsv(outline),/"1","Subsection","2"/);
  const links=await linkInventory(doc);assert.equal(links.length,2);assert.equal(links[0].target,'https://example.test/local-sample');assert.equal(links[1].destinationPage,3);assert.match(linkCsv(links),/https:\/\/example.test\/local-sample/);
  const pages=await nativeTextPages(doc);assert.equal(pages.length,3);assert.match(pages[0].text,/Alpha beta 12/);assert.equal(pages[1].words,2);assert.equal(pages[2].hasText,false);
  assert.match(nativeStatsCsv(pages),/"2","2","12","true"/);assert.match(nativeTextCsv(pages),/"2","Another page"/);
  const canceled=new AbortController();canceled.abort();await assert.rejects(nativeTextPages(doc,{signal:canceled.signal}),{name:'AbortError'});
 }finally{await doc.destroy()}
});
test('native compare distinguishes exact native text, changed, blank and missing pages; CSV formula injection protected',()=>{
 const a=[nativeTextStats(1,'A B'),nativeTextStats(2,'foo'),nativeTextStats(3,''),nativeTextStats(4,'only')];
 const b=[nativeTextStats(1,'A B'),nativeTextStats(2,'bar'),nativeTextStats(3,'')];
 const rows=compareNativeText(a,b);assert.deepEqual(rows.map(r=>r.status),['same_native_text','different_native_text','no_native_text','only_a']);assert.match(compareCsv(rows),/"4","only_a"/);
 assert.equal(compareNativeText([],b)[0].status,'only_b');
 for(const v of ['=cmd','  +abc','\t-1','@bad','\uFEFF=bad'])assert(safeCsvCell(v).startsWith('"\''));
 assert.equal(safeCsvCell('a,"b"\n'),'"a,""b""\n"');assert.equal(safeCsvCell(12),'"12"');
 assert.match(utilityCsv(['text'],[['=unsafe']]),/"'=unsafe"/);assert.throws(()=>utilityCsv(['x'],Array.from({length:5001},()=>['x'])));
});
