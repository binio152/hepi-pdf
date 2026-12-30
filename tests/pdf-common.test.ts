import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,PDFNumber,PDFString,PDFDict,StandardFonts,degrees,rgb} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {inspectPdf} from '../src/pdf-engine.ts';
import {cropPdfPages,inspectPdfForm,fillPdfForm} from '../src/pdf-common.ts';
const fontBytes=await readFile(new URL('../src/assets/NotoSans-Regular.ttf',import.meta.url));
const standardFontDataUrl=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const open=(bytes:Uint8Array)=>getDocument({data:new Uint8Array(bytes),standardFontDataUrl,useSystemFonts:true}).promise;
async function textOf(bytes:Uint8Array){
 const doc=await open(bytes);
 try{const text=[];for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i),data=await page.getTextContent();text.push(data.items.map(x=>'str'in x?x.str:'').join(' '))}return text.join('\n')}finally{await doc.destroy()}
}
test('crop selected pages in displayed coordinates at 0/90/180/270 and UserUnit; preserves media/catalog/form and original content',async()=>{
 const doc=await PDFDocument.create();doc.setTitle('Original title');const font=await doc.embedFont(StandardFonts.Helvetica);
 for(const [i,rotate] of [0,90,180,270,0].entries()){
  const page=doc.addPage([240,330]);page.setCropBox(20,40,180,260);page.setRotation(degrees(rotate));
  page.drawText('original content '+i,{x:22,y:50,size:12,font});
 }
 doc.getPage(3).node.set(PDFName.of('UserUnit'),PDFNumber.of(2));
 const field=doc.getForm().createTextField('preserved');field.setText('Existing');field.addToPage(doc.getPage(4),{x:40,y:100,width:140,height:30});
 const original=await doc.save(),copy=new Uint8Array(original),before=await inspectPdf(original);
 const margins={left:.10,top:.20,right:.15,bottom:.25};
 const output=await cropPdfPages(original,[0,1,2,3].map(page=>({page,...margins})));
 assert.deepEqual(original,copy);const info=await inspectPdf(output);
 const near=(actual:number,expected:number)=>assert(Math.abs(actual-expected)<1e-6,actual+' != '+expected);
 const expected=[
  {x:38,y:105,width:135,height:143},
  {x:56,y:66,width:99,height:195},
  {x:47,y:92,width:135,height:143},
  {x:65,y:79,width:99,height:195}
 ];
 for(let i=0;i<4;i++){
  for(const k of ['x','y','width','height'] as const)near(info[i].crop[k],expected[i][k]);
  near(info[i].width,before[i].width*.75);near(info[i].height,before[i].height*.55);assert.equal(info[i].rotation,before[i].rotation);
 }
 assert.deepEqual(info[4],before[4]);
 const reloaded=await PDFDocument.load(output,{updateMetadata:false});assert.equal(reloaded.getTitle(),'Original title');assert.equal(reloaded.getForm().getTextField('preserved').getText(),'Existing');
 for(let i=0;i<5;i++)assert.deepEqual(reloaded.getPage(i).getMediaBox(),{x:0,y:0,width:240,height:330});
 const p=await open(output);try{for(let i=1;i<=5;i++){const v=(await p.getPage(i)).getViewport({scale:1});near(v.width,info[i-1].width);near(v.height,info[i-1].height)}}finally{await p.destroy()}
 // Crop is not deletion: the original page text data still exists.
 const expanded=await PDFDocument.load(output);expanded.getPage(0).setCropBox(0,0,240,330);assert.match(await textOf(await expanded.save({updateFieldAppearances:false})),/original content 0/);
 assert.deepEqual(await cropPdfPages(original,[{page:0,left:0,right:0,top:0,bottom:0}]),original);
 await assert.rejects(cropPdfPages(original,[{page:0,left:.7,right:.4,top:0,bottom:0}]),{code:'invalid_crop'});
 await assert.rejects(cropPdfPages(original,[{page:10,left:.1,right:0,top:0,bottom:0}]),{code:'invalid_crop'});
 await assert.rejects(cropPdfPages(original,[{page:0,...margins},{page:0,...margins}]),{code:'invalid_crop'});
});
async function makeForm(){
 const doc=await PDFDocument.create();doc.setTitle('Original form');
 const page=doc.addPage([600,800]),form=doc.getForm();
 const text=form.createTextField('name');text.setText('Alice');text.setMaxLength(40);text.enableRequired();text.addToPage(page,{x:50,y:700,width:300,height:35});
 const multiline=form.createTextField('address');multiline.enableMultiline();multiline.addToPage(page,{x:50,y:610,width:300,height:70});
 const locked=form.createTextField('locked');locked.setText('No edit');locked.enableReadOnly();locked.addToPage(page,{x:50,y:560,width:300,height:30});
 const check=form.createCheckBox('agree');check.addToPage(page,{x:50,y:500,width:24,height:24});
 const radio=form.createRadioGroup('choice');radio.addOptionToPage('a',page,{x:100,y:500,width:24,height:24});radio.addOptionToPage('b',page,{x:150,y:500,width:24,height:24});radio.select('a');
 const dropdown=form.createDropdown('city');dropdown.addOptions(['North','South','Hà Nội']);dropdown.select('North');dropdown.addToPage(page,{x:50,y:435,width:250,height:35});
 const list=form.createOptionList('activities');list.addOptions(['One','Two','Three']);list.enableMultiselect();list.select('One');list.addToPage(page,{x:50,y:320,width:250,height:80});
 return doc;
}
test('AcroForm inspection, value validation, Vietnamese widget appearances and optional compatible flatten',async()=>{
 const doc=await makeForm(),bytes=await doc.save(),original=new Uint8Array(bytes),report=await inspectPdfForm(bytes);
 assert(report.canFill);assert(!report.hasXfa&&!report.hasDigitalSignature);assert.equal(report.fields.length,7);
 const byName=new Map(report.fields.map(f=>[f.name,f]));
 assert.equal(byName.get('name')?.maxLength,40);assert.equal(byName.get('name')?.required,true);assert.equal(byName.get('address')?.multiline,true);assert.equal(byName.get('locked')?.readOnly,true);
 assert.deepEqual(byName.get('city')?.options,['North','South','Hà Nội']);assert.deepEqual(byName.get('activities')?.options,['One','Two','Three']);
 const values={name:'Nguyễn Văn Mẫu',address:'Việt Nam\nThành phố Hồ Chí Minh',agree:true,choice:'b',city:'Hà Nội',activities:['Two','Three']};
 const output=await fillPdfForm(bytes,values,{fontBytes});assert.deepEqual(bytes,original);
 const loaded=await PDFDocument.load(output,{updateMetadata:false}),form=loaded.getForm();
 assert.equal(loaded.getTitle(),'Original form');assert.equal(form.getTextField('name').getText(),values.name);assert.equal(form.getTextField('address').getText(),values.address);assert(form.getCheckBox('agree').isChecked());
 assert.equal(form.getRadioGroup('choice').getSelected(),'b');assert.deepEqual(form.getDropdown('city').getSelected(),['Hà Nội']);assert.deepEqual(form.getOptionList('activities').getSelected(),['Two','Three']);assert.equal(form.getTextField('locked').getText(),'No edit');
 // Verify PDF.js sees the actual widget values and renders filled appearance
 // streams, not merely a hidden /V entry.
 const pdf=await open(output);
 try{
  const page=await pdf.getPage(1),annots=await page.getAnnotations(),valuesBy=new Map(annots.map(a=>[a.fieldName,a.fieldValue]));
  assert.equal(valuesBy.get('name'),values.name);assert.equal(valuesBy.get('address'),values.address);assert.equal(valuesBy.get('city')?.[0],'Hà Nội');
  const viewport=page.getViewport({scale:1}),canvas=createCanvas(viewport.width,viewport.height),ctx=canvas.getContext('2d');
  await page.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport,background:'#ffffff'}).promise;
  const interior=ctx.getImageData(55,74,250,20).data;let dark=0;for(let i=0;i<interior.length;i+=4)if(interior[i]<100&&interior[i+1]<100&&interior[i+2]<100)dark++;
  assert(dark>20,'text appearance not rendered');
 }finally{await pdf.destroy()}
 const flat=await fillPdfForm(bytes,values,{fontBytes,flatten:true}),flatDoc=await PDFDocument.load(flat,{updateMetadata:false});assert.equal(flatDoc.getForm().getFields().length,0);
 const flatText=await textOf(flat);assert.match(flatText,/Nguyễn Văn Mẫu/);assert.match(flatText,/Việt Nam/);assert.match(flatText,/Hà Nội/);assert.match(flatText,/No edit/);
 assert.deepEqual(await fillPdfForm(bytes,{}),bytes);
 for(const [value,code] of [
  [{locked:'changed'},'field_readonly'],[{city:'not an option'},'invalid_form_value'],[{agree:'true'},'invalid_form_value'],[{choice:'wrong'},'invalid_form_value'],[{name:'x'.repeat(41)},'invalid_form_value'],[{name:'hello\nworld'},'invalid_form_value'],[{activities:['One','One']},'invalid_form_value'],[{unknown:'x'},'unknown_form_field']
 ] as const)await assert.rejects(fillPdfForm(bytes,value as Record<string,string|boolean|string[]|null>),{code});
});
test('reject XFA/signed modification, unsupported form fields and encrypted PDFs; inspect without removing original data',async()=>{
 const xfa=await makeForm();xfa.catalog.getAcroForm()!.dict.set(PDFName.of('XFA'),PDFString.of('synthetic XFA payload'));const xb=await xfa.save({updateFieldAppearances:false});
 const xf=await inspectPdfForm(xb);assert(xf.hasXfa);assert(!xf.canFill);assert.equal(xf.fields.length,0);
 await assert.rejects(fillPdfForm(xb,{name:'No'}),{code:'xfa_unsupported'});await assert.rejects(cropPdfPages(xb,[{page:0,left:.1,right:0,top:0,bottom:0}]),{code:'xfa_unsupported'});
 const signed=await makeForm();const signature=signed.context.obj({Type:PDFName.of('Sig'),ByteRange:[0,100,200,100],Contents:PDFString.of('synthetic signature')});const ref=signed.context.register(signature);
 signed.catalog.set(PDFName.of('Perms'),signed.context.obj({DocMDP:ref}));const sb=await signed.save({updateFieldAppearances:false});
 const sf=await inspectPdfForm(sb);assert(sf.hasDigitalSignature);assert(!sf.canFill);assert(sf.fields.every(f=>f.readOnly));
 await assert.rejects(fillPdfForm(sb,{name:'No'}),{code:'signed_pdf'});await assert.rejects(cropPdfPages(sb,[{page:0,left:.1,right:0,top:0,bottom:0}]),{code:'signed_pdf'});
 // Signed signature field without catalog /Perms is rejected too.
 const fieldSigned=await makeForm(),sigValue=fieldSigned.context.register(fieldSigned.context.obj({Type:PDFName.of('Sig'),ByteRange:[0,100,200,100],Contents:PDFString.of('synthetic')}));
 const signField=fieldSigned.context.register(fieldSigned.context.obj({FT:PDFName.of('Sig'),T:PDFString.of('signature'),V:sigValue}));fieldSigned.catalog.getAcroForm()!.addField(signField);
 const fsb=await fieldSigned.save({updateFieldAppearances:false});assert((await inspectPdfForm(fsb)).hasDigitalSignature);await assert.rejects(fillPdfForm(fsb,{name:'No'}),{code:'signed_pdf'});
 const special=await makeForm();const pwd=special.getForm().createTextField('password');pwd.enablePassword();pwd.setText('private');pwd.addToPage(special.getPage(0),{x:50,y:250,width:200,height:30});
 const button=special.getForm().createButton('action');button.addToPage('Do something',special.getPage(0),{x:50,y:180,width:160,height:30});
 const bb=await special.save(),bf=await inspectPdfForm(bb);const protectedField=bf.fields.find(f=>f.name==='password')!;
 assert.equal(protectedField.type,'unsupported');assert.equal(protectedField.value,null);assert(protectedField.readOnly);
 assert.equal(bf.fields.find(f=>f.name==='action')?.type,'unsupported');
 await assert.rejects(fillPdfForm(bb,{password:'changed'}),{code:'field_readonly'});await assert.rejects(fillPdfForm(bb,{name:'Alice'},{flatten:true}),{code:'flatten_unsupported'});
 const encrypted=await readFile(new URL('./fixtures/encrypted-synthetic.pdf',import.meta.url));await assert.rejects(inspectPdfForm(encrypted),{code:'encrypted_pdf'});await assert.rejects(fillPdfForm(encrypted,{}),{code:'encrypted_pdf'});
 const plain=await PDFDocument.create();plain.addPage();const plainBytes=await plain.save();assert.equal((await inspectPdfForm(plainBytes)).fields.length,0);await assert.rejects(fillPdfForm(plainBytes,{}),{code:'no_form'});
});
