import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PDFDocument,PDFName,StandardFonts,degrees,rgb} from 'pdf-lib';
import {getDocument,AnnotationMode,type PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {unzipSync} from 'fflate';
import {assemblePdf,applyOverlays,inspectPdf,mergePdfs,extractPages,addWatermark,addPageNumbers,type PageNumberOptions} from '../src/pdf-engine.ts';
import {cropPdfPages} from '../src/pdf-common.ts';
import {runPdfWorkflow,type PageScope} from '../src/pdf-workflow.ts';
import {runPageUtilities,type PageUtilityOptions} from '../src/pdf-page-utilities.ts';
import {nativeTextPages,editDocumentMetadata,inspectDocumentMetadata} from '../src/pdf-document-utilities.ts';
import {openNativeSplit} from '../src/pdf-native-split.ts';
import {createJobStore,createLocalJob,replaceLocalJob,runLocalJob,fingerprintValue,fingerprintSource,type JobBackend} from '../src/pdf-local-jobs.ts';
import {exportLargeResult} from '../src/pdf-large-export.ts';
import {makeLargeUnits,partFilename,workspaceLargePlanTag} from '../src/pdf-large-plan.ts';
import {createRedactedImagePdf,type RedactionMask} from '../src/pdf-redact.ts';
import {createSecureStageStore} from '../src/pdf-secure-job-store.ts';
import {secureOrderIdentity,securePlanIdentity,type SecureIdentityPage} from '../src/pdf-secure-job-identity.ts';
import {stageRanges,mergeReviewedChunks} from '../src/pdf-redact-stages.ts';
import {preflightAutomaticSecure,runAutomaticSecure} from '../src/pdf-secure-auto.ts';
const fonts=fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
const open=(bytes:Uint8Array)=>getDocument({data:bytes.slice(),standardFontDataUrl:fonts,useSystemFonts:true,enableXfa:false}).promise;
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const blob=(bytes:Uint8Array)=>new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
const marker=(i:number)=>'RECORD-'+String(i+1).padStart(3,'0');
const logicalMarker=(i:number)=>'LOGICAL-'+String(i+1).padStart(3,'0');
const mod=(n:number)=>((n%360)+360)%360;
const close=(a:number,b:number,label:string)=>assert(Math.abs(a-b)<.005,label+': '+a+' vs '+b);
const device={mobile:false,memory:8},partBudget=24*1024*1024;
async function fixture(count:number){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 doc.setTitle('SYNTHETIC MATRIX INPUT');
 for(let i=0;i<count;i++){
  const w=320+i%11*9,h=420+i%13*7,p=doc.addPage([w,h]);
  p.setCropBox(9,12,w-18,h-24);p.setRotation(degrees((i%4)*90));
  p.drawText(marker(i),{x:w/2-48,y:h/2,size:18,font});
  p.drawRectangle({x:30,y:25,width:14,height:14,color:rgb(.1,.5,.8)});
 }
 return doc.save();
}
async function textPages(bytes:Uint8Array){const doc=await open(bytes);try{return (await nativeTextPages(doc)).map(p=>p.text)}finally{await doc.destroy()}}
async function verifyRecords(bytes:Uint8Array,expected:number[],logical=false){
 const text=await textPages(bytes);
 assert.equal(text.length,expected.length);
 for(const [position,index] of expected.entries()){
  assert.deepEqual(text[position].match(/RECORD-\d{3}/g),[marker(index)],'logical '+position);
  if(logical){assert(text[position].includes(logicalMarker(position)),text[position]);assert(text[position].includes('QA WATERMARK'),text[position]);assert(text[position].includes('N-'+String(101+position)),text[position])}
 }
 return text;
}
async function utility(input:Uint8Array,options:PageUtilityOptions){
 const out=await runPageUtilities([{name:'synthetic-matrix.pdf',bytes:input}],options);assert.equal(out.length,1);return out[0].bytes;
}
function memoryBackend(){
 const values=new Map<string,Blob>();let failWrite:(name:string)=>boolean=()=>false;
 const backend:JobBackend={kind:'test',async read(name){return values.get(name)??null},async write(name,v){if(failWrite(name))throw new DOMException('synthetic quota failure','QuotaExceededError');values.set(name,v)},async remove(name){values.delete(name)},async clear(){values.clear()}};
 return {backend,values,make:()=>createJobStore(backend,async fn=>fn()),secure:()=>createSecureStageStore({kind:'test',transaction:fn=>fn(backend)}),fail:(fn:(name:string)=>boolean)=>{failWrite=fn}};
}

test('pairwise rotate/crop/number matrix: current, range, odd, even, all (right/left/180 degrees; every number position)',async()=>{
 const count=7,source=await fixture(count),original=digest(source),geometry=await inspectPdf(source);
 const all=Array.from({length:count},(_,i)=>i);
 type Case={name:string;angle:90|180|270;rotate:PageScope;crop:PageScope;margins:{left:number;right:number;top:number;bottom:number};position:'top-left'|'top-center'|'top-right'|'bottom-left'|'bottom-center'|'bottom-right'};
 const cases:Case[]=[
  {name:'right current, crop range',angle:90,rotate:[3],crop:[1,2,3],margins:{left:.04,right:.01,top:.02,bottom:.03},position:'top-left'},
  {name:'left range, crop odd',angle:270,rotate:[1,2,3],crop:[0,2,4,6],margins:{left:0,right:.07,top:.03,bottom:0},position:'top-center'},
  {name:'half odd, crop even',angle:180,rotate:[0,2,4,6],crop:[1,3,5],margins:{left:.02,right:.01,top:.06,bottom:0},position:'top-right'},
  {name:'right even, crop all',angle:90,rotate:[1,3,5],crop:'all',margins:{left:.03,right:.03,top:.02,bottom:.04},position:'bottom-left'},
  {name:'left all, crop current',angle:270,rotate:'all',crop:[4],margins:{left:0,right:0,top:.02,bottom:.08},position:'bottom-center'},
  {name:'half all, crop all',angle:180,rotate:'all',crop:'all',margins:{left:.05,right:.02,top:0,bottom:.04},position:'bottom-right'},
 ];
 for(const v of cases){
  const progress:string[]=[];
  const output=await runPdfWorkflow(source,{rotate:{angle:v.angle,pages:v.rotate},crop:{...v.margins,pages:v.crop},numbers:{prefix:'N-',start:101,position:v.position},optimize:true},{onProgress:(done,total,step)=>{assert.equal(total,4);assert.equal(done,progress.length+1);progress.push(step)}});
  assert.deepEqual(progress,['rotate','crop','numbers','optimize'],v.name);
  assert.equal((await inspectDocumentMetadata(output.bytes)).values.title,'SYNTHETIC MATRIX INPUT');
  const out=await inspectPdf(output.bytes),text=await verifyRecords(output.bytes,all);
  assert.equal(out.length,count);
  for(let i=0;i<count;i++){
   const turned=v.rotate==='all'||v.rotate.includes(i),cropped=v.crop==='all'||v.crop.includes(i),perpendicular=turned&&v.angle%180!==0;
   const w=perpendicular?geometry[i].height:geometry[i].width,h=perpendicular?geometry[i].width:geometry[i].height;
   assert.equal(out[i].rotation,mod(geometry[i].rotation+(turned?v.angle:0)),v.name+' rotation');
   close(out[i].width,w*(cropped?1-v.margins.left-v.margins.right:1),v.name+' width');
   close(out[i].height,h*(cropped?1-v.margins.top-v.margins.bottom:1),v.name+' height');
   assert(text[i].includes('N-'+String(101+i)),v.name+' numbering '+text[i]);
  }
  assert.equal(digest(source),original,v.name+' source changed');
 }
 // Invalid scope and cancellation must not mutate or return a partial result.
 await assert.rejects(runPdfWorkflow(source,{rotate:{angle:90,pages:[1,1]}}),{code:'invalid_workflow'});
 const ctrl=new AbortController();
 await assert.rejects(runPdfWorkflow(source,{rotate:{angle:90,pages:'all'},numbers:{start:1}},{signal:ctrl.signal,onProgress:()=>ctrl.abort()}),{name:'AbortError'});
 assert.equal(digest(source),original);
});

test('single and bulk page changes on the same source: duplicate, reverse, extract, merge; every logical ID exact',async()=>{
 const source=await fixture(8),original=digest(source);
 const single=await utility(source,{tool:'duplicate',selection:'3',copies:1});
 await verifyRecords(single,[0,1,2,2,3,4,5,6,7]);
 const bulk=await utility(single,{tool:'duplicate',selection:'1, 4-5',copies:1});
 const labels=[0,0,1,2,2,2,3,3,4,5,6,7];
 await verifyRecords(bulk,labels);
 const reversed=await utility(bulk,{tool:'reverse'}),order=[...labels].reverse();
 await verifyRecords(reversed,order);
 const selected=await extractPages(reversed,[0,2,4,2]);await verifyRecords(selected,[order[0],order[2],order[4],order[2]]);
 const merged=await mergePdfs([selected,single]);await verifyRecords(merged,[order[0],order[2],order[4],order[2],0,1,2,2,3,4,5,6,7]);
 assert.equal(digest(source),original);
});

async function editedChain(source:Uint8Array,order:number[]){
 const plan=order.map((index,i)=>({bytes:source,pageIndex:index,rotation:i%3===0?90:i%3===1?270:0}));
 const assembled=await assemblePdf(plan),beforeCrop=await inspectPdf(assembled);
 const crop=await cropPdfPages(assembled,order.map((_,page)=>({page,left:.02+(page%3)*.01,right:.03,top:.04,bottom:.01})));
 const cropped=await inspectPdf(crop);
 for(const [i,p] of cropped.entries()){close(p.width,beforeCrop[i].width*(1-.02-(i%3)*.01-.03),'chain width');close(p.height,beforeCrop[i].height*.95,'chain height');assert.equal(p.rotation,beforeCrop[i].rotation)}
 const overlays=await applyOverlays(crop,order.map((_,page)=>({kind:'text' as const,page,x:.2,y:.2,text:logicalMarker(page),size:12,color:'#222222'})));
 return (await runPdfWorkflow(overlays,{watermark:{text:'QA WATERMARK',opacity:.18,size:12},numbers:{start:101,prefix:'N-',position:'bottom-center'},optimize:true})).bytes;
}
for(const count of [12,37,96]){
 test('edited + staged split/merge/adopt result matrix: '+count+' source pages and duplicate/reorder/crop/overlay combinations',async()=>{
  const source=await fixture(count),original=digest(source);
  const order=Array.from({length:count},(_,i)=>count-1-i);order.splice(2,0,count-2);order.splice(Math.floor(count/2),0,1);
  const edited=await editedChain(source,order),editedHash=digest(edited),archiveData=memoryBackend(),store=archiveData.make(),units=makeLargeUnits(order.map((_,i)=>i),count>40?10:5);
  const identity={kind:'native-split',source:await fingerprintSource(blob(edited)),params:await fingerprintValue({kind:'native-split',tag:workspaceLargePlanTag('native-split',false)}),units};
  const session=await openNativeSplit(blob(edited),false);
  const m=await createLocalJob(store,identity);
  const result=await runLocalJob(store,m,identity,async pages=>blob(await session.part(pages,partBudget)));
  assert.equal(result.parts.length,units.length);
  const zip=await exportLargeResult(store,result,{device});
  try{
   assert.equal(zip.format,'zip');const files=unzipSync(new Uint8Array(await zip.blob.arrayBuffer()));
   const names=units.map((_,i)=>partFilename('native-split',units,i));
   assert.deepEqual(Object.keys(files),names);
   const joined=await mergePdfs(names.map(name=>files[name]));
   const adopted=await editDocumentMetadata(joined,{title:'SYNTHETIC ADOPTED RESULT'});
   assert.equal((await inspectDocumentMetadata(adopted)).values.title,'SYNTHETIC ADOPTED RESULT');
   await verifyRecords(adopted,order,true);
   const geometry=await inspectPdf(adopted),prior=await inspectPdf(edited);
   assert.deepEqual(geometry,prior);
  }finally{await zip.dispose()}
  assert.equal(digest(source),original);assert.equal(digest(edited),editedHash);
 });
}

test('actual edited PDF stages: pause, reload, quota failure, same-size corruption, verified resume and exact archive',async()=>{
 const source=await fixture(15),original=digest(source),order=[14,2,2,0,...Array.from({length:10},(_,i)=>i+3),14];
 const edited=await editedChain(source,order),editedHash=digest(edited),backend=memoryBackend(),units=makeLargeUnits(order.map((_,i)=>i),4),identity={kind:'native-split',source:await fingerprintSource(blob(edited)),params:await fingerprintValue({kind:'native-split',tag:workspaceLargePlanTag('native-split',false)}),units};
 let store=backend.make();const m=await createLocalJob(store,identity),ctrl=new AbortController(),calls:number[][]=[];
 let donor=await openNativeSplit(blob(edited),false);
 const process=async(pages:number[])=>{calls.push([...pages]);return blob(await donor.part(pages,partBudget))};
 await assert.rejects(runLocalJob(store,m,identity,process,{signal:ctrl.signal,onProgress:next=>{if(next.parts.length===1)ctrl.abort()}}),{name:'AbortError'});
 assert.deepEqual(calls,[units[0]]);
 store=backend.make();let saved=(await store.read())!;assert.equal(saved.parts.length,1);
 const partKey=[...backend.values.keys()].find(n=>n.startsWith('part-'))!,firstBlob=backend.values.get(partKey)!,firstBytes=new Uint8Array(await firstBlob.arrayBuffer());
 const firstHash=digest(firstBytes);
 // Inject I/O failure on next stage; first checkpoint remains exact.
 backend.fail(name=>name.startsWith('part-')&&name!==partKey);
 await assert.rejects(runLocalJob(store,saved,identity,process),/Bộ nhớ lưu trữ trên thiết bị không đủ/);
 backend.fail(()=>false);saved=(await store.read())!;assert.equal(saved.parts.length,1);assert.equal(digest(new Uint8Array(await (await store.getPart(saved,0)).arrayBuffer())),firstHash);
 const damaged=firstBytes.slice();damaged[damaged.length-1]^=1;backend.values.set(partKey,blob(damaged));const countBefore=calls.length;
 await assert.rejects(runLocalJob(store,saved,identity,process),/thiếu hoặc hỏng/);
 assert.equal(calls.length,countBefore,'must refuse before processing a new part');
 await assert.rejects(store.getPart(saved,0),/thiếu hoặc hỏng/);
 backend.values.set(partKey,firstBlob);calls.length=0;donor=await openNativeSplit(blob(edited),false);
 const complete=await runLocalJob(backend.make(),saved,identity,process);
 assert.deepEqual(calls,units.slice(1));
 const download=await exportLargeResult(store,complete,{device});
 try{
  const entries=unzipSync(new Uint8Array(await download.blob.arrayBuffer()));
  const parts=units.map((_,i)=>entries[partFilename('native-split',units,i)]);
  assert.equal(digest(parts[0]),firstHash);
  const joined=await mergePdfs(parts);await verifyRecords(joined,order,true);
 }finally{await download.dispose()}
 assert.equal(digest(source),original);assert.equal(digest(edited),editedHash);
});

const SECRET='SYNTHETIC HIDDEN',PRIVATE='SYNTHETIC PRIVATE METADATA';
async function secureSource(){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
 doc.setTitle(PRIVATE);doc.setAuthor(SECRET);
 for(let i=0;i<6;i++){
  const p=doc.addPage([300,400]);p.drawText(SECRET,{x:75,y:200,size:13,font});
  p.drawRectangle({x:20,y:350,width:30,height:30,color:rgb(1,0,0)});
  p.drawText(marker(i),{x:35,y:40,size:12,font});
 }
 await doc.attach(new TextEncoder().encode(PRIVATE+' '+SECRET),'synthetic-attachment.txt',{mimeType:'text/plain'});
 return doc.save();
}
async function rasterAdapter(bytes:Uint8Array,pages:readonly SecureIdentityPage[]){
 const doc=await open(bytes);
 return {numPages:pages.length,async render(index:number,scale:number){
  const requested=pages[index],p=await doc.getPage(requested.index+1),rotation=mod(p.rotate+requested.rotation);
  const viewport=p.getViewport({scale,rotation}),base=p.getViewport({scale:1,rotation}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
  await p.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:canvas.getContext('2d') as unknown as CanvasRenderingContext2D,viewport,annotationMode:AnnotationMode.ENABLE,background:'#fff'}).promise;
  return {canvas,pageWidth:base.width,pageHeight:base.height,async encodeJpeg(){return canvas.toBuffer('image/jpeg',94)},release(){canvas.width=canvas.height=1;p.cleanup()}};
 },async close(){await doc.destroy()}};
}
async function assertMaskedPixel(doc:PDFDocumentProxy,index:number,white:boolean){
 const p=await doc.getPage(index+1),viewport=p.getViewport({scale:1.5}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),ctx=canvas.getContext('2d');
 try{
  await p.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport,background:'#fff'}).promise;
  const pixel=ctx.getImageData(Math.floor(canvas.width*.5),Math.floor(canvas.height*.5),1,1).data;
  assert([...pixel].slice(0,3).every(v=>white?v>239:v<18),'opaque mask '+index+' '+[...pixel]);
  const image=ctx.getImageData(0,0,canvas.width,canvas.height).data;let redCount=0;
  for(let i=0;i<image.length;i+=4)if(image[i]>210&&image[i+1]<50&&image[i+2]<50)redCount++;
  assert(redCount>100,'public red artwork preserved '+index);
 }finally{canvas.width=canvas.height=1;p.cleanup()}
}

