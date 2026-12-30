// Optional real Chromium integration check; no file upload, only built-in sample.
// Run against an existing local dev/production preview:
// HEPI_PDF_URL=http://127.0.0.1:4173 PLAYWRIGHT_MODULE=playwright-core CHROMIUM_PATH=/path/to/chromium node tests/pdf-utility-fit-ui.cjs
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const base=process.env.HEPI_PDF_URL||'http://127.0.0.1:4173';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function sample(page){
 await page.goto(base);
 await button(page,'Thử với tài liệu mẫu').click();
 await page.locator('.pdf-page').waitFor();
 await button(page,'Không gian PDF').click();
 await page.locator('.advanced-workspace').waitFor();
}
async function metrics(page){
 return page.evaluate(()=>{
  const stage=document.querySelector('main'),pdf=document.querySelector('.pdf-page');
  return {stage:stage.getBoundingClientRect().width,page:pdf.getBoundingClientRect().width,root:document.documentElement.scrollWidth,viewport:innerWidth,widthFit:document.querySelector('[aria-label="Vừa chiều rộng"]')?.getAttribute('aria-pressed')};
 });
}
async function utilityReturn(page,name,group){
 await page.getByRole('group',{name:'Nhóm thao tác'}).getByRole('button',{name:group,exact:true}).click();
 await button(page,name).click();
 await button(page,'Quay lại bản thảo').click();
 await page.locator('.pdf-page').waitFor();
}
(async()=>{
 const options={headless:true,args:['--no-sandbox']};
 if(process.env.CHROMIUM_PATH)options.executablePath=process.env.CHROMIUM_PATH;
 else if(process.env.CHROMIUM_MODULE){const mod=require(process.env.CHROMIUM_MODULE),portable=mod.default||mod;options.executablePath=await portable.executablePath();options.args=[...portable.args,'--no-sandbox']}
 const browser=await chromium.launch(options);
 try{
  const desktop=await browser.newPage({viewport:{width:1363,height:936}});
  await sample(desktop);
  await utilityReturn(desktop,'Tài liệu & dữ liệu','Nâng cao');
  await button(desktop,'Vừa chiều rộng').click();
  const before=await metrics(desktop);
  await desktop.getByRole('separator',{name:'Đổi độ rộng bảng công cụ'}).press('End');
  await desktop.waitForFunction(({stage,page})=>document.querySelector('main').getBoundingClientRect().width<stage-100&&document.querySelector('.pdf-page').getBoundingClientRect().width<page-100,before);
  const after=await metrics(desktop);
  assert.equal(after.widthFit,'true');assert(after.page<after.stage);assert(after.root<=after.viewport);
  await desktop.getByRole('separator',{name:'Đổi độ rộng bảng công cụ'}).press('Home');
  await desktop.getByRole('group',{name:'Nhóm thao tác'}).getByRole('button',{name:'Chuyển đổi',exact:true}).click();
  await button(desktop,'Nén PDF').click();
  const active=await desktop.locator('.mobile-tool-switcher').evaluate(el=>{const r=el.getBoundingClientRect(),a=el.querySelector('[aria-pressed=true]').getBoundingClientRect();return a.left>=r.left-1&&a.right<=r.right+1});
  assert(active,'Selected conversion control must remain visible after utility remount');
  await desktop.close();
  for(const width of [320,390]){
   const mobile=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
   await sample(mobile);
   await utilityReturn(mobile,'Tài liệu & dữ liệu','Nâng cao');
   const fit=await metrics(mobile);assert(fit.root<=fit.viewport);assert(fit.page<=fit.stage);
   await mobile.getByRole('tab',{name:'Xem lại',exact:true}).click();
   assert(await button(mobile,'Chạy quy trình').isVisible());
   assert(await mobile.locator('.mobile-bottom').getByRole('button',{name:'Xuất PDF',exact:true}).isVisible());
   await mobile.close();
  }
  console.log('Utility return fit, active tool reveal, mobile workflow action distinction: PASS');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
