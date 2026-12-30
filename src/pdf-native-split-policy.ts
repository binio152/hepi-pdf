const MiB=1024*1024;
export function nativeSplitSourceLimit(constrained:boolean){return (constrained?40:100)*MiB}
export class NativeSplitPartBudgetError extends Error{constructor(){super('Đoạn PDF vượt giới hạn kích thước an toàn. Có thể chia nhỏ đoạn chứa nhiều trang.');this.name='NativeSplitPartBudgetError'}}
