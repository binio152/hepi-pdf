const assert=require('node:assert/strict'),fs=require('fs/promises');
const {PDFDocument,StandardFonts}=require('pdf-lib')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
;(async()=>{
const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);pdf.setTitle('source private metadata');for(let i=0;i<11;i++){const p=pdf.addPage([220,300]);p.drawText('Page '+(i+1),{x:15,y:250,font,size:14});if(i===0)p.drawText('Phone: 0912 345 678',{x:15,y:200,font,size:12});}
const source=Buffer.from(await pdf.save());const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const p=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));let confirm=true;p.on('dialog',d=>confirm?d.accept():d.dismiss());
 await p.goto((process.env.HEPI_PDF_URL||'http://127.0.0.1:5190'));console.log('open');
 assert.equal(await p.locator('.tool-card').filter({hasText:'Không gian PDF'}).count(),0);assert.equal(await p.getByRole('button',{name:'Không gian PDF',exact:true}).count(),1);
 assert.deepEqual(await p.locator('.tool-group').filter({has:p.getByRole('heading',{name:'Làm việc nhanh',exact:true})}).locator('strong').allTextContents(),['Quy trình nhanh','Xử lý hàng loạt']);
 await p.getByRole('button',{name:'Không gian PDF',exact:true}).click();
 await p.locator('input[type=file]').first().setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:source});
 await p.getByRole('heading',{name:'Chỉnh sửa PDF',exact:true}).waitFor();
 await p.getByLabel('Công cụ khác').selectOption('phone');
 await p.getByLabel('Trang mỗi đoạn').selectOption('10');
 const control=p.getByRole('region',{name:'Xuất theo đoạn'});assert.match(await control.innerText(),/2 đoạn dự kiến/);
 confirm=false;await control.getByRole('button',{name:'Bắt đầu xử lý theo đoạn'}).click();assert.match(await control.innerText(),/2 đoạn dự kiến/);
 confirm=true;await control.getByRole('button',{name:'Bắt đầu xử lý theo đoạn'}).click();await control.getByRole('button',{name:'Đã rà, xử lý đoạn này'}).waitFor({timeout:60000});console.log('stage started');
 assert.match(await control.innerText(),/0\/2 đoạn hoàn tất/);assert.equal(await p.getByLabel('Trang cần dò – khoảng trang').inputValue(),'1-10');
 // Source scan uses existing PDF.js handles; user still reviews proposed masks.
 await p.getByRole('button',{name:'Dò thông tin',exact:true}).click();await p.locator('.phone-hit').first().waitFor({timeout:90000});assert.equal(await p.locator('.phone-hit').count(),1);
 await p.getByRole('button',{name:'Che vùng này'}).click();assert.equal(await p.locator('.annotation-box').count(),1);
 confirm=false;await control.getByRole('button',{name:'Đã rà, xử lý đoạn này'}).click();assert.match(await control.innerText(),/0\/2 đoạn hoàn tất/);confirm=true;
 await control.getByRole('button',{name:'Đã rà, xử lý đoạn này'}).click();await p.waitForFunction(()=>document.querySelector('.secure-stages')?.textContent.includes('1/2 đoạn hoàn tất'),{},{timeout:90000});console.log('stage one');
 assert.match(await control.innerText(),/Trang 11/);
 // Current workspace shortcut preserves the document and covers.
 await p.getByRole('button',{name:'Không gian PDF',exact:true}).click();await p.getByRole('heading',{name:'Chỉnh sửa PDF',exact:true}).waitFor();assert.match(await p.locator('.document-name').innerText(),/11 trang/);await p.getByLabel('Công cụ khác').selectOption('phone');assert.match(await control.innerText(),/1\/2 đoạn hoàn tất/);
 // Undoing the actual prior stage mask invalidates only that chunk; redo restores it.
 await p.getByRole('button',{name:'Hoàn tác (Ctrl+Z)'}).click();await p.waitForFunction(()=>document.querySelector('.secure-stages')?.textContent.includes('0/2 đoạn hoàn tất'));await p.getByRole('button',{name:'Làm lại'}).click();await p.waitForFunction(()=>document.querySelector('.secure-stages')?.textContent.includes('1/2 đoạn hoàn tất'));
 await control.getByRole('button',{name:'Xem trang đầu đoạn'}).click();assert.equal(await p.locator('.page-index').innerText(),'11 / 11');
 await p.getByRole('button',{name:'Dò thông tin',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.phone-results')?.textContent.includes('Đã dò 11/11 trang'),{},{timeout:90000});
 await control.getByRole('button',{name:'Đã rà, xử lý đoạn này'}).click();await control.getByRole('button',{name:'Ghép và xem PDF cuối'}).waitFor({timeout:90000});console.log('stage two');
 assert.match(await control.innerText(),/2\/2 đoạn hoàn tất/);
 const downloads=[];p.on('download',x=>downloads.push(x));await control.getByRole('button',{name:'Ghép và xem PDF cuối'}).click();
 const dialog=p.getByRole('dialog',{name:'Xem trước khi xuất'});await dialog.waitFor({timeout:90000});assert.equal(downloads.length,0);
 const dp=p.waitForEvent('download');await dialog.getByRole('button',{name:'Tải PDF'}).click();const dl=await dp;const bytes=new Uint8Array(await fs.readFile(await dl.path()));const result=await PDFDocument.load(bytes,{updateMetadata:false});assert.equal(result.getPageCount(),11);assert.equal(result.getTitle(),undefined);
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const doc=await getDocument({data:bytes}).promise;for(let i=1;i<=11;i++)assert.equal((await (await doc.getPage(i)).getTextContent()).items.length,0);await doc.destroy();
 assert.equal(await control.getByRole('button',{name:'Dọn đoạn tạm'}).count(),0);assert(await control.getByRole('button',{name:'Xem / tải lại bản ghép'}).isVisible());assert.deepEqual(errors,[]);console.log('stage workflow PASS: explicit confirmation, direct scan, same workspace, stale/redo, empty reviewed stage, final 11 pages secure, chunks disposed after download, retry final available');
 for(const width of [320,390]){const m=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});await m.goto((process.env.HEPI_PDF_URL||'http://127.0.0.1:5190'));assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await m.getByRole('button',{name:'Không gian PDF',exact:true}).click();await m.locator('input[type=file]').first().setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:source});await m.getByRole('button',{name:'Công cụ',exact:true}).click();await m.getByRole('heading',{name:'Chỉnh sửa PDF',exact:true}).waitFor();assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await m.close();console.log('workspace '+width+'px PASS')}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
