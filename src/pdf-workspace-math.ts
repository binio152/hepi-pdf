/** Crops are fractions of the original visible page in its current rotation.
 * Subsequent crops compose relative to the already-cropped visible region. */
export type DraftCrop={left:number;top:number;right:number;bottom:number};
export const EMPTY_CROP:DraftCrop={left:0,top:0,right:0,bottom:0};
export function cropSignature(c?:DraftCrop){return c?[c.left,c.top,c.right,c.bottom].join(','):''}
export function validateDraftCrop(c:DraftCrop){
 if(!Object.values(c).every(n=>Number.isFinite(n)&&n>=0&&n<1)||c.left+c.right>=1||c.top+c.bottom>=1)throw Error('Lề cắt không hợp lệ.');
 return c;
}
export function composeDraftCrop(existing:DraftCrop|undefined,relative:DraftCrop):DraftCrop{
 const old=validateDraftCrop(existing??EMPTY_CROP),next=validateDraftCrop(relative),w=1-old.left-old.right,h=1-old.top-old.bottom;
 return validateDraftCrop({left:old.left+next.left*w,right:old.right+next.right*w,top:old.top+next.top*h,bottom:old.bottom+next.bottom*h});
}
export function rotateDraftCrop(c?:DraftCrop):DraftCrop|undefined{return c?{left:c.bottom,top:c.left,right:c.top,bottom:c.right}:undefined}
export function uncroppedSize(width:number,height:number,crop?:DraftCrop){
 if(!crop)return {width,height};validateDraftCrop(crop);return {width:width/(1-crop.left-crop.right),height:height/(1-crop.top-crop.bottom)}
}
export function croppedSize(width:number,height:number,relative:DraftCrop){
 validateDraftCrop(relative);const w=width*(1-relative.left-relative.right),h=height*(1-relative.top-relative.bottom);
 if(w<1||h<1||!Number.isFinite(w)||!Number.isFinite(h))throw Error('Vùng giữ lại quá nhỏ.');
 return {width:w,height:h}
}
