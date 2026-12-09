"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AgentRegistrationOtp, type OtpDelivery } from "@/components/agent-registration-otp"
import { Loader2, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { apiClient, type AgentWalletRegistration } from "@/lib/api"

export function PayoutWalletRegistration({ transactionId }: { transactionId: string }) {
  const [registration, setRegistration] = useState<AgentWalletRegistration | null>(null)
  const [wallet, setWallet] = useState<AgentWalletRegistration["wallet"]>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState("")
  const [address, setAddress] = useState("")
  const [dateOfBirth, setDateOfBirth] = useState("")
  const [gender, setGender] = useState("")
  const [issueDate, setIssueDate] = useState("")
  const [issuePlace, setIssuePlace] = useState("")
  const [otpDelivery, setOtpDelivery] = useState<OtpDelivery>()
  const inFlight = useRef(false)
  const needsAddress = !registration?.personalData?.address?.trim()
  const savedBirth = registration?.personalData?.dateOfBirth?.slice(0,10)
  const needsBirth = !savedBirth || !/^\d{4}-\d{2}-\d{2}$/.test(savedBirth) || savedBirth > new Date().toISOString().slice(0,10)
  const needsGender = !['male','female'].includes(registration?.personalData?.gender || '')

  const apply = (value: AgentWalletRegistration) => {
    setRegistration(value)
    setWallet(value.wallet)
    setAddress(value.personalData?.address || "")
    setDateOfBirth(value.personalData?.dateOfBirth?.slice(0, 10) || "")
    setGender(value.personalData?.gender || "")
    setIssueDate(value.document?.issueDate?.slice(0,10) || "")
    setIssuePlace(value.document?.issuePlace || "")
    setError("")
  }

  useEffect(() => {
    if (!/^[1-9]\d*$/.test(transactionId)) {
      setError("رقم عملية الدفع غير صالح")
      setBusy(false)
      return
    }
    let active = true
    void apiClient.startPayoutWalletRegistration(Number(transactionId)).then(response => {
      if (!active) return
      if (response.success && response.registration) apply(response.registration)
      else setError(response.code === "WALLET_EXISTS" ? "لدى المستلم محفظة بالفعل؛ لا يمكن إنشاء محفظة ثانية لنفس الجوال."
        : response.code === "PAYOUT_MOBILE_MISMATCH" ? "جوال هوية المستلم لا يطابق جوال الحوالة؛ يلزم مراجعة البيانات."
        : response.message || "تعذر بدء تسجيل المحفظة من عملية الدفع")
    }).catch(() => { if (active) setError("تعذر تحميل بيانات التسجيل. حاول مجدداً.") })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [transactionId])

  const sendOtp = async () => {
    if (!registration || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError("")
    try {
      const delivery = await apiClient.walletRegistrationOtp(registration.id,'send')
      if (delivery.registration) apply(delivery.registration)
      setOtpDelivery(delivery)
    } catch {
      setOtpDelivery({ success: false,message: 'تعذر إرسال الرمز. حاول مجدداً.' })
    } finally { inFlight.current = false; setBusy(false) }
  }

  const complete = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!registration?.mobileVerified || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError("")
    try {
      const unchanged = registration.canComplete && address.trim() === registration.personalData?.address
        && dateOfBirth === registration.personalData?.dateOfBirth?.slice(0, 10)
        && gender === registration.personalData?.gender
      if (!unchanged) {
        const saved = await apiClient.saveRegistrationPersonal(registration.id, {
          fullName: registration.personalData?.fullName || registration.name || "",
          address: address.trim(), dateOfBirth, gender,
        })
        if (!saved.success) throw new Error(saved.message || "تعذر حفظ البيانات")
        if (!saved.registration?.canComplete && !registration.documentIssues?.some(issue => issue === 'issueDate' || issue === 'issuePlace')) {
          throw new Error("بيانات الهوية المحفوظة تحتاج مراجعة قبل إنشاء المحفظة")
        }
      }
      if (registration.documentIssues?.some(issue => issue === 'issueDate' || issue === 'issuePlace')) {
        const metadata = await apiClient.saveRegistrationIdentity(registration.id, {
          ...(registration.documentIssues.includes('issueDate') ? { idIssueDate: issueDate } : {}),
          ...(registration.documentIssues.includes('issuePlace') ? { idIssuePlace: issuePlace.trim() } : {}),
        }, {})
        if (!metadata.success) throw new Error(metadata.message || 'تعذر استكمال بيانات الوثيقة')
        if (!metadata.registration?.canComplete) throw new Error('بيانات الهوية تحتاج مراجعة قبل إنشاء المحفظة')
      }
      const result = await apiClient.completeWalletRegistration(registration.id)
      if (!result.success || !result.wallet) throw new Error(result.message || "تعذر إنشاء المحفظة")
      setWallet(result.wallet)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إنشاء المحفظة")
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  if (wallet) return <Card><CardHeader><CardTitle>تم إنشاء المحفظة</CardTitle>
    <CardDescription>{wallet.active ? "المحفظة مفعّلة" : "المحفظة غير مفعّلة حتى استكمال قرار التفعيل"}</CardDescription></CardHeader>
    <CardContent><Button asChild><Link href={`/dashboard/wallet/${wallet.id}`}>فتح تفاصيل المحفظة</Link></Button></CardContent></Card>

  return <Card className="mx-auto max-w-2xl"><CardHeader className="space-y-1 p-4"><CardTitle className="text-lg">محفظة مستلم الحوالة</CardTitle>
    <CardDescription>{registration?.mobileVerified ? '٢ · أكمل البيانات الناقصة وأنشئ المحفظة' : '١ · تأكيد جوال العميل برمز التحقق'}</CardDescription></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {error && !registration && <Button variant="outline" type="button" onClick={() => window.location.reload()}>إعادة المحاولة</Button>}
      {busy && !registration && <p className="text-sm text-muted-foreground">جاري تحميل بيانات المستلم...</p>}
      {registration && <p className="text-sm">{registration.name} · <span dir="ltr">{registration.mobileMasked}</span></p>}
      {registration && !registration.mobileVerified && (otpDelivery || registration.resendAfter > 0
        ? <AgentRegistrationOtp key={registration.id} registrationId={registration.id} initialDelivery={otpDelivery}
          mobileMasked={registration.mobileMasked} resendAfter={registration.resendAfter} onVerified={apply} />
        : <div className="space-y-2 rounded-lg border bg-muted/30 p-3"><p className="text-sm">سيُرسل رمز تحقق إلى جوال العميل. أدخله هنا للمتابعة.</p>
          <Button type="button" onClick={() => void sendOtp()} disabled={busy}>{busy ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="ml-2 h-4 w-4" />}{busy ? 'جارٍ إرسال الرمز...' : 'التحقق من الجوال وإرسال الرمز'}</Button></div>)}
      {registration?.mobileVerified && <form onSubmit={complete} className="space-y-3">
        <p className="text-sm text-muted-foreground">{registration.canComplete ? 'البيانات مكتملة والجوال مؤكد. يمكنك إنشاء المحفظة الآن.' : 'تم تأكيد الجوال. أكمل الحقول الناقصة فقط؛ الهوية والصور محفوظة.'}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {needsAddress && <div className="space-y-1 sm:col-span-2"><Label htmlFor="payout-wallet-address">العنوان</Label>
            <Input id="payout-wallet-address" value={address} maxLength={500} required disabled={busy} onChange={event => setAddress(event.target.value)} /></div>}
          {needsBirth && <div className="space-y-1"><Label htmlFor="payout-wallet-birth">تاريخ الميلاد</Label>
            <Input id="payout-wallet-birth" type="date" value={dateOfBirth} max={new Date().toISOString().slice(0, 10)} required disabled={busy} onChange={event => setDateOfBirth(event.target.value)} /></div>}
          {needsGender && <div className="space-y-1"><Label htmlFor="payout-wallet-gender">الجنس</Label>
            <select id="payout-wallet-gender" className="h-10 w-full rounded-md border bg-background px-3" value={gender} required disabled={busy} onChange={event => setGender(event.target.value)}>
              <option value="">اختر الجنس</option><option value="male">ذكر</option><option value="female">أنثى</option>
            </select></div>}
        </div>
        {registration.documentIssues?.some(issue => issue === 'issueDate' || issue === 'issuePlace') && (
          <fieldset className="space-y-3 rounded-lg border p-4">
            <legend className="px-1 text-sm font-semibold">استكمال بيانات الوثيقة المحفوظة</legend>
            <p className="text-xs text-muted-foreground">صور الهوية محفوظة؛ لا حاجة لإعادة رفعها.</p>
            {registration.documentIssues.includes('issueDate') && <div className="space-y-2"><Label htmlFor="payout-document-issue">تاريخ إصدار الهوية</Label>
              <Input id="payout-document-issue" type="date" value={issueDate} required disabled={busy}
                max={new Date().toISOString().slice(0,10)} onChange={event => setIssueDate(event.target.value)} /></div>}
            {registration.documentIssues.includes('issuePlace') && <div className="space-y-2"><Label htmlFor="payout-document-place">جهة إصدار الهوية</Label>
              <Input id="payout-document-place" value={issuePlace} minLength={2} maxLength={200} required disabled={busy}
                onChange={event => setIssuePlace(event.target.value)} /></div>}
          </fieldset>
        )}
        <Button type="submit" disabled={busy}>{busy ? "جاري إنشاء المحفظة..." : "إنشاء المحفظة"}</Button>
      </form>}
    </CardContent></Card>
}
