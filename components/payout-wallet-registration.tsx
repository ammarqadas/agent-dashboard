"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AgentRegistrationOtp } from "@/components/agent-registration-otp"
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
  const inFlight = useRef(false)

  const apply = (value: AgentWalletRegistration) => {
    setRegistration(value)
    setWallet(value.wallet)
    setAddress(value.personalData?.address || "")
    setDateOfBirth(value.personalData?.dateOfBirth?.slice(0, 10) || "")
    setGender(value.personalData?.gender || "")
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
        if (!saved.registration?.canComplete) {
          throw new Error("بيانات الهوية المحفوظة تحتاج مراجعة قبل إنشاء المحفظة")
        }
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

  return <Card><CardHeader><CardTitle>محفظة مستلم الحوالة</CardTitle>
    <CardDescription>التحقق من الجوال ← استكمال البيانات ← إنشاء المحفظة</CardDescription></CardHeader>
    <CardContent className="space-y-5">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {error && !registration && <Button variant="outline" type="button" onClick={() => window.location.reload()}>إعادة المحاولة</Button>}
      {busy && !registration && <p className="text-sm text-muted-foreground">جاري تحميل بيانات المستلم...</p>}
      {registration && <p className="text-sm">{registration.name} · <span dir="ltr">{registration.mobileMasked}</span></p>}
      {registration && !registration.mobileVerified && <AgentRegistrationOtp registrationId={registration.id}
        mobileMasked={registration.mobileMasked} resendAfter={registration.resendAfter} onVerified={apply} />}
      {registration?.mobileVerified && <form onSubmit={complete} className="space-y-4">
        <p className="text-sm text-muted-foreground">تم تأكيد جوال المستلم. أكمل البيانات الثلاثة لإنشاء المحفظة.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="payout-wallet-address">العنوان</Label>
            <Input id="payout-wallet-address" value={address} maxLength={500} required disabled={busy} onChange={event => setAddress(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="payout-wallet-birth">تاريخ الميلاد</Label>
            <Input id="payout-wallet-birth" type="date" value={dateOfBirth} max={new Date().toISOString().slice(0, 10)} required disabled={busy} onChange={event => setDateOfBirth(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="payout-wallet-gender">الجنس</Label>
            <select id="payout-wallet-gender" className="h-10 w-full rounded-md border bg-background px-3" value={gender} required disabled={busy} onChange={event => setGender(event.target.value)}>
              <option value="">اختر الجنس</option><option value="male">ذكر</option><option value="female">أنثى</option>
            </select></div>
        </div>
        <Button type="submit" disabled={busy}>{busy ? "جاري إنشاء المحفظة..." : "إنشاء المحفظة"}</Button>
      </form>}
    </CardContent></Card>
}
