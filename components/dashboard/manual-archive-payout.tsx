"use client"

import { useEffect, useRef, useState } from 'react'
import { apiClient } from '@/lib/api'
import { clearPendingRemittance, hasUncertainRemittanceOutcome, loadPendingRemittance } from '@/lib/pending-remittance'
import { manualPayoutInputError, retainManualPayout, type ManualPayoutSnapshot } from '@/lib/manual-archive-payout'
import { useAgentAccess } from '@/components/agent-permissions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2 } from 'lucide-react'

export function ManualArchivePayout({ onLockedChange }: { onLockedChange: (locked: boolean) => void }) {
  const { hasPermission } = useAgentAccess()
  const canPay = hasPermission('allowPayRemittance') && hasPermission('allowManualIdentityArchive')
  const [networks, setNetworks] = useState<Array<{ key: string; name: string }>>([])
  const [loading, setLoading] = useState(true)
  const [network, setNetwork] = useState('')
  const [remittance, setRemittance] = useState('')
  const [archive, setArchive] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<Record<string, any> | null>(null)
  const inFlight = useRef(false)
  const locked = busy || pendingKey !== null

  useEffect(() => { onLockedChange(locked) }, [locked, onLockedChange])
  useEffect(() => {
    const pending = loadPendingRemittance<ManualPayoutSnapshot>('pay')
    if (pending?.snapshot.identityEvidenceMode === 'manual_archive') {
      setNetwork(pending.snapshot.networkKey); setRemittance(pending.snapshot.reference)
      setArchive(pending.snapshot.archiveReference); setPendingKey(pending.key)
      setMessage('تم استعادة طلب صرف سابق. تحقق من نتيجته قبل أي صرف جديد.')
    }
    let cancelled = false
    void apiClient.getDistWallets().then(response => {
      if (!cancelled && response.success) setNetworks((response.docs || []).filter((item: any) => item.localPayout === true))
      else if (!cancelled) setMessage(response.message || 'تعذر تحميل الشبكات المحلية')
    }).catch(() => { if (!cancelled) setMessage('تعذر تحميل الشبكات المحلية') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!locked) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [locked])

  const complete = (data: Record<string, any>) => {
    clearPendingRemittance('pay'); setPendingKey(null); setResult(data); setMessage('تم صرف الحوالة نقداً بنجاح')
  }
  const pay = async () => {
    if (inFlight.current || pendingKey || !canPay) return
    const error = manualPayoutInputError(network, remittance, archive)
    if (error) { setMessage(error); return }
    const previous = loadPendingRemittance('pay')
    if (previous) { setMessage('توجد عملية صرف غير محسومة. تحقق منها أولاً.'); setConfirm(false); return }
    const key = crypto.randomUUID()
    const snapshot: ManualPayoutSnapshot = { identityEvidenceMode: 'manual_archive', networkKey: network,
      reference: remittance.trim(), archiveReference: archive.trim() }
    if (!retainManualPayout(key, snapshot)) { setMessage('تعذر حفظ مرجع العملية في المتصفح. أعد المحاولة قبل الصرف.'); setConfirm(false); return }
    inFlight.current = true; setBusy(true); setPendingKey(key); setConfirm(false); setMessage('جاري صرف الحوالة المحلية...')
    try {
      const response = await apiClient.agentManualArchivePay(network, snapshot.reference, snapshot.archiveReference, key)
      if (response.success) complete(response.data || {})
      else if (hasUncertainRemittanceOutcome(response) || response.code === 'IDEMPOTENCY_KEY_REUSED')
        setMessage('نتيجة الصرف غير محسومة. لا تُعد الصرف؛ تحقق من العملية الأصلية.')
      else { clearPendingRemittance('pay'); setPendingKey(null); setMessage(response.message || 'تعذر صرف الحوالة') }
    } catch { setMessage('تعذر الاتصال. قد تكون الحوالة صُرفت؛ تحقق من العملية الأصلية.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  const verify = async () => {
    if (!pendingKey || inFlight.current) return
    inFlight.current = true; setBusy(true)
    try {
      const response = await apiClient.agentRemittanceVerify('pay', pendingKey)
      if (response.success && response.status === 'completed') complete(response.data || {})
      else if (['failed', 'cancelled'].includes(response.status || '')) {
        clearPendingRemittance('pay'); setPendingKey(null); setMessage(response.message || 'أكد الخادم عدم إتمام عملية الصرف')
      } else setMessage('العملية لم تُحسم بعد. احتفظ بمرجع العملية وراجع الإدارة؛ لا تُعد الصرف.')
    } catch { setMessage('تعذر التحقق من العملية. لا تُعد الصرف.') }
    finally { inFlight.current = false; setBusy(false) }
  }

  return <Card dir="rtl">
    <CardHeader><CardTitle>صرف حوالة محلية — أرشفة يدوية</CardTitle>
      <CardDescription>أدخل رقم الحوالة ومرجع ملف الهوية في الأرشيف اليدوي. تُقرأ بيانات الحوالة من السجل المحلي عند الصرف.</CardDescription></CardHeader>
    <CardContent className="space-y-5">
      {message && <Alert role="status"><AlertTitle>{result ? 'تم الصرف' : pendingKey ? 'متابعة عملية الصرف' : 'حالة الطلب'}</AlertTitle><AlertDescription>{message}</AlertDescription></Alert>}
      {pendingKey && <div className="space-y-2"><p className="break-all text-sm">مرجع العملية: <bdi>{pendingKey}</bdi></p>
        <Button type="button" disabled={busy} onClick={() => void verify()}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}التحقق من نتيجة الصرف</Button></div>}
      {result ? <div className="space-y-3 rounded-lg border p-4">
        <p>رقم الحوالة: <bdi>{result.reference || result.expressId || result.expressid || remittance}</bdi></p>
        {result.receiverName && <p>المستلم: {result.receiverName}</p>}
        <p>المبلغ: <bdi>{result.baseAmount ?? result.amount} {result.currencyCode || result.currency}</bdi></p>
        <p>مرجع الأرشيف: <bdi>{archive}</bdi></p><p>رقم العملية: <bdi>{result.txId || result.payoutTransactionId}</bdi></p>
        <Button type="button" variant="outline" onClick={() => { setResult(null); setRemittance(''); setArchive(''); setMessage('') }}>صرف حوالة أخرى</Button>
      </div> : <form className="space-y-4" onSubmit={event => { event.preventDefault(); const error = manualPayoutInputError(network, remittance, archive); if (error) setMessage(error); else setConfirm(true) }}>
        <fieldset disabled={locked || !canPay} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="manual-network">الشبكة المحلية</Label><Select value={network} onValueChange={setNetwork} disabled={locked || !canPay || loading}>
            <SelectTrigger id="manual-network"><SelectValue placeholder={loading ? 'جاري تحميل الشبكات...' : 'اختر الشبكة المحلية'} /></SelectTrigger>
            <SelectContent>{networks.map(item => <SelectItem key={item.key} value={item.key}>{item.name}</SelectItem>)}</SelectContent></Select>
            {!loading && !networks.length && <p className="text-sm text-muted-foreground">لا توجد شبكة محلية متاحة لحسابك.</p>}</div>
          <div className="space-y-2"><Label htmlFor="manual-remittance">رقم الحوالة</Label><Input id="manual-remittance" value={remittance} onChange={event => setRemittance(event.target.value)} maxLength={128} dir="ltr" required /></div>
          <div className="space-y-2"><Label htmlFor="manual-archive">مرجع الأرشيف اليدوي</Label><Input id="manual-archive" value={archive} onChange={event => setArchive(event.target.value)} maxLength={200} required placeholder="رقم الملف أو الإيصال" /></div>
          <Button type="submit" disabled={locked || !canPay || !network || loading}>متابعة الصرف النقدي</Button>
        </fieldset>
        {!canPay && <p role="alert" className="text-sm text-destructive">صلاحية الصرف بالأرشفة اليدوية غير متاحة لحسابك.</p>}
      </form>}
      <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open) }}><DialogContent dir="rtl">
        <DialogHeader><DialogTitle>تأكيد صرف حوالة محلية نقداً</DialogTitle><DialogDescription>سيتم صرف الحوالة مباشرةً وفق بياناتها المحلية وتسجيل مرجع الأرشيف اليدوي.</DialogDescription></DialogHeader>
        <p>الشبكة: {networks.find(item => item.key === network)?.name}</p><p>رقم الحوالة: <bdi>{remittance.trim()}</bdi></p><p>مرجع الأرشيف: <bdi>{archive.trim()}</bdi></p>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setConfirm(false)}>رجوع</Button><Button type="button" disabled={busy || !canPay || locked} onClick={() => void pay()}>تأكيد الصرف النقدي</Button></DialogFooter>
      </DialogContent></Dialog>
    </CardContent>
  </Card>
}