test('persist actual redacted reordered/duplicated pages, fail changed-plan and quota, resume and adopt without hidden data',async()=>{
 const source=await secureSource(),original=digest(source),order=[4,1,4,0,2,3,5];
 const refs:SecureIdentityPage[]=order.map((index,i)=>({source:{bytes:source},index,rotation:i%3===0?90:i%3===1?270:0,width:i%3===2?300:400,height:i%3===2?400:300,overlays:[{kind:'cover',page:0,x:.15,y:.25,width:.7,height:.5,color:i%2?'#ffffff':'#000000'}]}));
 const ranges=stageRanges(refs.length,5),hashes=new Map<Uint8Array,string>(),backend=memoryBackend();
 let store=backend.secure();let manifest=await store.create(await secureOrderIdentity(refs,hashes),refs.length,5);
 const plan=async(r:typeof ranges[number])=>securePlanIdentity(refs.slice(r.start,r.end),r,hashes);
 async function paint(range:typeof ranges[number],signal?:AbortSignal){
  const selected=refs.slice(range.start,range.end),masks:RedactionMask[]=selected.map((p,i)=>({...p.overlays[0],page:i} as RedactionMask));
  return blob(await createRedactedImagePdf(await rasterAdapter(source,selected),masks,{signal,scale:1.6}));
 }
 await preflightAutomaticSecure(refs,ranges);
 const stop=new AbortController();
 await assert.rejects(runAutomaticSecure(manifest,ranges,async(saved,range)=>{
  const part=await store.savePart(saved,range,await plan(range),await paint(range),true);stop.abort();return part.manifest;
 },stop.signal),{name:'AbortError'});
 store=backend.secure();manifest=(await store.read())!;assert.equal(manifest.parts.length,1);
 const first=manifest.parts[0],firstPlan=await plan(first.range),firstHash=digest(new Uint8Array(await (await store.getPart(manifest,first,firstPlan)).arrayBuffer()));
 const changed=[{...refs[0],overlays:[]},...refs.slice(1)];
 await assert.rejects(preflightAutomaticSecure(changed,ranges,{saved:manifest,hashes}),/không khớp/);
 const finalRange=ranges[1],remaining=await paint(finalRange);backend.fail(name=>name==='manifest.json');
 await assert.rejects(store.savePart(manifest,finalRange,await plan(finalRange),remaining,true),{name:'QuotaExceededError'});
 backend.fail(()=>false);assert.equal((await store.read())!.parts.length,1);
 await preflightAutomaticSecure(refs,ranges,{saved:manifest,hashes});
 manifest=await runAutomaticSecure(manifest,ranges,async(saved,range)=>{
  const already=saved.parts.find(part=>part.range.start===range.start);
  if(already){assert.equal(digest(new Uint8Array(await (await store.getPart(saved,already,await plan(range))).arrayBuffer())),firstHash);return saved}
  return (await store.savePart(saved,range,await plan(range),remaining,true)).manifest;
 });
 const pdf=await mergeReviewedChunks(manifest.parts.map(part=>({range:part.range,pages:refs.slice(part.range.start,part.range.end),size:part.bytes,readBlob:async()=>store.getPart(manifest,part,await plan(part.range))})),refs.length);
 const safeHash=digest(pdf),safeDoc=await open(pdf);
 try{
  assert.equal(await safeDoc.getAttachments(),null);assert.equal(safeDoc.numPages,order.length);
  for(let i=0;i<order.length;i++){const p=await safeDoc.getPage(i+1);assert.equal((await p.getTextContent()).items.length,0);assert.equal((await p.getAnnotations()).length,0);await assertMaskedPixel(safeDoc,i,i%2===1)}
 }finally{await safeDoc.destroy()}
 const adopted=await assemblePdf([{bytes:pdf,pageIndex:5},{bytes:pdf,pageIndex:0,rotation:90},{bytes:pdf,pageIndex:0}]);
 const final=(await runPdfWorkflow(adopted,{numbers:{start:201,prefix:'PUBLIC-'},watermark:{text:'PUBLIC WATERMARK'},optimize:true})).bytes;
 const finalDoc=await open(final);
 try{
  assert.equal(finalDoc.numPages,3);assert.equal(await finalDoc.getAttachments(),null);
  const texts=await nativeTextPages(finalDoc);
  for(const [i,r] of texts.entries()){assert(!r.text.includes(SECRET));assert(!r.text.includes(PRIVATE));assert(r.text.includes('PUBLIC WATERMARK'),JSON.stringify(r));assert(r.text.includes('PUBLIC-'+String(201+i)),JSON.stringify(r))}
 }finally{await finalDoc.destroy()}
 for(const bytes of [pdf,final]){
  const doc=await PDFDocument.load(bytes,{updateMetadata:false});
  assert.notEqual(doc.getTitle(),PRIVATE);assert.equal(doc.catalog.get(PDFName.of('Names')),undefined);assert(!Buffer.from(bytes).toString('latin1').includes(SECRET));assert(!Buffer.from(bytes).toString('latin1').includes(PRIVATE));
 }
 assert.equal(digest(source),original);assert.equal(digest(pdf),safeHash);
});


