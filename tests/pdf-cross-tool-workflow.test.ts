import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFString,PDFDict,StandardFonts} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {unzipSync,strFromU8} from 'fflate';
import {runPageUtilities,type PageUtilityOptions} from '../src/pdf-page-utilities.ts';
import {editDocumentMetadata,inspectDocumentMetadata,fillUtilityForm,inspectUtilityForm,nativeTextPages,compareNativeText} from '../src/pdf-document-utilities.ts';
import {mergePdfs,inspectPdf,extractPages,addPageNumbers,addWatermark} from '../src/pdf-engine.ts';
import {runPdfWorkflow} from '../src/pdf-workflow.ts';
import {createTextDocx} from '../src/pdf-docx.ts';
import {openNativeSplit} from '../src/pdf-native-split.ts';
const fonts=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const open=(bytes:Uint8Array)=>getDocument({data:bytes.slice(),standardFontDataUrl:fonts,useSystemFonts:true,enableXfa:false}).promise;
async function fixture(prefix:string,count:number){const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);for(let i=1;i<=count;i++)pdf.addPage([300,400]).drawText(`FIXTURE ${prefix} PAGE ${i}`,{x:45,y:300,font,size:12});return await pdf.save()}
async function textPages(bytes:Uint8Array){const doc=await open(bytes);try{return (await nativeTextPages(doc)).map(p=>p.text)}finally{await doc.destroy()}}
async function utility(bytes:Uint8Array,opts:PageUtilityOptions){const res=await runPageUtilities([{name:'synthetic.pdf',bytes}],opts);assert.equal(res.length,1);return res[0].bytes}

test('real multi-tool roundtrip: duplex, duplicate, reverse, rotate/crop, page numbers, watermark, split/merge, metadata, DOCX',async()=>{
 const front=await fixture('FRONT',3),back=await fixture('BACK',2),originalFront=front.slice(),originalBack=back.slice();
 const [duplex]=await runPageUtilities([{name:'fixture-front.pdf',bytes:front},{name:'fixture-back.pdf',bytes:back}],{tool:'duplex',reverseBacks:true});
 const order=['FRONT PAGE 1','BACK PAGE 2','FRONT PAGE 2','BACK PAGE 1','FRONT PAGE 3'];
 assert.deepEqual((await textPages(duplex.bytes)).map(p=>p.replace('FIXTURE ','')),order);
 const dup=await utility(duplex.bytes,{tool:'duplicate',selection:'2',copies:1});
 const reversed=await utility(dup,{tool:'reverse'});
 const labels=['FRONT PAGE 3','BACK PAGE 1','FRONT PAGE 2','BACK PAGE 2','BACK PAGE 2','FRONT PAGE 1'];
 const workflow=await runPdfWorkflow(reversed,{rotate:{angle:90,pages:[1,4]},crop:{left:.03,right:.03,top:.03,bottom:.03,pages:'all'},numbers:{start:21},watermark:{text:'QA-STAMP'},optimize:true});
 const parts=await runPageUtilities([{name:'synthetic.pdf',bytes:workflow.bytes}],{tool:'breakpoints',breakpoints:'2,4'});
 assert.deepEqual(parts.map(p=>p.pageCount),[2,2,2]);
 const merged=await mergePdfs(parts.map(p=>p.bytes));
 const edited=await editDocumentMetadata(merged,{title:'FIXTURE WORKFLOW RESULT'});
 assert.equal((await inspectDocumentMetadata(edited)).values.title,'FIXTURE WORKFLOW RESULT');
 const geometry=await inspectPdf(edited);assert.deepEqual(geometry.map(p=>p.rotation),[0,90,0,0,90,0]);
 const extracted=await textPages(edited);assert.equal(extracted.length,6);
 for(let i=0;i<labels.length;i++){assert.match(extracted[i],new RegExp(labels[i]));assert.match(extracted[i],/QA-STAMP/);assert.match(extracted[i],new RegExp(String(21+i)))}
 const docx=unzipSync(createTextDocx(extracted.join('\n\n'))),xml=strFromU8(docx['word/document.xml']);
 let previous=-1;for(const label of labels){const next=xml.indexOf(label,previous+1);assert(next>previous);previous=next}
 assert.deepEqual(front,originalFront);assert.deepEqual(back,originalBack);
});

