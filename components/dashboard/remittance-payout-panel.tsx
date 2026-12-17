"use client"

import { useEffect, useState } from 'react'
import { useAgentAccess } from '@/components/agent-permissions'
import { RemittanceSearchPay } from './remittance-search-pay'
import { ManualArchivePayout } from './manual-archive-payout'
import { loadPendingRemittance } from '@/lib/pending-remittance'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

export function RemittancePayoutPanel() {
  const { hasPermission } = useAgentAccess()
  const [mode, setMode] = useState<'digital' | 'manual_archive'>('digital')
  const [restored, setRestored] = useState(false)
  const [locked, setLocked] = useState(false)
  const canManual = hasPermission('allowPayRemittance') && hasPermission('allowManualIdentityArchive')
  useEffect(() => {
    const pending = loadPendingRemittance<{ identityEvidenceMode?: string }>('pay')
    if (pending?.snapshot.identityEvidenceMode === 'manual_archive') setMode('manual_archive')
    setRestored(true)
  }, [])
  const choose = (next: typeof mode) => {
    if (next === mode) return
    if (locked || loadPendingRemittance('pay')) { toast.error('تحقق من نتيجة عملية الصرف السابقة أولاً'); return }
    setMode(next)
  }
  if (!restored) return <p role="status">جاري تحميل عمليات الصرف...</p>
  return <div className="space-y-5">
    {(canManual || mode === 'manual_archive') && <div className="flex flex-wrap gap-2 print:hidden" role="group" aria-label="طريقة أرشفة هوية المستلم">
      <Button type="button" variant={mode === 'digital' ? 'default' : 'outline'} disabled={locked} onClick={() => choose('digital')}>صرف بالهوية الإلكترونية</Button>
      <Button type="button" variant={mode === 'manual_archive' ? 'default' : 'outline'} disabled={locked || !canManual} onClick={() => choose('manual_archive')}>صرف محلي بأرشفة يدوية</Button>
    </div>}
    {mode === 'manual_archive' ? <ManualArchivePayout onLockedChange={setLocked} /> : <RemittanceSearchPay />}
  </div>
}