test('watermark fits full glyph box on small, wide, cropped and rotated pages at chosen angle; impossible fit refuses',async()=>{
 const doc=await PDFDocument.create(),variants=[
  {w:120,h:200,r:0,crop:[0,0,120,200]},
  {w:400,h:120,r:0,crop:[0,0,400,120]},
  {w:320,h:420,r:90,crop:[25,60,240,280]},
  {w:190,h:300,r:270,crop:[14,20,150,250]}
 ];
 for(const v of variants){const p=doc.addPage([v.w,v.h]);p.setRotation(degrees(v.r));p.setCropBox(v.crop[0],v.crop[1],v.crop[2],v.crop[3])}
 const source=await doc.save(),original=digest(source),watermark='SYNTHETIC WATERMARK FOR QA';
 for(const angle of [35,-50,0,90]){
  // The vertical / horizontal cases have room for a short enough phrase.
  const output=await addWatermark(source,{text:watermark,angle,opacity:1,color:'#444444'});
  const rendered=await open(output);
  try{
   for(let i=0;i<variants.length;i++){
    const page=await rendered.getPage(i+1),viewport=page.getViewport({scale:2});
    const content=await page.getTextContent(),text=content.items.map(item=>'str'in item?item.str:'').join(' ');
    assert.equal(text.replace(/\s+/g,' ').trim(),watermark,'full extracted watermark, page '+i+' angle '+angle);
    const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),ctx=canvas.getContext('2d');
    try{
     await page.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport,background:'#fff'}).promise;
     const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
     let minX=canvas.width,maxX=-1,minY=canvas.height,maxY=-1;
     for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
      const at=(y*canvas.width+x)*4;if(Math.min(pixels[at],pixels[at+1],pixels[at+2])>225)continue;
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)
     }
     assert(minX>0&&minY>0&&maxX<canvas.width-1&&maxY<canvas.height-1&&maxX>minX&&maxY>minY,'glyphs fit visible page '+JSON.stringify({i,angle,minX,maxX,minY,maxY,width:canvas.width,height:canvas.height}));
     assert(Math.abs((minX+maxX)/2-canvas.width/2)<canvas.width*.13&&Math.abs((minY+maxY)/2-canvas.height/2)<canvas.height*.13,'glyph box centered');
    }finally{canvas.width=canvas.height=1}
   }
  }finally{await rendered.destroy()}
 }
 const roomy=await PDFDocument.create();roomy.addPage([500,800]);const room=await open(await addWatermark(await roomy.save(),{text:'QA',size:23,angle:0}));
 try{const content=await (await room.getPage(1)).getTextContent();const item=content.items.find(item=>'str'in item&&item.str==='QA');assert(item&&'height'in item);close(item.height,23,'explicit size stays unchanged')}finally{await room.destroy()}
 const tiny=await PDFDocument.create();tiny.addPage([30,30]);const tinyBytes=await tiny.save();await assert.rejects(addWatermark(tinyBytes,{text:'SYNTHETIC LONG '.repeat(12)}),{code:'watermark_fit'});
 assert.equal(digest(source),original);
});


