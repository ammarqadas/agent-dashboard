"use client"

import { useEffect, useState } from "react"
import { CreditCard, FileText, Image as ImageIcon, Info, Loader2, User } from "lucide-react"
import { toast } from "sonner"
import { apiClient } from "@/lib/api"
import type { AgentWalletRegistration, WalletIdentitySaveResult } from "@/lib/api"
import { documentMetadataPatch, personalDataPatch, walletIdentitySaveFields } from "@/lib/wallet-data"
import type { WalletIdentityForm } from "@/lib/wallet-data"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DateInput, isoToDateInput } from "@/components/ui/date-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { IdentityImagesSection, linkedIdentityDocument, linkedIdentityImages, storedIdentityPreviewMap, useIdentityImages } from "@/components/identity"
import type { LinkedIdentity } from "@/components/identity"
import { walletIdentityImageBase } from "@/lib/identity"

/** Registration mode sends only changed fields and the masked document key is server-owned. */
function registrationFields(before: WalletIdentityForm, after: WalletIdentityForm): Record<string, string> {
  const fields: Record<string, string> = {}
  const personal = personalDataPatch({ ...before, attributes: {} }, { ...after, attributes: {} })
  for (const [key, value] of Object.entries(personal)) if (typeof value === 'string') fields[key] = value
  const document = documentMetadataPatch(before, after)
  delete document.idNumber
  for (const [key, value] of Object.entries(document)) if (typeof value === 'string') fields[key] = value
  return fields
}

