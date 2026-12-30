/** Prepare same-origin PDF.js/OCR runtime assets from installed packages.
 * Nothing is downloaded at app runtime from a third-party server. */
import {cpSync,existsSync,mkdirSync,readdirSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),require=createRequire(join(root,'package.json'));
const vendor=join(root,'public','vendor');mkdirSync(vendor,{recursive:true});
function packageDirectory(name){
 try{return dirname(require.resolve(name+'/package.json'))}
 catch{
  let p=dirname(require.resolve(name));
  while(p!==dirname(p)&&!existsSync(join(p,'package.json')))p=dirname(p);
  return p;
 }
}
function copy(source,target){if(existsSync(source)){mkdirSync(dirname(target),{recursive:true});cpSync(source,target,{recursive:true,force:true})}}
const pdf=packageDirectory('pdfjs-dist'),pdfOut=join(vendor,'pdfjs');
rmSync(pdfOut,{recursive:true,force:true});mkdirSync(pdfOut,{recursive:true});
for(const name of ['cmaps','standard_fonts','wasm','iccs','LICENSE','CODE_OF_CONDUCT.md'])copy(join(pdf,name),join(pdfOut,name));
if(!existsSync(join(pdfOut,'cmaps'))||!existsSync(join(pdfOut,'standard_fonts')))throw Error('Missing PDF.js vendor resources.');
console.log('Prepared local PDF.js fonts/CMaps/WASM.');
// OCR is optional until dependencies are present. Explicit local paths are
// used by pdf-ocr.ts; no fallbacks to a CDN.
let tess,core,eng,vie;
try{tess=packageDirectory('tesseract.js');core=packageDirectory('tesseract.js-core');eng=packageDirectory('@tesseract.js-data/eng');vie=packageDirectory('@tesseract.js-data/vie')}catch{console.log('OCR dependencies absent. PDF viewer still works.');process.exit(0)}
const ocr=join(vendor,'ocr');rmSync(ocr,{recursive:true,force:true});mkdirSync(join(ocr,'core'),{recursive:true});mkdirSync(join(ocr,'lang'),{recursive:true});
copy(join(tess,'dist','worker.min.js'),join(ocr,'worker.min.js'));
copy(join(tess,'dist','worker.min.js.LICENSE.txt'),join(ocr,'worker.min.js.LICENSE.txt'));
for(const file of readdirSync(core))if(/^tesseract-core(?:-simd|-relaxedsimd)?-lstm\.(?:wasm\.js|wasm)$/.test(file))copyFileSync(join(core,file),join(ocr,'core',file));
for(const [lang,folder] of [['eng',eng],['vie',vie]]){
 const candidates=['4.0.0_fast/'+lang+'.traineddata.gz','4.0.0_best_int/'+lang+'.traineddata.gz','4.0.0/'+lang+'.traineddata.gz',lang+'.traineddata.gz'];
 const path=candidates.map(candidate=>join(folder,candidate)).find(existsSync);
 if(!path)throw Error('Missing local OCR model '+lang);
 copyFileSync(path,join(ocr,'lang',lang+'.traineddata.gz'));
 for(const name of ['LICENSE','LICENSE.md','NOTICE'])copy(join(folder,name),join(ocr,'license-model-'+lang+'-'+name));
 console.log('Prepared '+lang+' OCR model from '+path.slice(folder.length+1));
}
for(const [prefix,folder] of [['tesseract',tess],['core',core]])for(const name of ['LICENSE','LICENSE.md','NOTICE'])copy(join(folder,name),join(ocr,prefix+'-'+name));
if(!existsSync(join(ocr,'worker.min.js'))||!readdirSync(join(ocr,'core')).some(file=>file.endsWith('.wasm.js')))throw Error('OCR worker/core assets missing.');
writeFileSync(join(ocr,'NOTICE.txt'),'Tesseract.js (Apache-2.0), tesseract.js-core, language data from @tesseract.js-data/eng and vie (4.0.0_best_int integerized LSTM models), upstream Tesseract open-source distributions. Source: https://github.com/naptha/tesseract.js and https://github.com/naptha/tessdata and https://github.com/tesseract-ocr/tessdata_best.\n');
console.log('Prepared local OCR worker/core/languages.');