test('filled interactive form stays intact through direct numbering; flatten explicitly allows page reorder',async()=>{
 const source=await fixture('FORM',2),pdf=await PDFDocument.load(source),form=pdf.getForm(),field=form.createTextField('fixture-field');field.addToPage(pdf.getPage(0),{x:45,y:140,width:170,height:25});const bytes=await pdf.save(),original=bytes.slice();
 const filled=await fillUtilityForm(bytes,{'fixture-field':'FIXTURE VALUE'},false);
 const numbered=await addPageNumbers(filled,{start:30});
 const metadata=await editDocumentMetadata(numbered,{title:'FIXTURE FORM'});
 const inspected=await inspectUtilityForm(metadata);assert.equal(inspected.fields.find(v=>v.name==='fixture-field')?.value,'FIXTURE VALUE');
 await assert.rejects(utility(metadata,{tool:'reverse'}));
 const flat=await fillUtilityForm(metadata,{},true);
 assert.equal((await inspectUtilityForm(flat)).fields.length,0);
 const flatDoc=await PDFDocument.load(flat,{updateMetadata:false});assert.equal(flatDoc.catalog.get(PDFName.of('AcroForm')),undefined);assert.equal(flatDoc.getPage(0).node.Annots()?.size()??0,0);
 const reversed=await utility(flat,{tool:'reverse'}),stamped=await addWatermark(reversed,{text:'FLAT-QA'});
 const extracted=await textPages(stamped);assert.match(extracted[0],/FORM PAGE 2/);assert.match(extracted[1],/FORM PAGE 1/);assert.match(extracted[1],/FIXTURE VALUE/);assert.match(extracted[0],/FLAT-QA/);
 assert.deepEqual(bytes,original);
});

test('native split parts can feed subsequent edits without losing page order or changing prior parts',async()=>{
 const bytes=await fixture('SOURCE',6),sourceCopy=bytes.slice();
 const session=await openNativeSplit(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),true);
 const first=await session.part([0,1,2],24*1024*1024),last=await session.part([3,4,5],24*1024*1024),savedFirst=first.slice();
 const changed=await addWatermark(await addPageNumbers(first,{start:1}),{text:'PART-QA'}),result=await mergePdfs([changed,last]);
 const extracted=await textPages(result),original=await textPages(bytes);
 assert.equal(extracted.length,6);for(let i=0;i<6;i++)assert.match(extracted[i],new RegExp(`SOURCE PAGE ${i+1}`));
 assert.deepEqual(compareNativeText(original.map((text,i)=>({page:i+1,text,words:1,characters:text.length,hasText:true})),extracted.map((text,i)=>({page:i+1,text,words:1,characters:text.length,hasText:true}))).map(v=>v.status),['different_native_text','different_native_text','different_native_text','same_native_text','same_native_text','same_native_text']);
 assert.deepEqual(await textPages(await extractPages(result,[5,2])),[extracted[5],extracted[2]]);
 assert.deepEqual(first,savedFirst);assert.deepEqual(bytes,sourceCopy);
});

// A non-widget annotation is not silently deleted, and an unknown/orphan
// widget must fail closed rather than being treated as a flattened field.
test('explicit flatten removes only known form widgets; preserves URI annotation and refuses orphan widget',async()=>{
 const bytes=await fixture('ANNOTATION',1),doc=await PDFDocument.load(bytes),page=doc.getPage(0),n=PDFName.of;
 const field=doc.getForm().createTextField('fixture-entry');field.setText('FIXTURE ENTRY');field.addToPage(page,{x:20,y:100,width:150,height:20});
 const link=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[10,10,40,25],A:{S:'URI',URI:PDFString.of('https://example.invalid/fixture')}}));page.node.addAnnot(link);
 const input=await doc.save(),output=await fillUtilityForm(input,{},true),flat=await PDFDocument.load(output,{updateMetadata:false});
 assert.equal(flat.catalog.get(n('AcroForm')),undefined);const annotations=flat.getPage(0).node.Annots()!;assert.equal(annotations.size(),1);
 const retained=annotations.lookup(0,PDFDict);assert.equal(retained.get(n('Subtype'))?.toString(),'/Link');assert.equal(retained.lookup(n('A'),PDFDict).get(n('URI'))?.toString(),'(https://example.invalid/fixture)');
 const malformed=await PDFDocument.load(input),orphan=malformed.context.register(malformed.context.obj({Type:'Annot',Subtype:'Widget',Rect:[10,40,40,50]}));malformed.getPage(0).node.addAnnot(orphan);
 await assert.rejects(fillUtilityForm(await malformed.save(),{},true),{code:'flatten_unsupported'});
});
