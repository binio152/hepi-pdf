/** A saved match is valid only for the exact immutable page it was scanned
 * from. Reordering a draft doesn't invalidate that page, but it changes the
 * document order. A missing selection is -1, never the first match. */
export function searchNavigation<P extends {id:string},H extends {id:string;pageId:string;sourcePage:P}>(pages:readonly P[],hits:readonly H[],selectedId:string){
 const pageOrder=new Map(pages.map((page,index)=>[page.id,{page,index}]));
 const hitsInOrder=hits.filter(hit=>pageOrder.get(hit.pageId)?.page===hit.sourcePage)
  .sort((a,b)=>pageOrder.get(a.pageId)!.index-pageOrder.get(b.pageId)!.index);
 return {hitsInOrder,activeIndex:hitsInOrder.findIndex(hit=>hit.id===selectedId)};
}

/** Match scanned coverage by immutable page identity, not array order. A
 * duplicate, inserted page or edited previously-unmatched page needs a rerun. */
export function sameSearchCoverage<P>(scanned:readonly P[],requested:readonly P[]){
 if(scanned.length!==requested.length)return false;
 const covered=new Set(scanned);
 return covered.size===scanned.length&&requested.every(page=>covered.has(page))&&new Set(requested).size===requested.length;
}