test('all six page-number positions retain complete text and visible pixels on ordinary, narrow and rotated crops; prefix fits or refuses',async()=>{
 const source=await PDFDocument.create(),variants=[
  {w:400,h:600,rotation:0,crop:[0,0,400,600]},
  {w:200,h:100,rotation:0,crop:[20,25,95,27]},
  {w:180,h:95,rotation:0,crop:[30,20,80,22]},
  {w:140,h:200,rotation:90,crop:[10,40,27,95]}
 ];
 for(const v of variants){const p=source.addPage([v.w,v.h]);p.setRotation(degrees(v.rotation));p.setCropBox(v.crop[0],v.crop[1],v.crop[2],v.crop[3])}
 const bytes=await source.save(),original=digest(bytes);
 const prefixDoc=await PDFDocument.create();const narrow=prefixDoc.addPage([200,300]);narrow.setCropBox(30,25,130,250);const prefixBytes=await prefixDoc.save(),prefixHash=digest(prefixBytes);
 const positions:NonNullable<PageNumberOptions['position']>[]=['top-left','top-center','top-right','bottom-left','bottom-center','bottom-right'];
 async function verify(output:Uint8Array,expected:string[],position:NonNullable<PageNumberOptions['position']>,checkOrdinary=false){
  const rendered=await open(output);
  try{
   for(const [i,word] of expected.entries()){
    const page=await rendered.getPage(i+1),content=await page.getTextContent();
    const text=content.items.map(item=>'str'in item?item.str:'').join(' ').trim();
    assert.equal(text,word,'page number text '+position+' page '+i);
    const item=content.items.find(item=>'str'in item&&item.str===word);
    assert(item&&'height'in item);
    if(checkOrdinary)close(item.height,12,'ordinary/small digits size should remain unchanged');
    else assert(item.height>=6&&item.height<12,'long prefix fits with readable adapted size');
    const scale=i===0&&checkOrdinary?1.5:4,viewport=page.getViewport({scale}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),ctx=canvas.getContext('2d');
    try{
     await page.render({canvas:canvas as unknown as HTMLCanvasElement,canvasContext:ctx as unknown as CanvasRenderingContext2D,viewport,background:'#ffffff'}).promise;
     const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
     let minX=canvas.width,maxX=-1,minY=canvas.height,maxY=-1,count=0;
     for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){const at=(y*canvas.width+x)*4;if(Math.min(data[at],data[at+1],data[at+2])>225)continue;count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}
     assert(count>100&&minX>0&&minY>0&&maxX<canvas.width-1&&maxY<canvas.height-1&&maxX>minX&&maxY>minY,'no clipping '+JSON.stringify({i,position,minX,maxX,minY,maxY,count,width:canvas.width,height:canvas.height}));
     if(checkOrdinary&&i===0){
      const x=(minX+maxX)/2/canvas.width,y=(minY+maxY)/2/canvas.height;
      if(position.endsWith('left'))assert(x<.15,'left position');
      else if(position.endsWith('right'))assert(x>.85,'right position');
      else assert(Math.abs(x-.5)<.05,'center position');
      assert(position.startsWith('top')?y<.15:y>.85,'vertical page-number position');
     }
    }finally{canvas.width=canvas.height=1}
   }
  }finally{await rendered.destroy()}
 }
 for(const position of positions){
  await verify(await addPageNumbers(bytes,{start:9999,position}),variants.map((_,i)=>String(9999+i)),position,true);
  await verify(await addPageNumbers(prefixBytes,{start:9999,prefix:'DOC-REFERENCE-2027-',position}),['DOC-REFERENCE-2027-9999'],position);
 }
 const impossible=await PDFDocument.create();impossible.addPage([20,8]);const tiny=await impossible.save();
 await assert.rejects(addPageNumbers(tiny,{prefix:'SYNTHETIC LONG NUMBER PREFIX-'}),{code:'page_number_fit'});
 assert.equal(digest(bytes),original);assert.equal(digest(prefixBytes),prefixHash);
});


