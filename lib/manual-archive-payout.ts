import { loadPendingRemittance, savePendingRemittance } from './pending-remittance'

export type ManualPayoutSnapshot = {
  identityEvidenceMode: 'manual_archive'
  networkKey: string
  reference: string
  archiveReference: string
}

export function manualPayoutInputError(network: string, remittance: string, archive: string): string | null {
  if (!network) return 'اختر شبكة حوالات محلية'
  if (!remittance.trim() || remittance.trim().length > 128) return 'أدخل رقم حوالة صحيحاً'
  if (!archive.trim() || archive.trim().length > 200 || /[\x00-\x1f\x7f]/.test(archive.trim())) return 'أدخل مرجع الأرشيف اليدوي (حتى 200 حرف)'
  return null
}

/** Persist only the original request references, never receiver identity details. */
export function retainManualPayout(key: string, snapshot: ManualPayoutSnapshot): boolean {
  savePendingRemittance('pay', { key, startedAt: Date.now(), snapshot })
  return loadPendingRemittance<ManualPayoutSnapshot>('pay')?.key === key
}
