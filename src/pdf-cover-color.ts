/** Recolor only covers created from active detection results. Manual covers
 * and other layer identities are unchanged; a real change invalidates the
 * existing reviewed-page snapshot through the editor's immutable commit. */
export function recolorDetectedCovers<T extends {id:string;overlays:readonly {id:string;kind:string;color?:string}[]}>(pages:T[],hits:readonly {id:string;pageId:string}[],color:'#000000'|'#ffffff'){
 const ids=new Map<string,Set<string>>();
 for(const hit of hits){const set=ids.get(hit.pageId)??new Set<string>();set.add(hit.id);ids.set(hit.pageId,set)}
 let changed=0;
 const next=pages.map(page=>{
  const matched=ids.get(page.id);if(!matched)return page;
  let edited=false;const overlays=page.overlays.map(layer=>{
   if(layer.kind!=='cover'||!matched.has(layer.id)||layer.color===color)return layer;
   changed++;edited=true;return {...layer,color,opacity:1};
  });
  return edited?{...page,overlays}:page;
 });
 return {pages:changed?next as T[]:pages,changed};
}
