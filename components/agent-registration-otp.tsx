"use client"

import { useEffect, useRef, useState } from 'react'
import { apiClient, type AgentWalletRegistration } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function AgentRegistrationOtp({ registrationId,walletId,mobileMasked,resendAfter = 0,onVerified }: {
  registrationId?: string; walletId?: string; mobileMasked?: string; resendAfter?: number
  onVerified: (registration: AgentWalletRegistration) => void
}) {
  const [code,setCode] = useState('')
  const [cooldown,setCooldown] = useState(resendAfter)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [sent,setSent] = useState(false)
  const [testOtp,setTestOtp] = useState('')
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } },[])
  useEffect(() => { setCooldown(resendAfter) },[resendAfter])
  useEffect(() => {
    if (!cooldown) return
    const timer = setInterval(() => setCooldown(value => Math.max(0,value-1)),1000)
    return () => clearInterval(timer)
  },[cooldown])
  async function submit(action: 'send' | 'verify') {
    if (inFlight.current || action === 'send' && cooldown>0) return
    inFlight.current = true; setBusy(true); setError('')
    try {
      const response = registrationId ? await apiClient.walletRegistrationOtp(registrationId,action,code)
        : await apiClient.existingWalletOtp(walletId!,action,code)
      if (!mounted.current) return
      if (!response.success) { setError(response.message || 'تعذر تأكيد الجوال'); return }
      if (response.registration?.mobileVerified) { onVerified(response.registration); return }
      if (action === 'send') {
        setSent(true); setCode(''); setTestOtp(response.testOtp || '')
        setCooldown(response.resendAfter || 60)
        if (response.deliveryFailed) setError('تعذر تأكيد وصول الرسالة. انتظر رمز العميل أو أعد الإرسال بعد انتهاء المهلة.')
      }
    } catch { if (mounted.current) setError('تعذر الاتصال بالخادم. أعد المحاولة.') }
    finally { inFlight.current = false; if (mounted.current) setBusy(false) }
  }
  return <div className="space-y-4 rounded-lg border p-4">
    <p className="text-sm">يُرسل الرمز إلى جوال العميل {mobileMasked ? <span dir="ltr">{mobileMasked}</span> : ''}. اطلب من العميل تزويدك بالرمز.</p>
    <Button type="button" variant="outline" disabled={busy || cooldown>0} onClick={() => void submit('send')}>{cooldown>0 ? `إعادة الإرسال بعد ${cooldown} ثانية` : sent ? 'إعادة إرسال الرمز' : 'إرسال رمز التحقق'}</Button>
    <div className="space-y-2"><Label htmlFor="agent-customer-otp">رمز العميل</Label>
      <Input id="agent-customer-otp" inputMode="numeric" autoComplete="one-time-code" dir="ltr" value={code} maxLength={6} disabled={busy}
        onChange={event => setCode(event.target.value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g,value => String(value.charCodeAt(0)-(value.charCodeAt(0)>=0x06f0 ? 0x06f0 : 0x0660))).replace(/\D/g,'').slice(0,6))} />
    </div>
    <Button type="button" disabled={busy || code.length!==6} onClick={() => void submit('verify')}>{busy ? 'جاري المعالجة...' : 'تأكيد جوال العميل'}</Button>
    {testOtp && <p className="text-sm" dir="ltr">Test OTP: {testOtp}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
