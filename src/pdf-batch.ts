/** Bounded, independent-file batch workflow. The UI does not concatenate files. */
import type {PdfWorkflowRecipe,WorkflowResult} from './pdf-workflow.ts';
export const MAX_BATCH_FILES=20, MAX_BATCH_FILE_BYTES=120*1024*1024, MAX_BATCH_INPUT_BYTES=250*1024*1024, MAX_BATCH_OUTPUT_BYTES=100*1024*1024;
export type BatchFileInfo={name:string;size:number};
export function validateBatch(files:readonly BatchFileInfo[]){
 if(!files.length||files.length>MAX_BATCH_FILES)throw Error('Chọn từ 1 đến 20 tệp PDF.');
 if(files.some(f=>!Number.isSafeInteger(f.size)||f.size<=0||f.size>MAX_BATCH_FILE_BYTES))throw Error('Mỗi PDF cần nhỏ hơn hoặc bằng 120 MiB và không được rỗng.');
 if(files.reduce((n,f)=>n+f.size,0)>MAX_BATCH_INPUT_BYTES)throw Error('Tổng PDF tối đa 250 MiB mỗi lượt.');
}
export function batchFilename(name:string,index:number){const clean=name.replace(/\.pdf$/i,'').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'_').trim().slice(0,100)||'Tai-lieu';return String(index+1).padStart(2,'0')+'-'+clean+'-quy-trinh.pdf'}
export type BatchRequest={file:File;recipe:PdfWorkflowRecipe;index:number;remainingOutput:number};
export type BatchMessage={kind:'progress';done:number;total:number}|{kind:'success';result:WorkflowResult}|{kind:'error';message:string};
export function withinOutputBudget(bytes:number,remaining:number){return Number.isSafeInteger(bytes)&&bytes>0&&bytes<=remaining&&remaining<=MAX_BATCH_OUTPUT_BYTES}
