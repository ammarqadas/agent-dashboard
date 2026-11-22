"use client"

import { useState, useCallback, useRef } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { UserPlus, Save, User, MapPin, XCircle } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { apiClient } from "@/lib/api"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

function validateMobile(mobile: string): string | null {
  if (!/^\d{9,15}$/.test(mobile)) return "رقم الجوال غير صحيح. يجب أن يحتوي على 9 إلى 15 رقم"
  return null
}

export function WalletCreate() {
  const [name, setName] = useState("")
  const [mobile, setMobile] = useState("")
  const [address, setAddress] = useState("")
  const [documentType, setDocumentType] = useState<'national' | 'passport'>('national')
  const [documentNumber, setDocumentNumber] = useState('')
  const request = useRef({ fingerprint: '', key: '' })
  const inFlight = useRef(false)
  const [isCreating, setIsCreating] = useState(false)
  const [errors, setErrors] = useState<{ name?: string; mobile?: string; documentNumber?: string }>({})
  const [createdWallet, setCreatedWallet] = useState<any>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const validate = (): boolean => {
    const newErrors: typeof errors = {}
    if (!name.trim()) newErrors.name = "يرجى إدخال اسم صاحب المحفظة"
    const mobileErr = validateMobile(mobile)
    if (mobileErr) newErrors.mobile = mobileErr
    if (documentNumber.trim().length < 2 || documentNumber.trim().length > 100) newErrors.documentNumber = 'أدخل رقم وثيقة صحيحاً'
    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleCreate = useCallback(async (e: React.FormEvent) => {
    e.preventDefault()
    if (inFlight.current) return
    if (!validate()) return
    inFlight.current = true
    setIsCreating(true)
    setCreatedWallet(null)
    setFormError(null)
    try {
      const payload = {
        name: name.trim(),
        mobile: mobile.trim(),
        documentType, documentNumber: documentNumber.trim(), address: address.trim() || undefined,
      }
      const fingerprint = JSON.stringify(payload)
      if (request.current.fingerprint !== fingerprint) request.current = { fingerprint, key: crypto.randomUUID() }
      const response = await apiClient.createWallet(payload,request.current.key)

      if (response.success) {
        const wallet = response.wallet || response.result
        setCreatedWallet(wallet)

        toast.success("تم إنشاء المحفظة بنجاح", {
          description: `الاسم: ${wallet?.name || name} | الجوال: ${wallet?.mobile || mobile}`,
          duration: 6000,
        })

        setName("")
        setMobile("")
        setAddress("")
        setDocumentNumber('')
        setDocumentType('national')
        request.current = { fingerprint: '', key: '' }
        setErrors({})
      } else {
        setFormError(response.message || "فشل في إنشاء المحفظة")
      }
    } catch {
      setFormError("حدث خطأ أثناء إنشاء المحفظة. يرجى المحاولة مرة أخرى.")
    } finally {
      setIsCreating(false)
      inFlight.current = false
    }
  }, [name, mobile, address, documentType, documentNumber])

  if (createdWallet) {
    return (
      <Card className="border bg-card/80 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5" />
            تم إنشاء المحفظة بنجاح
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <span className="text-xs text-muted-foreground">الاسم</span>
                <p className="text-sm font-medium">{createdWallet.name}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">الجوال</span>
                <p className="text-sm font-mono" dir="ltr">{createdWallet.mobile}</p>
              </div>
              {createdWallet.address && (
                <div>
                  <span className="text-xs text-muted-foreground">العنوان</span>
                  <p className="text-sm">{createdWallet.address}</p>
                </div>
              )}
              <div>
                <span className="text-xs text-muted-foreground">الحالة</span>
                <p className="text-sm">
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                    غير مفعّل
                  </span>
                </p>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button asChild><Link href={`/dashboard/wallet/${createdWallet.id}`}>استكمال البيانات والتفعيل</Link></Button>
            <Button variant="outline" onClick={() => setCreatedWallet(null)}>
              إنشاء محفظة أخرى
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">يعيّن العميل كلمة مروره بنفسه من التطبيق بعد تأكيد الجوال والوثيقة واستكمال بياناته.</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <Card className="border bg-card/80 shadow-sm">
          <CardHeader>
            <CardTitle>إنشاء محفظة جديدة</CardTitle>
            <CardDescription>إنشاء محفظة جديدة للعميل</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              <fieldset disabled={isCreating} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <div className="rounded-lg border bg-muted/20 p-4">
                <Label className="text-sm font-semibold flex items-center gap-2 mb-3">
                  <User className="h-4 w-4" />
                  بيانات العميل
                </Label>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="name" className="text-right block">اسم صاحب المحفظة</Label>
                    <Input
                      id="name"
                      type="text"
                      placeholder="الاسم الكامل"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value)
                        if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }))
                        if (formError) setFormError(null)
                      }}
                      className={errors.name ? "border-destructive" : ""}
                    />
                    {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="mobile" className="text-right block">رقم الجوال</Label>
                    <Input
                      id="mobile"
                      type="tel"
                      placeholder="9-15 رقم"
                      value={mobile}
                      onChange={(e) => {
                        setMobile(e.target.value)
                        if (errors.mobile) setErrors((prev) => ({ ...prev, mobile: undefined }))
                        if (formError) setFormError(null)
                      }}
                      dir="ltr"
                      className={errors.mobile ? "border-destructive" : ""}
                    />
                    {errors.mobile && <p className="text-sm text-destructive">{errors.mobile}</p>}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
                <h3 className="text-sm font-semibold">وثيقة الهوية</h3>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2"><Label htmlFor="create-document-type">نوع الوثيقة</Label>
                    <Select value={documentType} disabled={isCreating} onValueChange={value => setDocumentType(value as 'national' | 'passport')}>
                      <SelectTrigger id="create-document-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="national">بطاقة شخصية</SelectItem><SelectItem value="passport">جواز سفر</SelectItem></SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2"><Label htmlFor="create-document-number">رقم الوثيقة</Label>
                    <Input id="create-document-number" value={documentNumber} maxLength={100} dir="ltr" disabled={isCreating} onChange={event => { setDocumentNumber(event.target.value); setErrors(previous => ({ ...previous, documentNumber: undefined })) }} />
                    {errors.documentNumber && <p className="text-sm text-destructive">{errors.documentNumber}</p>}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border bg-muted/20 p-4">
                <Label className="text-sm font-semibold flex items-center gap-2 mb-3">
                  <MapPin className="h-4 w-4" />
                  العنوان (اختياري)
                </Label>
                <div className="space-y-2">
                  <Label htmlFor="address" className="text-right block">العنوان</Label>
                  <Input
                    id="address"
                    type="text"
                    placeholder="المدينة / المنطقة"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value)
                      if (formError) setFormError(null)
                    }}
                  />
                </div>
              </div>

              {formError && (
                <Alert variant="destructive" className="rounded-xl">
                  <XCircle className="h-4 w-4" />
                  <AlertDescription className="font-medium">{formError}</AlertDescription>
                </Alert>
              )}

              <div className="flex justify-end">
                <Button type="submit" className="min-w-40 gap-2" disabled={isCreating}>
                  {isCreating ? (
                    <>جاري الإنشاء...</>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      إنشاء المحفظة
                    </>
                  )}
                </Button>
              </div>
              </fieldset>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="lg:col-span-1">
        <Card className="border bg-card/80 shadow-sm lg:sticky lg:top-24">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              معاينة
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <span className="text-xs text-muted-foreground">الاسم</span>
              <p className="text-sm mt-0.5">{name || "—"}</p>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">الجوال</span>
              <p className="font-mono text-sm mt-0.5" dir="ltr">{mobile || "—"}</p>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">وثيقة الهوية</span>
              <p className="text-sm mt-0.5">{documentType === 'passport' ? 'جواز سفر' : 'بطاقة شخصية'} / <bdi>{documentNumber || '—'}</bdi></p>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">العنوان</span>
              <p className="text-sm mt-0.5">{address || "—"}</p>
            </div>
            <div className="pt-3 border-t">
              <p className="text-sm font-bold text-center text-primary">
                {name && mobile ? `${name}` : "املأ الحقول للمعاينة"}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
