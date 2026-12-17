import { payoutExpiryError } from './identity-date'

export function manualPayoutInputError(idNumber: string, type: string, expiryDate: string): string | null {
  if (!idNumber.trim() || idNumber.trim().length > 100 || /[\x00-\x1f\x7f]/.test(idNumber.trim())) return 'أدخل رقم هوية صحيحاً'
  if (!['national', 'passport'].includes(type)) return 'اختر نوع الوثيقة'
  if (!expiryDate) return 'أدخل تاريخ انتهاء الهوية'
  return payoutExpiryError(expiryDate)
}

/** Explicit display-only projection; ID metadata and bearer search tokens stay in memory. */
export function payoutRecoverySnapshot(result: { reference: string; networkKey: string; amount?: number; currencyCode?: string;
  senderName?: string; senderMobile?: string; receiverName?: string; receiverMobile?: string },
  payoutMethod: 'cash' | 'wallet', manualArchive: boolean) {
  return { identityEvidenceMode: manualArchive ? 'manual_archive' as const : undefined,
    searchToken: '', reference: result.reference, networkKey: result.networkKey,
    amount: result.amount, currencyCode: result.currencyCode, senderName: result.senderName, senderMobile: result.senderMobile,
    receiverName: result.receiverName, receiverMobile: result.receiverMobile,
    identityStatus: 'existing' as const, candidates: [], pendingPayoutMethod: payoutMethod }
}
