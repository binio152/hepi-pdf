import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PDFDocument,StandardFonts} from 'pdf-lib';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const chromiumConfig=process.env.CHROMIUM_MODULE?(await import(process.env.CHROMIUM_MODULE)).default:null;
const executablePath=chromiumConfig?await chromiumConfig.executablePath():process.env.CHROMIUM_PATH;
const browser=await chromium.launch({executablePath,headless:true,args:chromiumConfig?.args??['--no-sandbox','--disable-dev-shm-usage']});
try{
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);pdf.setTitle('private fixture');
 for(let i=0;i<26;i++){const p=pdf.addPage([180+i,180]);p.drawText('Page '+(i+1),{x:10,y:155,size:12,font});if(i===0||i===25)p.drawText('Phone: 0912 345 678',{x:10,y:100,size:10,font})}
 const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
 page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());await page.addInitScript(()=>Object.defineProperty(navigator,'deviceMemory',{get:()=>8}));
 await page.goto(process.env.HEPI_PDF_URL||'http://127.0.0.1:5190');
 await page.locator('input[type=file]').first().setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
 await page.getByRole('button',{name:'Bảo mật',exact:true}).click();
 await page.getByRole('tab',{name:'Dò',exact:true}).click();
 assert.equal(await page.getByRole('tab',{name:'Rà',exact:true}).count(),0);
 await page.getByRole('button',{name:'Dò thông tin',exact:true}).click();
 await page.getByRole('button',{name:'Che tất cả vùng tìm được'}).waitFor();
 await page.getByRole('button',{name:'Che tất cả vùng tìm được'}).click();
 await page.getByRole('button',{name:'Trắng',exact:true}).click();
 await page.getByText('Đã đổi màu 2 vùng che từ kết quả dò.',{exact:false}).waitFor();
 const downloadPromise=page.waitForEvent('download',{timeout:90000});
 await page.getByRole('button',{name:'Xuất PDF đã che',exact:true}).click();
 const dl=await downloadPromise,bytes=new Uint8Array(await readFile(await dl.path()));
 const outputSize=bytes.byteLength;const output=await PDFDocument.load(bytes,{updateMetadata:false});
 assert.equal(output.getPageCount(),26);assert.equal(output.getTitle(),undefined);
 assert.deepEqual(output.getPages().map(p=>p.getWidth()),Array.from({length:26},(_,i)=>180+i));
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const doc=await getDocument({data:bytes}).promise;
 for(let i=1;i<=26;i++)assert.equal((await(await doc.getPage(i)).getTextContent()).items.length,0);
 await doc.destroy();
 await page.getByRole('heading',{name:'PDF đã chuẩn bị thành công'}).waitFor();
 assert.equal(await page.getByRole('dialog').getByRole('button',{name:'Tải lại PDF ghép'}).isVisible(),true);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({pass:true,pages:26,bytes:outputSize,deviceHint:8,stages:2,oneDownload:true,colorChanged:2,secureTextCount:0,successPopup:true,consoleErrors:errors}));
}finally{await browser.close()}
