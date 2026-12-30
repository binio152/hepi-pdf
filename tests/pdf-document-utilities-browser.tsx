/** Fresh in-browser synthetic fixture. Deliberately no real document upload,
 * no network requests to third parties, no editor state. */
import {createRoot} from 'react-dom/client';
import {PDFDocument,PDFName,PDFString,degrees,StandardFonts} from 'pdf-lib';
import DocumentUtilities from '../src/DocumentUtilities.tsx';
import '../src/style.css';
async function seed(other=false,signed=false,large=false){
 const doc=await PDFDocument.create();if(large){for(let i=0;i<500;i++)doc.addPage([200,200]);const bytes=await doc.save();return new File([new Uint8Array(bytes).buffer],'fixture-many.pdf',{type:'application/pdf'})}doc.setTitle('Browser fixture');doc.setAuthor('Synthetic author');
 const page=doc.addPage([300,400]),second=doc.addPage([500,300]),font=await doc.embedFont(StandardFonts.Helvetica);
 page.drawText(other?'Changed text':'Original sample',{x:24,y:300,size:14,font});second.drawText('Same second',{x:30,y:200,size:13,font});second.setRotation(degrees(90));doc.addPage([200,200]);
 const form=doc.getForm(),text=form.createTextField('name');text.setText('Original');text.addToPage(page,{x:30,y:170,width:180,height:28});
 const check=form.createCheckBox('agree');check.addToPage(page,{x:30,y:130,width:20,height:20});
 const readOnly=form.createTextField('locked');readOnly.setText('Locked');readOnly.enableReadOnly();readOnly.addToPage(page,{x:75,y:130,width:140,height:28});
 const outline=doc.context.obj({Type:'Outlines',Count:1}),ref=doc.context.register(outline),entry=doc.context.register(doc.context.obj({Title:PDFString.of('Sample outline'),Parent:ref,Dest:[page.ref,PDFName.of('Fit')]}));outline.set(PDFName.of('First'),entry);outline.set(PDFName.of('Last'),entry);doc.catalog.set(PDFName.of('Outlines'),ref);
 const annot=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[30,50,130,70],A:{S:'URI',URI:PDFString.of('https://example.test/synthetic')}}));page.node.addAnnot(annot);
 if(signed)doc.catalog.set(PDFName.of('Perms'),doc.context.obj({DocMDP:page.ref}));
 const bytes=await doc.save({updateFieldAppearances:false});return new File([new Uint8Array(bytes).buffer],other?'fixture-other.pdf':signed?'fixture-signed.pdf':'fixture-original.pdf',{type:'application/pdf'});
}
Object.assign(window,{setUtilityFixture:async(id:string,other=false,signed=false,large=false)=>{
 const input=document.getElementById(id) as HTMLInputElement,dt=new DataTransfer();dt.items.add(await seed(other,signed,large));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
}});
createRoot(document.getElementById('root')!).render(<DocumentUtilities onClose={()=>{document.documentElement.dataset.closed='true'}}/>);
