"use client"

import { useEffect, useState } from 'react'
import { useAgentAccess } from '@/components/agent-permissions'
import { RemittanceSearchPay } from './remittance-search-pay'
import { loadPendingRemittance } from '@/lib/pending-remittance'

export function RemittancePayoutPanel() {
  const { ready, hasPermission } = useAgentAccess()
  const [mode, setMode] = useState<'digital' | 'manual_archive'>('digital')
  const [restored, setRestored] = useState(false)
  const [locked, setLocked] = useState(false)
  const canManual = hasPermission('allowPayRemittance') && hasPermission('allowManualIdentityArchive')
  useEffect(() => {
    if (!ready) return
    const pending = loadPendingRemittance<{ identityEvidenceMode?: string }>('pay')
    if (pending) setMode(pending.snapshot.identityEvidenceMode === 'manual_archive' ? 'manual_archive' : 'digital')
    else if (!locked) setMode(canManual ? 'manual_archive' : 'digital')
    setRestored(true)
  }, [ready, canManual, locked])
  if (!restored) return <p role="status">جاري تحميل عمليات الصرف...</p>
  return <RemittanceSearchPay key={mode} manualArchive={mode === 'manual_archive'} onLockedChange={setLocked} />
}
