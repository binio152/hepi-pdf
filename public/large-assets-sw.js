/* Local immutable runtime assets only. Never cache PDF bytes, user output,
 * documents, API requests or HTML. No background network requests. */
const CACHE='hepi-large-static-v1-pdfjs5.7.284-tess7.0.0';
const PREFIX='hepi-large-static-';
const scope=new URL(self.registration.scope);
function isStatic(request){
 if(request.method!=='GET')return false;
 const url=new URL(request.url);
 if(url.origin!==scope.origin||url.search||!url.pathname.startsWith(scope.pathname))return false;
 const path=url.pathname.slice(scope.pathname.length);
 return /^vendor\/(pdfjs|ocr)\/[a-zA-Z0-9_./-]+\.(?:js|mjs|wasm|gz|bcmap|pfb|ttf|otf|icc|bin)$/.test(path)&&!path.includes('..')
  || /^assets\/[a-zA-Z0-9_-]+\.(?:js|mjs|wasm|css|woff2|ttf)$/.test(path);
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 if(!isStatic(event.request))return;
 event.respondWith((async()=>{
  let cache;try{cache=await caches.open(CACHE);const hit=await cache.match(event.request);if(hit)return hit}catch{/* storage unavailable; still try network */}
  const response=await fetch(event.request);
  if(cache&&response.ok&&response.type==='basic')try{await cache.put(event.request,response.clone())}catch{/* quota: do not fail a successful asset load */}
  return response;
 })());
});
