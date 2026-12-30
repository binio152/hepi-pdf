import {PDFDocument,degrees} from 'pdf-lib';
import {cropPdfPages,fillPdfForm,inspectPdfForm} from '../src/pdf-common.ts';
import {inspectPdf} from '../src/pdf-engine.ts';
import {openPdf,extractPdfText,renderPageCanvas} from '../src/pdf-render.ts';
const status=document.querySelector('#status')!,assert=(value:unknown,message:string)=>{if(!value)throw Error(message)};
async function main(){
 const source=await PDFDocument.create();source.setTitle('Synthetic form');
 const page=source.addPage([400,600]),form=source.getForm(),field=form.createTextField('name');
 field.setText('Original');field.addToPage(page,{x:40,y:500,width:260,height:40});
 const check=form.createCheckBox('agree');check.addToPage(page,{x:40,y:420,width:20,height:20});
 const rotated=source.addPage([240,330]);rotated.setCropBox(20,40,180,260);rotated.setRotation(degrees(90));
 const bytes=await source.save(),inspected=await inspectPdfForm(bytes);assert(inspected.canFill&&inspected.fields.length===2,'inspection');
 // No fontBytes: this specifically checks the shipped local Noto font URL
 // and actual browser embedding/appearances.
 const filled=await fillPdfForm(bytes,{name:'Nguyễn Văn Mẫu',agree:true});
 const formResult=await inspectPdfForm(filled);assert(formResult.fields.find(f=>f.name==='name')?.value==='Nguyễn Văn Mẫu','Vietnamese value');
 assert(formResult.fields.find(f=>f.name==='agree')?.value===true,'checkbox');
 const flattened=await fillPdfForm(bytes,{name:'Nguyễn Văn Mẫu',agree:true},{flatten:true});
 const flatDoc=await openPdf(flattened);try{assert((await extractPdfText(flatDoc)).includes('Nguyễn Văn Mẫu'),'visible flatten text');
 const {canvas}=await renderPageCanvas(flatDoc,0,{scale:1});assert(canvas.width===400&&canvas.height===600,'render');canvas.width=canvas.height=1;
 }finally{await flatDoc.destroy()}
 const cropped=await cropPdfPages(bytes,[{page:1,left:.1,top:.2,right:.15,bottom:.25}]),pages=await inspectPdf(cropped);
 assert(Math.abs(pages[1].width-195)<.001&&Math.abs(pages[1].height-99)<.001&&pages[0].width===400,'rotated crop dimensions');
 const preserved=await inspectPdfForm(cropped);assert(preserved.fields.find(f=>f.name==='name')?.value==='Original','crop preserves form');
 status.textContent=JSON.stringify({result:'PASS',form:formResult.fields.map(f=>({name:f.name,value:f.value})),crop:[pages[1].width,pages[1].height],font:'bundled Vietnamese'});
 document.documentElement.dataset.qa='pass';
}
main().catch(err=>{status.textContent=String(err?.stack??err);document.documentElement.dataset.qa='fail'});