test('small integrated workflow: edit, pause split, change order/range and output kind, restart and verify text/PDF',async()=>{
 const source=await fixture(6),before=digest(source),firstOrder=[5,0,1,1,3],secondOrder=[3,1,5,0];
 const draft=await editedChain(source,firstOrder),backend=memoryBackend(),store=backend.make();
 const initial={kind:'native-split',source:await fingerprintSource(blob(draft)),params:await fingerprintValue({kind:'native-split'}),units:[[0,1],[2,3],[4]]};
 const start=await createLocalJob(store,initial),cancel=new AbortController(),worker=await openNativeSplit(blob(draft),false);
 await assert.rejects(runLocalJob(store,start,initial,async p=>blob(await worker.part(p,partBudget)),{signal:cancel.signal,onProgress:m=>{if(m.parts.length===1)cancel.abort()}}),{name:'AbortError'});
 const checkpoint=(await store.read())!,retained=await store.getPart(checkpoint,0);
 await verifyRecords(new Uint8Array(await retained.arrayBuffer()),firstOrder.slice(0,2),true);
 const revised=await editedChain(source,secondOrder),revisedDigest=digest(revised);
 const textIdentity={kind:'native-txt',source:await fingerprintSource(blob(revised)),params:await fingerprintValue({kind:'native-txt'}),units:[[0],[1,2,3]]};
 await assert.rejects(runLocalJob(store,checkpoint,textIdentity,async()=>{throw Error('must not run wrong plan')}),/khác tiến trình/);
 const textStart=(await replaceLocalJob(store,checkpoint,textIdentity)).manifest;
 const textOut=await runLocalJob(store,textStart,textIdentity,async indices=>new Blob([(await textPages(await extractPages(revised,indices))).join('\n\n')],{type:'text/plain'}));
 const textResult=await exportLargeResult(store,textOut,{device});
 try{assert.deepEqual((await textResult.blob.text()).match(/RECORD-\d{3}/g),secondOrder.map(marker))}finally{await textResult.dispose()}
 const splitIdentity={...textIdentity,kind:'native-split',params:await fingerprintValue({kind:'native-split'}),units:[[0,1],[2,3]]};
 const splitStart=(await replaceLocalJob(store,textOut,splitIdentity)).manifest,session=await openNativeSplit(blob(revised),false);
 const splitOut=await runLocalJob(store,splitStart,splitIdentity,async p=>blob(await session.part(p,partBudget)));
 const result=await exportLargeResult(store,splitOut,{device});
 try{const entries=unzipSync(new Uint8Array(await result.blob.arrayBuffer()));const joined=await mergePdfs(splitIdentity.units.map((_,i)=>entries[partFilename('native-split',splitIdentity.units,i)]));await verifyRecords(joined,secondOrder,true);assert.deepEqual(await inspectPdf(joined),await inspectPdf(revised))}finally{await result.dispose()}
 assert.equal(digest(source),before);assert.equal(digest(revised),revisedDigest);
});
