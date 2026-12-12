"use client"

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiClient, type AgentWalletRegistration } from '@/lib/api'
import { AgentRegistrationOtp, type OtpDelivery } from '@/components/agent-registration-otp'
import { WalletIdentity } from '@/components/wallet-identity'
import type { LinkedIdentity } from '@/components/identity'

const cacheKey = 'agent-wallet-registration-id'
type Stage = 'start' | 'verify_mobile' | 'identity' | 'complete'

function registrationWallet(registration: AgentWalletRegistration) {
  return { id: registration.id, name: registration.personalData?.fullName || registration.name, mobile: registration.mobileMasked,
    active: false, identityLink: {} }
}

function registrationIdentity(registration: AgentWalletRegistration): LinkedIdentity {
  const document = registration.document
  return {
    id: registration.id,
    fullName: registration.personalData?.fullName || registration.name || '',
    address: registration.personalData?.address || '',
    dateOfBirth: registration.personalData?.dateOfBirth || null,
    gender: (registration.personalData?.gender as 'male' | 'female') || null,
    status: 'pending',
    documentRef: document?.id || 'registration',
    linkedDocument: {
      id: document?.id || 'registration',
      holderFullName: document?.holderFullName,
      attachmentType: registration.documentType === 'passport' ? 'passport' : 'national',
      number: registration.documentNumber || '',
      issueDate: document?.issueDate || null,
      expiryDate: document?.expiryDate || null,
      issuePlace: document?.issuePlace || null,
      files: [
        ...(document?.frontSaved ? [{ slot: 'front', status: 'available' }] : []),
        ...(document?.backSaved ? [{ slot: 'back', status: 'available' }] : []),
      ],
      status: document?.status || 'pending',
    },
  }
}