export function WalletIdentity({ wallet, identity, loading = false, onSaved, onBusyChange, onDirtyChange, registration = null, onRegistered, compact = false }: {
  wallet: any
  identity?: LinkedIdentity | null
  loading?: boolean
  onSaved: (result: WalletIdentitySaveResult) => void
  onBusyChange?: (busy: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
  registration?: AgentWalletRegistration | null
  onRegistered?: (registration: AgentWalletRegistration) => void
  compact?: boolean
}) {
  const walletId = wallet.id || wallet._id
  const document = linkedIdentityDocument(identity)
  const linked = Boolean(wallet.identityLink?.identityRef)
  const active = wallet.active !== false
  const rejected = identity?.status === "rejected"
  const verified = identity?.status === "verified"
  const verifiedDocument = document?.status === "verified"
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [imageVersion, setImageVersion] = useState(0)
  const snapshot = JSON.stringify({
    fullName: identity?.fullName || wallet.name || "",
    address: identity?.address || "",
    gender: identity?.gender || "",
    dateOfBirth: isoToDateInput(identity?.dateOfBirth),
    type: document?.attachmentType === "passport" ? "passport" : "national",
    idNumber: document?.number || "",
    idIssueDate: isoToDateInput(document?.issueDate),
    expdate: isoToDateInput(document?.expiryDate),
    idIssuePlace: document?.issuePlace || "",
  } satisfies WalletIdentityForm)
  const [baseline, setBaseline] = useState<WalletIdentityForm>(() => JSON.parse(snapshot))
  const [draft, setDraft] = useState<WalletIdentityForm>(baseline)
  useEffect(() => {
    const values = JSON.parse(snapshot) as WalletIdentityForm
    setBaseline(values)
    setDraft(values)
  }, [snapshot])

  const imageBase = registration?.document?.id
    ? `/api/proxy/agent/wallet-registrations/${encodeURIComponent(registration.id)}/document-image?version=${imageVersion}`
    : walletIdentityImageBase(wallet.identityLink?.identityRef, imageVersion)
  const images = useIdentityImages(["front", "back"], storedIdentityPreviewMap(linkedIdentityImages(identity, imageBase)))
  const hasImages = Object.values(images.files).some(Boolean)
  const savedSlots = {
    front: Boolean(document?.files.some(file => file.slot === 'front' && file.status === 'available')),
    back: Boolean(document?.files.some(file => file.slot === 'back' && file.status === 'available')),
  }
  const dirty = JSON.stringify(baseline) !== JSON.stringify(draft) || hasImages
  const locked = active || rejected || verified || loading
  const disabled = locked || saving
  useEffect(() => { onBusyChange?.(saving) }, [saving, onBusyChange])
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  const formGap = compact ? "space-y-3" : "space-y-5"
  const gridGap = compact ? "gap-3" : "gap-4"
  const fieldGap = compact ? "space-y-1" : "space-y-2"
  const sectionPad = compact ? "border-t pt-3" : "border-t pt-4"
  const headingClass = compact ? "mb-2 text-xs font-semibold" : "mb-4 text-sm font-semibold"

  const reset = () => { setDraft({ ...baseline }); images.reset(); setError("") }
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (disabled) return
    setError("")
    try {
      if (hasImages && !savedSlots.front && !images.files.front) throw new Error("أرفق صورة الوجه الأمامي للوثيقة")
      const fields = registration ? registrationFields(baseline, draft) : walletIdentitySaveFields(baseline, draft, { hasIdentity: linked, hasDocument: Boolean(document), hasImages })
      if (!Object.keys(fields).length && !hasImages) return
      setSaving(true)
      if (registration) {
        const response = await apiClient.saveRegistrationIdentity(registration.id, fields, images.files)
        if (!response.success) { setError(response.message || "تعذر حفظ البيانات والهوية"); return }
        images.reset()
        setImageVersion(value => value + 1)
        setBaseline({ ...draft })
        onRegistered?.(response.registration || registration)
        toast.success("تم حفظ البيانات والهوية")
        return
      }
      const response = await apiClient.saveWalletIdentity(walletId, fields, images.files)
      if (!response.success || !response.data) { setError(response.message || "تعذر حفظ البيانات والهوية"); return }
      images.reset()
      setImageVersion(value => value + 1)
      setBaseline({ ...draft })
      onSaved(response.data)
      toast.success("تم حفظ البيانات والهوية")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ البيانات والهوية")
    } finally { setSaving(false) }
  }

  const personalFields = (
    <fieldset disabled={disabled} className={`grid ${gridGap} ${compact ? "grid-cols-1" : "md:grid-cols-2"}`}>
      {!registration && <div className={fieldGap}><Label htmlFor="wallet-fullName">الاسم الكامل</Label><Input id="wallet-fullName" value={draft.fullName} onChange={event => setDraft({ ...draft, fullName: event.target.value })} /></div>}
      <div className={fieldGap}><Label htmlFor="wallet-address">العنوان</Label><Input id="wallet-address" value={draft.address} onChange={event => setDraft({ ...draft, address: event.target.value })} /></div>
      <div className={fieldGap}><Label htmlFor="wallet-birthdate">تاريخ الميلاد</Label><DateInput id="wallet-birthdate" value={draft.dateOfBirth} onChange={event => setDraft({ ...draft, dateOfBirth: event.target.value })} /></div>
      <div className={fieldGap}><Label htmlFor="wallet-gender">الجنس</Label><Select value={draft.gender} disabled={disabled} onValueChange={gender => setDraft({ ...draft, gender })}><SelectTrigger id="wallet-gender"><SelectValue placeholder="اختر الجنس" /></SelectTrigger><SelectContent><SelectItem value="male">ذكر</SelectItem><SelectItem value="female">أنثى</SelectItem></SelectContent></Select></div>
    </fieldset>
  )
  const documentMetaFields = (
    <div className={`grid ${gridGap} ${compact ? "grid-cols-1" : "md:grid-cols-2"}`}>
      {!registration && <div className={fieldGap}><Label htmlFor="wallet-idNumber">رقم الوثيقة</Label><Input id="wallet-idNumber" dir="ltr" value={draft.idNumber} readOnly={Boolean(document)} disabled={disabled} onChange={event => setDraft({ ...draft, idNumber: event.target.value })} /></div>}
      {!registration && <div className={fieldGap}><Label htmlFor="wallet-idType">نوع الوثيقة</Label><Select value={draft.type} disabled={disabled || Boolean(document)} onValueChange={type => setDraft({ ...draft, type: type as "national" | "passport" })}><SelectTrigger id="wallet-idType"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="national">بطاقة شخصية</SelectItem><SelectItem value="passport">جواز سفر</SelectItem></SelectContent></Select></div>}
      <div className={fieldGap}><Label htmlFor="wallet-issueDate">تاريخ الإصدار</Label><DateInput id="wallet-issueDate" value={draft.idIssueDate} disabled={disabled || (verifiedDocument && Boolean(baseline.idIssueDate))} onChange={event => setDraft({ ...draft, idIssueDate: event.target.value })} /></div>
      <div className={fieldGap}><Label htmlFor="wallet-expdate">تاريخ الانتهاء</Label><DateInput id="wallet-expdate" value={draft.expdate} disabled={disabled || (verifiedDocument && Boolean(baseline.expdate))} onChange={event => setDraft({ ...draft, expdate: event.target.value })} /></div>
      <div className={`${fieldGap} ${compact ? "" : "md:col-span-2"}`}><Label htmlFor="wallet-issuePlace">مكان الإصدار</Label><Input id="wallet-issuePlace" value={draft.idIssuePlace} disabled={disabled || verifiedDocument} onChange={event => setDraft({ ...draft, idIssuePlace: event.target.value })} /></div>
    </div>
  )
  const verifiedDocumentView = registration && verifiedDocument ? (
    <div className="space-y-3">
      <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">الهوية موثّقة · للعرض فقط</p>
      <dl className="grid gap-2 text-sm">
        {([
          ['صاحب الوثيقة',document?.holderFullName || draft.fullName],
          ['تاريخ الإصدار',draft.idIssueDate],['تاريخ الانتهاء',draft.expdate],['مكان الإصدار',draft.idIssuePlace],
        ] as const).map(([label,value]) => <div key={label} className="flex flex-wrap justify-between gap-2"><dt className="text-muted-foreground">{label}</dt><dd>{value || '—'}</dd></div>)}
      </dl>
    </div>
  ) : null
  const keyInfo = !registration ? null : (
    <div className="mb-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-primary"><Info className="h-3.5 w-3.5" />من خطوة إنشاء المحفظة — لا يمكن تغييرها هنا</div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border bg-background px-3 py-2">
          <div className="text-[10px] text-muted-foreground">اسم العميل</div>
          <bdi className="text-sm font-medium">{draft.fullName || wallet?.name || "—"}</bdi>
        </div>
        <div className="rounded-lg border bg-background px-3 py-2">
          <div className="text-[10px] text-muted-foreground">نوع الوثيقة</div>
          <bdi className="text-sm font-medium">{draft.type === "passport" ? "جواز سفر" : "بطاقة شخصية"}</bdi>
        </div>
        <div className="rounded-lg border bg-background px-3 py-2">
          <div className="text-[10px] text-muted-foreground">رقم الوثيقة</div>
          <bdi dir="ltr" className="block text-sm font-medium tracking-wide">{draft.idNumber || "—"}</bdi>
        </div>
        {wallet?.mobile && <div className="rounded-lg border bg-background px-3 py-2">
          <div className="text-[10px] text-muted-foreground">الجوال</div>
          <bdi dir="ltr" className="block text-sm font-medium">{wallet.mobile}</bdi>
        </div>}
      </div>
    </div>
  )
  const documentNotes = (
    <>
      {document?.holderFullName && <p className="text-sm text-muted-foreground">اسم صاحب الوثيقة: <bdi>{document.holderFullName}</bdi></p>}
      {verifiedDocument && !locked && <p className="text-xs text-muted-foreground">الوثيقة موثقة؛ يسمح فقط بإكمال التواريخ الناقصة.</p>}
    </>
  )
  const imagesBlock = (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      <h3 className={compact ? "text-xs font-semibold" : "text-sm font-semibold"}>صور الوثيقة</h3>
      {!locked && !verifiedDocument && <p className="text-xs text-muted-foreground">صورة الوجه الأمامي مطلوبة. صورة الوجه الخلفي اختيارية.</p>}
      <IdentityImagesSection slots={["front", "back"]} files={images.files} previews={images.previews} onImageChange={images.set} locked={disabled || Boolean(document && document.status !== 'pending')} lockedSlots={savedSlots} columns={compact ? 1 : 2} compact={compact} />
    </div>
  )

  const body = <>
      {loading && <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />جاري تحميل البيانات...</p>}
      <form onSubmit={save} className={formGap}>
        {compact ? (
          <>
            {keyInfo}
            {!verifiedDocumentView && (Boolean(document?.holderFullName) || (verifiedDocument && !locked)) && <div className="mb-3 space-y-1">{documentNotes}</div>}
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Card className="overflow-hidden">
                <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5 text-sm font-semibold">
                  <CreditCard className="h-4 w-4 text-primary" />
                  بيانات الوثيقة والصور
                </div>
                <div className="p-4">
                  {verifiedDocumentView || documentMetaFields}
                  <div className="mt-4 border-t pt-3">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><ImageIcon className="h-3.5 w-3.5 text-primary" />صور الوثيقة</div>
                    {!locked && !verifiedDocument && <p className="mb-2 text-xs text-muted-foreground">صورة الوجه الأمامي مطلوبة. صورة الوجه الخلفي اختيارية.</p>}
                    <IdentityImagesSection slots={["front", "back"]} files={images.files} previews={images.previews} onImageChange={images.set} locked={disabled || Boolean(document && document.status !== 'pending')} lockedSlots={savedSlots} columns={2} compact={compact} />
                  </div>
                </div>
              </Card>
              <Card className="overflow-hidden">
                <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5 text-sm font-semibold">
                  <User className="h-4 w-4 text-primary" />
                  البيانات الشخصية
                </div>
                <div className="p-4">{personalFields}</div>
              </Card>
            </div>
          </>
        ) : (
          <>
            {personalFields}
            <div className={sectionPad}>
              <h3 className={headingClass}>وثيقة الهوية</h3>
              <div className="mb-3 space-y-1">{documentNotes}</div>
              {documentMetaFields}
            </div>
            <div className={`space-y-3 ${sectionPad}`}>{imagesBlock}</div>
          </>
        )}
        {error && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        {!locked && <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving || !dirty} onClick={reset}>تراجع</Button><Button type="submit" disabled={saving || (!dirty && linked)}>{saving && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}حفظ البيانات والهوية</Button></div>}
      </form>
  </>
  if (compact) return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4" />{linked ? "بيانات العميل والهوية" : "تسجيل هوية العميل"}</div>
      {body}
    </div>
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" />{linked ? "بيانات العميل والهوية" : "تسجيل هوية العميل"}</CardTitle>
        <CardDescription>{active ? "المحفظة مفعّلة — البيانات للعرض فقط" : verified ? "الهوية موثقة ولا يمكن تعديلها" : rejected ? "الهوية مرفوضة؛ يلزم مراجعة المسؤول" : "أكمل البيانات والصور الناقصة ثم احفظ"}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  )
}
