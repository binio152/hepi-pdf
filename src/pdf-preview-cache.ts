/** One in-memory, bounded preview result. Identity is a reference to immutable
 * document pages plus a fingerprint of the settings used for that export.
 * Never persist file contents; privacy/redaction exports are not cached. */
export type PdfPreviewDraft={bytes:Uint8Array;filename:string;pageCount:number;initialPage:number;fullDocument:boolean};
export type PreviewKey={pages:object;settings:string};
export const MAX_PREVIEW_CACHE_BYTES=32*1024*1024;
export class PreviewDraftCache{
 private item:{key:PreviewKey;draft:PdfPreviewDraft}|null=null;
 clear(){this.item=null}
 private matches(key:PreviewKey|null){return !!key&&!!this.item&&this.item.key.pages===key.pages&&this.item.key.settings===key.settings}
 invalidate(key:PreviewKey|null){if(!this.matches(key))this.clear()}
 get(key:PreviewKey|null,currentIndex:number){if(!this.matches(key)||!this.item)return null;const draft=this.item.draft;return {...draft,initialPage:draft.fullDocument?Math.max(0,Math.min(draft.pageCount-1,currentIndex)):draft.initialPage}}
 put(key:PreviewKey|null,draft:PdfPreviewDraft){this.clear();if(key&&draft.bytes.byteLength<=MAX_PREVIEW_CACHE_BYTES&&draft.pageCount<=250)this.item={key,draft}}
}
