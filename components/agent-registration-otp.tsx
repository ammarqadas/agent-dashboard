"use client"

import { useEffect, useRef, useState } from 'react'
import { apiClient, type AgentWalletRegistration } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Loader2 } from 'lucide-react'

export type OtpDelivery = { success: boolean; message?: string; resendAfter?: number; deliveryFailed?: boolean; testOtp?: string }

export function AgentRegistrationOtp({ registrationId,walletId,mobileMasked,resendAfter = 0,onVerified,initialDelivery }: {
  registrationId?: string; walletId?: string; mobileMasked?: string; resendAfter?: number
  initialDelivery?: OtpDelivery
  onVerified: (registration: AgentWalletRegistration) => void
}) {
  const [code,setCode] = useState('')
  const [cooldown,setCooldown] = useState(initialDelivery?.resendAfter ?? resendAfter)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(initialDelivery && !initialDelivery.success ? initialDelivery.message || 'تعذر إرسال الرمز. أعد المحاولة.'
    : initialDelivery?.deliveryFailed ? 'تعذر تأكيد وصول الرسالة. انتظر رمز العميل أو أعد الإرسال بعد انتهاء المهلة.' : '')
  const [sent,setSent] = useState(Boolean(initialDelivery?.success || resendAfter > 0))
  const [testOtp,setTestOtp] = useState(initialDelivery?.testOtp || '')
  const [action,setAction] = useState<'send' | 'verify' | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } },[])
  useEffect(() => { if (initialDelivery?.success) inputRef.current?.focus() },[])
  useEffect(() => {
    if (!cooldown) return
    const timer = setInterval(() => setCooldown(value => Math.max(0,value-1)),1000)
    return () => clearInterval(timer)
  },[cooldown])
  async function submit(action: 'send' | 'verify') {
    if (inFlight.current || action === 'send' && cooldown>0) return
    inFlight.current = true; setBusy(true); setAction(action); setError('')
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
        window.setTimeout(() => inputRef.current?.focus(),0)
      }
    } catch { if (mounted.current) setError('تعذر الاتصال بالخادم. أعد المحاولة.') }
    finally { inFlight.current = false; if (mounted.current) { setBusy(false); setAction(null) } }
  }
  return <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
    <p className="text-sm" role="status">{action === 'send' ? 'جارٍ إرسال رمز التحقق إلى' : sent ? 'تم طلب إرسال الرمز إلى' : 'التحقق من جوال العميل'} {mobileMasked ? <span dir="ltr" className="font-semibold">{mobileMasked}</span> : ''}</p>
    {sent && <p className="text-xs text-muted-foreground">اطلب من العميل الرمز المكوّن من 6 أرقام.</p>}
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end"><div className="min-w-0 flex-1 space-y-1"><Label htmlFor="agent-customer-otp">رمز التحقق</Label>
      <Input ref={inputRef} id="agent-customer-otp" className="text-center font-mono text-lg tracking-[0.35em]" inputMode="numeric" autoComplete="one-time-code" dir="ltr" value={code} maxLength={6} disabled={busy}
        onChange={event => setCode(event.target.value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g,value => String(value.charCodeAt(0)-(value.charCodeAt(0)>=0x06f0 ? 0x06f0 : 0x0660))).replace(/\D/g,'').slice(0,6))} />
    </div>
    <Button type="button" disabled={busy || code.length!==6} onClick={() => void submit('verify')}>{busy && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}{action === 'verify' ? 'جاري التأكيد...' : 'تأكيد ومتابعة'}</Button></div>
    <Button type="button" size="sm" variant="ghost" disabled={busy || cooldown>0} onClick={() => void submit('send')}>{cooldown>0 ? `إعادة الإرسال بعد ${cooldown} ثانية` : sent ? 'إعادة إرسال الرمز' : 'إرسال رمز التحقق'}</Button>
    {testOtp && <p className="text-sm" dir="ltr">Test OTP: {testOtp}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
