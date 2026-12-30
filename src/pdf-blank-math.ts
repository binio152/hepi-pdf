/** Conservative near-white test. This is a visual heuristic, not a statement
 * that the PDF has no hidden objects or that removing it is safe. */
export function inspectBlankPixels(pixels:Uint8ClampedArray,width:number,height:number){
 const count=width*height;
 if(!Number.isSafeInteger(count)||count<=0||pixels.length!==count*4)throw Error('Dữ liệu ảnh trang không hợp lệ.');
 let strong=0,subtle=0,totalDeficit=0;
 for(let i=0;i<pixels.length;i+=4){
  // Composite transparent pixels onto white, the PDF viewer background.
  // Any saturated colour is treated as ink even if luminance is high.
  const deficit=(255-Math.min(pixels[i],pixels[i+1],pixels[i+2]))*pixels[i+3]/255;
  totalDeficit+=deficit;
  if(deficit>=5)strong++;
  else if(deficit>=2)subtle++;
 }
 const meanDeficit=totalDeficit/count,subtleFraction=subtle/count;
 // A single stronger pixel suffices to deny a blank candidate. Soft
 // antialiasing/noise is tolerated only below 0.1%, with a very white mean.
 const likelyBlank=strong===0&&subtleFraction<=.001&&meanDeficit<=.25;
 const score=likelyBlank?Math.max(0,Math.min(1,1-meanDeficit/255-subtleFraction)):0;
 return {likelyBlank,score,strongPixels:strong,subtlePixels:subtle,meanDeficit};
}
