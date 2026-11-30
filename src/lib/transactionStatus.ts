export type WorkflowStatus = 'pending' | 'processing' | 'approved' | 'rejected';
const fundingAliases: Record<string,string> = { completed: 'approved', failed: 'rejected', pending: 'pending' };

export function visibleTransactionStatus(transaction: { type: string; status: string; workflow_status?: WorkflowStatus }): string {
 if (['deposit','nowpayments_deposit','withdrawal'].includes(transaction.type)) {
  return transaction.workflow_status || fundingAliases[transaction.status] || transaction.status;
 }
 return transaction.status;
}