export function WalletCreate() {
  const [registration, setRegistration] = useState<AgentWalletRegistration | null>(null)
  const [stage, setStage] = useState<Stage>('start')
  const [created, setCreated] = useState<AgentWalletRegistration['wallet']>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [resumeId, setResumeId] = useState('')
  const [otpDelivery, setOtpDelivery] = useState<OtpDelivery>()
  const [start, setStart] = useState({ name: '', mobile: '', documentType: 'national' as 'national'|'passport', documentNumber: '', address: '' })
  const requestKey = useRef({ fingerprint: '', key: '' })
  const inFlight = useRef(false)
  const sequence = useRef(0)
  const mounted = useRef(true)

  function apply(value: AgentWalletRegistration) {
    setRegistration(value); setError(''); setResumeId(value.id)
    if (value.nextStep === 'completed' && value.wallet) {
      setCreated(value.wallet); sessionStorage.removeItem(cacheKey); return
    }
    sessionStorage.setItem(cacheKey, value.id)
    const next = value.nextStep === 'personal_data' ? 'identity' : value.nextStep
    setStage(next === 'completed' ? 'complete' : next)
  }

  useEffect(() => {
    mounted.current = true
    let active = true
    const id = sessionStorage.getItem(cacheKey)
    if (id) {
      setResumeId(id); setBusy(true)
      void apiClient.getWalletRegistration(id).then(response => {
        if (!active) return
        if (response.success && response.registration) apply(response.registration)
        else { setError(response.message || 'تعذر استئناف التسجيل'); if (response.httpStatus === 404) sessionStorage.removeItem(cacheKey) }
      }).catch(() => { if (active) setError('تعذر استئناف التسجيل') }).finally(() => { if (active) setBusy(false) })
    }
    return () => { active = false; mounted.current = false }
  }, [])

  async function run(action: () => ReturnType<typeof apiClient.getWalletRegistration>) {
    if (inFlight.current) return
    inFlight.current = true; setBusy(true); setError('')
    const request = ++sequence.current
    try {
      const response = await action()
      if (!mounted.current || request !== sequence.current) return
      if (!response.success) {
        setError(response.message || 'تعذر حفظ التسجيل')
        if (response.code === 'MOBILE_VERIFICATION_REQUIRED') {
          setRegistration(old => old ? { ...old, mobileVerified: false, canComplete: false, nextStep: 'verify_mobile' } : old)
          setStage('verify_mobile')
        }
        return
      }
      if (response.registration) apply(response.registration)
      if (response.wallet) { setCreated(response.wallet); sessionStorage.removeItem(cacheKey) }
    } catch { if (mounted.current) setError('تعذر الاتصال بالخادم. تحقق من الحالة قبل إعادة المحاولة.') }
    finally { inFlight.current = false; if (mounted.current) setBusy(false) }
  }

  function reset() {
    sequence.current++
    sessionStorage.removeItem(cacheKey); setRegistration(null); setCreated(undefined); setStage('start'); setResumeId(''); setError('')
    setStart({ name: '', mobile: '', documentType: 'national', documentNumber: '', address: '' })
    requestKey.current = { fingerprint: '', key: '' }
    setOtpDelivery(undefined)
  }

  const field = (id: string, label: string, value: string, onChange: (value: string) => void, type = 'text', required = true) => <div className="space-y-2" key={id}>
    <Label htmlFor={id}>{label}</Label><Input id={id} type={type} value={value} required={required} disabled={busy} onChange={event => onChange(event.target.value)} />
  </div>
  const selectClass = 'h-10 w-full rounded-md border bg-background px-3 text-sm'

  if (created) return <Card><CardHeader><CardTitle>تم إنشاء المحفظة</CardTitle><CardDescription>{created.active ? 'المحفظة مفعّلة.' : 'الحساب غير مفعّل حتى استكمال قرار التفعيل.'}</CardDescription></CardHeader>
    <CardContent className="space-y-4"><p>{created.name} · <span dir="ltr">{created.mobile}</span></p>
      <Button asChild><Link href={`/dashboard/wallet/${created.id}`}>تفاصيل المحفظة والتفعيل</Link></Button>
      <Button variant="outline" onClick={reset}>تسجيل عميل آخر</Button>
      <p className="text-sm text-muted-foreground">يؤكد العميل بياناته ويعيّن كلمة مروره بنفسه من التطبيق.</p>
    </CardContent></Card>

  return <Card className="mx-auto max-w-3xl"><CardHeader className="space-y-1 p-4"><CardTitle className="text-lg">تسجيل محفظة عميل</CardTitle><CardDescription>بيانات العميل ← تأكيد الجوال ← استكمال التسجيل</CardDescription></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {resumeId && <Button variant="outline" disabled={busy} onClick={() => void run(() => apiClient.getWalletRegistration(resumeId))}>تحديث حالة التسجيل</Button>}
      {registration && <p className="text-sm text-muted-foreground">{registration.name} · <span dir="ltr">{registration.mobileMasked}</span> · {registration.documentType === 'passport' ? 'جواز سفر' : 'هوية وطنية'} <span dir="ltr">{registration.documentNumberMasked}</span></p>}
      {stage === 'start' && <form className="space-y-4" onSubmit={event => {
        event.preventDefault()
        const payload = { ...start, name: start.name.trim(), mobile: start.mobile.trim(), documentNumber: start.documentNumber.trim(), address: start.address.trim() }
        const fingerprint = JSON.stringify(payload)
        if (requestKey.current.fingerprint !== fingerprint) requestKey.current = { fingerprint, key: crypto.randomUUID() }
        void run(async () => {
          const started = await apiClient.createWallet(payload, requestKey.current.key)
          const registration = started.registration as AgentWalletRegistration | undefined
          if (!started.success || !registration || registration.mobileVerified || registration.resendAfter > 0) return started
          const delivery = await apiClient.walletRegistrationOtp(registration.id, 'send')
          if (mounted.current) setOtpDelivery(delivery)
          // Keep the draft visible if delivery fails, with a clear retry action.
          return { ...started, registration: delivery.registration || registration }
        })
      }}>
        <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
          {field('create-name', 'اسم العميل الكامل', start.name, value => setStart(old => ({ ...old, name: value })))}
          {field('create-mobile', 'جوال العميل', start.mobile, value => setStart(old => ({ ...old, mobile: value })), 'tel')}
          <div className="space-y-2"><Label htmlFor="create-type">نوع الوثيقة</Label><select id="create-type" className={selectClass} value={start.documentType} onChange={event => setStart(old => ({ ...old, documentType: event.target.value as 'national' | 'passport' }))}><option value="national">هوية وطنية</option><option value="passport">جواز سفر</option></select></div>
          {field('create-number', 'رقم الوثيقة', start.documentNumber, value => setStart(old => ({ ...old, documentNumber: value })))}
          {field('create-address', 'العنوان — اختياري', start.address, value => setStart(old => ({ ...old, address: value })), 'text', false)}
        </fieldset><Button disabled={busy} type="submit">{busy ? 'جاري الحفظ وإرسال الرمز...' : 'حفظ وإرسال رمز التحقق'}</Button>
      </form>}
      {registration && stage === 'verify_mobile' && <AgentRegistrationOtp key={registration.id} registrationId={registration.id} mobileMasked={registration.mobileMasked} resendAfter={registration.resendAfter} initialDelivery={otpDelivery} onVerified={value => { sequence.current++; apply(value) }} />}
      {registration?.documentMatch && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">تعذر اختيار الوثيقة تلقائياً لوجود تعارض أو أكثر من سجل. يلزم مراجعة الوثيقة المحفوظة؛ لا ترفع نسخة جديدة.</p>}
      {registration && !registration.documentMatch && stage === 'identity' && <WalletIdentity
        key={registration.id}
        wallet={registrationWallet(registration)}
        identity={registrationIdentity(registration)}
        registration={registration}
        loading={busy}
        compact
        onSaved={() => {}}
        onRegistered={value => apply(value)}
      />}
      {registration && stage === 'complete' && <div className="space-y-3">
        <p>اكتمل التحقق من الجوال والبيانات المطلوبة. ستُنشأ المحفظة وحساباتها الآن بحالة غير مفعّلة.</p>
        {registration.nameMismatch && <p className="text-sm text-amber-700">اختلاف الاسم يتطلب مراجعة المسؤول قبل التفعيل.</p>}
        {registration.documentExpired && <p className="text-sm text-amber-700">الوثيقة منتهية الصلاحية وتتطلب قرار المسؤول قبل التفعيل.</p>}
        <Button disabled={busy || !registration.canComplete} onClick={() => void run(() => apiClient.completeWalletRegistration(registration.id))}>{busy ? 'جاري الإنشاء...' : 'إنشاء المحفظة'}</Button>
      </div>}
      {registration?.mobileVerified && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => setStage('identity')}>البيانات والهوية</Button>{registration.canComplete && <Button variant="outline" disabled={busy} onClick={() => setStage('complete')}>مراجعة وإنشاء</Button>}</div>}
      {registration && <Button variant="ghost" disabled={busy} onClick={reset}>بدء تسجيل آخر</Button>}
    </CardContent>
  </Card>
}
