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
import { ArrowLeft, CheckCircle2, Loader2, Phone, RefreshCw, ShieldCheck, User, Wallet } from 'lucide-react'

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

  if (created) return <Card className="mx-auto max-w-3xl overflow-hidden border-emerald-500/30">
    <CardHeader className="border-b border-emerald-500/15 bg-emerald-500/5 p-5 sm:p-6">
      <div className="flex items-center gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white"><CheckCircle2 className="h-6 w-6" /></div>
        <div><CardTitle className="text-xl">تم إنشاء المحفظة بنجاح</CardTitle><CardDescription className="mt-1">{created.active ? 'المحفظة مفعّلة.' : 'تم إنشاء الحساب. التفعيل هو الخطوة التالية.'}</CardDescription></div></div>
    </CardHeader>
    <CardContent className="space-y-4 p-5 sm:p-6"><p className="font-semibold">{created.name} · <span dir="ltr">{created.mobile}</span></p>
      <div className="flex flex-col gap-2 sm:flex-row"><Button asChild className="h-11"><Link href={`/dashboard/wallet/${created.id}`}>تفاصيل المحفظة والتفعيل<ArrowLeft className="mr-2 h-4 w-4" /></Link></Button>
      <Button variant="outline" className="h-11" onClick={reset}>تسجيل عميل آخر</Button></div>
      <p className="text-sm text-muted-foreground">يؤكد العميل بياناته ويعيّن كلمة مروره بنفسه من التطبيق.</p>
    </CardContent></Card>

  if (registration && stage === 'complete') {
    const ready = registration.canComplete && registration.mobileVerified
    return <Card className="mx-auto max-w-3xl overflow-hidden border-primary/25 shadow-sm">
      <CardHeader className="space-y-4 border-b bg-primary/5 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-bold text-primary">الخطوة الأخيرة · إنشاء المحفظة</p>
          <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => void run(() => apiClient.getWalletRegistration(registration.id))}>
            <RefreshCw className={`ml-1.5 h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />تحديث الحالة
          </Button>
        </div>
        <div className="flex items-start gap-3">
          <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${ready ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground'}`}>
            {ready ? <CheckCircle2 className="h-6 w-6" /> : <Wallet className="h-6 w-6" />}
          </div>
          <div><CardTitle className="text-xl sm:text-2xl">{ready ? 'جاهزة لإنشاء المحفظة' : 'راجع بيانات التسجيل'}</CardTitle>
            <CardDescription className="mt-1.5 leading-relaxed">{ready ? 'اكتمل التحقق والبيانات المطلوبة. راجع ملخص العميل ثم أنشئ المحفظة.' : 'استكمل المتطلبات قبل إنشاء المحفظة.'}</CardDescription></div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 p-5 sm:p-6">
        {error && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        {ready && <div className="grid grid-cols-3 gap-2" aria-label="متطلبات التسجيل مكتملة">
          {[{ label: 'بيانات العميل',icon: User },{ label: 'الجوال مؤكد',icon: Phone },{ label: 'بيانات الهوية',icon: ShieldCheck }].map(({ label,icon: Icon }) => {
            return <div key={label} className="flex flex-col items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2 py-3 text-center text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Icon className="h-4 w-4" /><span>{label}</span><CheckCircle2 className="h-3.5 w-3.5" />
            </div>
          })}
        </div>}
        <section className="overflow-hidden rounded-xl border" aria-label="ملخص العميل">
          <div className="border-b bg-muted/30 px-4 py-3"><h3 className="text-sm font-semibold">ملخص العميل</h3></div>
          <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">الاسم الكامل</dt><dd className="mt-1 break-words font-semibold">{registration.personalData?.fullName || registration.name || '—'}</dd></div>
            <div><dt className="text-xs text-muted-foreground">جوال العميل</dt><dd className="mt-1 font-mono"><bdi dir="ltr">{registration.mobileMasked}</bdi></dd></div>
            <div><dt className="text-xs text-muted-foreground">وثيقة الهوية</dt><dd className="mt-1 text-sm">{registration.documentType === 'passport' ? 'جواز سفر' : 'هوية وطنية'} · <bdi dir="ltr" className="font-mono">{registration.documentNumberMasked}</bdi></dd></div>
            {registration.personalData?.address && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">العنوان</dt><dd className="mt-1 break-words text-sm">{registration.personalData.address}</dd></div>}
          </dl>
        </section>
        {(registration.nameMismatch || registration.documentExpired) && <div className="space-y-1 rounded-lg border border-amber-400/40 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-300">
          {registration.nameMismatch && <p>اختلاف الاسم يتطلب مراجعة المسؤول قبل التفعيل.</p>}
          {registration.documentExpired && <p>الوثيقة منتهية الصلاحية وتتطلب قرار المسؤول قبل التفعيل.</p>}
        </div>}
        <div className="space-y-3 border-t pt-4">
          <p className="text-sm text-muted-foreground">عند التأكيد، ستُنشأ المحفظة وحساباتها بحالة غير مفعّلة. يمكنك متابعة التفعيل من تفاصيل المحفظة.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="h-12 flex-1 text-base font-bold shadow-sm" disabled={busy || !ready} onClick={() => void run(() => apiClient.completeWalletRegistration(registration.id))}>
              {busy ? <Loader2 className="ml-2 h-5 w-5 animate-spin" /> : <Wallet className="ml-2 h-5 w-5" />}{busy ? 'جارٍ إنشاء المحفظة...' : 'تأكيد وإنشاء المحفظة'}
            </Button>
            <Button variant="outline" className="h-12" disabled={busy} onClick={() => setStage('identity')}>مراجعة بيانات العميل</Button>
          </div>
        </div>
        <div className="text-center"><Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={reset}>بدء تسجيل عميل آخر</Button></div>
      </CardContent>
    </Card>
  }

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
      {registration?.mobileVerified && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => setStage('identity')}>البيانات والهوية</Button>{registration.canComplete && <Button variant="outline" disabled={busy} onClick={() => setStage('complete')}>مراجعة وإنشاء</Button>}</div>}
      {registration && <Button variant="ghost" disabled={busy} onClick={reset}>بدء تسجيل آخر</Button>}
    </CardContent>
  </Card>
}
