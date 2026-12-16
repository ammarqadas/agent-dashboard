"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { CheckCircle2, ArrowRightLeft, User, Phone, Coins, Loader2, AlertTriangle, RotateCcw, FileText, Send, Printer } from "lucide-react"
import { toast } from "sonner"
import { apiClient } from "@/lib/api"
import { savePendingRemittance, loadPendingRemittance, clearPendingRemittance, hasUncertainRemittanceOutcome, remittanceSessionKey, VERIFICATION_DELAYS_MS, SEND_MAX_AUTO_VERIFICATIONS } from "@/lib/pending-remittance"
import { loadArchivedSends, saveArchivedSends, type PendingRemittance } from "@/lib/pending-remittance"
import { formatReceiptTimestamp, pickString } from "@/lib/utils"
import { SharePdfButton } from "@/components/receipt/share-pdf-button"
import { BrandLogo, BrandName } from "@/components/brand-provider"

type SendState = "idle" | "submitting" | "checking" | "uncertain" | "in_progress" | "failed"

const SEND_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  return `send-${Date.now()}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`
}

function sendAttemptFingerprint(data: {
  distWallet?: string | number
  senderName: string
  senderMobile: string
  receiverName: string
  receiverMobile: string
  amount: number
  currencyCode: string
  notes?: string
}): string {
  const enc = encodeURIComponent
  return [
    "send",
    String(data.distWallet ?? ""),
    data.senderName.trim(),
    data.senderMobile.trim(),
    data.receiverName.trim(),
    data.receiverMobile.trim(),
    String(data.amount),
    data.currencyCode,
    (data.notes || "").trim(),
  ].map(enc).join("|")
}

function sendAttemptStorageKey(fingerprint: string): string {
  return remittanceSessionKey('remittance-send', fingerprint)
}

function getOrCreateSendKey(fingerprint: string): string {
  const storageKey = sendAttemptStorageKey(fingerprint)
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null") as {
      key?: string
      createdAt?: number
    } | null
    if (
      stored?.key &&
      typeof stored.createdAt === "number" &&
      Date.now() - stored.createdAt < SEND_ATTEMPT_TTL_MS
    ) {
      return stored.key
    }
  } catch {}

  const key = newIdempotencyKey()
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ key, createdAt: Date.now() }))
  } catch {}
  return key
}

function clearSendKey(fingerprint: string) {
  try {
    sessionStorage.removeItem(sendAttemptStorageKey(fingerprint))
  } catch {}
}

export function RemittanceForm() {
  const [formData, setFormData] = useState({
    senderName: '',
    senderMobile: '',
    receiverName: '',
    receiverMobile: '',
    amount: '',
    currency: '',
    distWallet: '',
    notes: ''
  })

  const [currencies, setCurrencies] = useState<any[]>([])
  const [distWallets, setDistWallets] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [success, setSuccess] = useState<any>(null)
  const [successDismissed, setSuccessDismissed] = useState(false)
  const receiptSlipRef = useRef<HTMLDivElement>(null)
  const [agentName, setAgentName] = useState("وكيل")
  const [isFetchingCommission, setIsFetchingCommission] = useState(false)
  const [showDialog, setShowDialog] = useState(false)
  const [isCurrenciesLoading, setIsCurrenciesLoading] = useState(true)
  const [isDistWalletsLoading, setIsDistWalletsLoading] = useState(true)
  const [hasNoAllowedNetworks, setHasNoAllowedNetworks] = useState(false)
  const [commissionResult, setCommissionResult] = useState<{
    totalCommission: number
    totalAmount: number
    searchToken: string
  } | null>(null)
  const [confirmData, setConfirmData] = useState<{
    senderName: string
    senderMobile: string
    receiverName: string
    receiverMobile: string
    amount: number
    currencyCode: string
    notes?: string
    distWallet?: string | number
    commission?: {
      totalCommission: number
      totalAmount: number
      searchToken: string
    }
  } | null>(null)

  // Send outcome state machine — mirrors the pay flow so a timed-out send is
  // recovered by the backend using only the original attempt identity.
  const [sendState, setSendState] = useState<SendState>("idle")
  const [sendMessage, setSendMessage] = useState("")
  const [sendTimedOut, setSendTimedOut] = useState(false)
  const [sendSlow, setSendSlow] = useState(false)
  const [sendDetailsHidden, setSendDetailsHidden] = useState(false)
  const [nextCheckAt, setNextCheckAt] = useState<number | null>(null)
  type SendAttempt = PendingRemittance<NonNullable<typeof confirmData>>
  const [archivedSends, setArchivedSends] = useState<SendAttempt[]>([])
  const [archiveCheckingKey, setArchiveCheckingKey] = useState<string | null>(null)
  const archiveCheckingRef = useRef(false)
  const sendInFlightRef = useRef(false)
  const sendStatusRef = useRef<HTMLDivElement>(null)
  const sendRecoveryTimerRef = useRef<number | null>(null)
  const sendKeyRef = useRef<string | null>(null)
  const sendFingerprintRef = useRef("")
  const sendChecksRef = useRef(0)
  const sendMountedRef = useRef(true)
  const sendRestoredRef = useRef(false)

  const sendUnresolved = ["submitting", "checking", "uncertain", "in_progress"].includes(sendState)

  useEffect(() => {
    setArchivedSends(loadArchivedSends<NonNullable<typeof confirmData>>())
    const pending = loadPendingRemittance<NonNullable<typeof confirmData>>('send')
    if (pending) {
      sendKeyRef.current = pending.key
      sendRestoredRef.current = true
      sendFingerprintRef.current = sendAttemptFingerprint(pending.snapshot)
      setConfirmData(pending.snapshot)
      setSendState('uncertain')
      setSendMessage('تم استعادة إرسال لم تُحسم نتيجته. تحقق من العملية السابقة قبل أي إرسال جديد.')
    }
  }, [])

  useEffect(() => {
    if (sendState !== 'submitting') {
      setSendSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSendSlow(true), 15_000)
    return () => window.clearTimeout(timer)
  }, [sendState])

  useEffect(() => {
    if (sendState !== 'submitting' || showDialog) return
    // Let Radix finish closing before moving focus out of the confirmation dialog.
    const timer = window.setTimeout(() => {
      sendStatusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      sendStatusRef.current?.focus({ preventScroll: true })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [sendState, showDialog])

  const [senderNameError, setSenderNameError] = useState("")
  const [receiverNameError, setReceiverNameError] = useState("")
  const NAME_ERR = "يجب أن يتكون الاسم من 4 كلمات على الأقل"
  const isValidName = (name: string): boolean => name.trim().split(/\s+/).filter(Boolean).length >= 4

  const [senderMobileError, setSenderMobileError] = useState("")
  const [receiverMobileError, setReceiverMobileError] = useState("")
  const MOBILE_ERR = "أدخل رقم جوال صحيح: 9 أرقام تبدأ بـ 7 (مثال: 777123456)"

  const isValidMobile = (mob: string): boolean => /^7[12378]\d{7}$/.test(mob.trim())

  useEffect(() => {
    try {
      const agentUser = JSON.parse(sessionStorage.getItem("agentUser") || "{}")
      setAgentName(agentUser.name || "وكيل")
    } catch {
      setAgentName("وكيل")
    }
  }, [])

  useEffect(() => {
    if (!sendUnresolved) return
    const warnBeforeLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warnBeforeLeave)
    return () => window.removeEventListener("beforeunload", warnBeforeLeave)
  }, [sendUnresolved])

  useEffect(() => {
    sendMountedRef.current = true
    return () => {
      sendMountedRef.current = false
      if (sendRecoveryTimerRef.current !== null) window.clearTimeout(sendRecoveryTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const fetchCurrencies = async () => {
      setIsCurrenciesLoading(true)
      try {
        const response = await apiClient.getCurrencies()
        if (response.success && response.docs) {
          setCurrencies(response.docs)
        }
      } catch (err) {
        console.error("Failed to fetch currencies:", err)
      } finally {
        setIsCurrenciesLoading(false)
      }
    }
    fetchCurrencies()
  }, [])

  useEffect(() => {
    const fetchDistWallets = async () => {
      setIsDistWalletsLoading(true)
      try {
        const response = await apiClient.getDistWallets()
        if (response.success && response.docs) {
          const agentUser = JSON.parse(sessionStorage.getItem("agentUser") || "{}")
          const allowedNetworks: any[] = agentUser.allowedNetworks || []
          if (allowedNetworks.length === 0) {
            setHasNoAllowedNetworks(true)
            setDistWallets([])
          } else {
            const filtered = response.docs.filter((w: any) => allowedNetworks.some((n: any) => n.key === w.key))
            setDistWallets(filtered)
          }
        }
      } catch (err) {
        console.error("Failed to fetch distribution wallets:", err)
      } finally {
        setIsDistWalletsLoading(false)
      }
    }
    fetchDistWallets()
  }, [])

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
    if (['amount', 'currency', 'distWallet'].includes(field)) {
      setCommissionResult(null)
    }
  }

  const requiresCommission = !!formData.distWallet

  const selectedCurrency = currencies.find(c => String(c.id) === formData.currency)
  const selectedNetwork = distWallets.find(w => w.key === formData.distWallet)

  const resetSendForm = () => {
    sendRestoredRef.current = false
    if (sendRecoveryTimerRef.current !== null) {
      window.clearTimeout(sendRecoveryTimerRef.current)
      sendRecoveryTimerRef.current = null
    }
    setFormData({
      senderName: '',
      senderMobile: '',
      receiverName: '',
      receiverMobile: '',
      amount: '',
      currency: '',
      distWallet: '',
      notes: ''
    })
    setSenderNameError("")
    setReceiverNameError("")
    setSuccess(null)
    setSuccessDismissed(false)
    setCommissionResult(null)
    setConfirmData(null)
    setShowDialog(false)
    clearPendingRemittance('send')
    if (sendKeyRef.current && sendFingerprintRef.current) {
      clearSendKey(sendFingerprintRef.current)
    }
    sendKeyRef.current = null
    sendFingerprintRef.current = ""
    setSendState("idle")
    setSendMessage("")
    setSendTimedOut(false)
    setNextCheckAt(null)
    setSendDetailsHidden(false)
  }

  const handleReset = () => {
    if (sendUnresolved) {
      toast.warning("تحقق من نتيجة عملية الإرسال الحالية قبل بدء إرسال جديد")
      return
    }
    resetSendForm()
  }

  const startAnotherSend = () => {
    if (sendInFlightRef.current || !sendUnresolved || !sendKeyRef.current || !confirmData ||
        sendChecksRef.current < SEND_MAX_AUTO_VERIFICATIONS) return
    const pending = loadPendingRemittance<NonNullable<typeof confirmData>>('send')
    const { commission: _commission, ...snapshot } = confirmData
    const attempt: SendAttempt = { key: sendKeyRef.current, snapshot,
      startedAt: pending?.key === sendKeyRef.current ? pending.startedAt : Date.now() }
    const archived = [...loadArchivedSends<NonNullable<typeof confirmData>>().filter(item => item.key !== attempt.key), attempt]
    if (!saveArchivedSends(archived)) {
      toast.error('تعذر حفظ مرجع العملية السابقة. انسخ المرجع وحاول مجدداً.')
      return
    }
    setArchivedSends(archived)
    // Retain the old fingerprint/key mapping. This clears only the active form.
    sendKeyRef.current = null
    sendFingerprintRef.current = ''
    resetSendForm()
    toast.info('يمكنك بدء حوالة أخرى. العملية السابقة ما زالت محفوظة للمتابعة ولم تُلغَ.')
  }

  const checkArchivedSend = async (attempt: SendAttempt) => {
    if (archiveCheckingRef.current) return
    archiveCheckingRef.current = true
    setArchiveCheckingKey(attempt.key)
    try {
      const response = await apiClient.agentRemittanceVerify('send', attempt.key)
      const completed = response.success && response.status === 'completed'
      const failed = (response.status === 'failed' && response.code === 'PROVIDER_REJECTED') ||
        (response.status === 'cancelled' && response.code === 'PROVIDER_CANCELLED')
      if (completed || failed) {
        const remaining = loadArchivedSends<NonNullable<typeof confirmData>>().filter(item => item.key !== attempt.key)
        if (saveArchivedSends(remaining)) setArchivedSends(remaining)
        clearSendKey(sendAttemptFingerprint(attempt.snapshot))
        const reference = pickString(response.data || {}, ['expressid', 'reference', 'transactionId', 'txId']) || attempt.key
        if (completed) toast.success(`اكتمل الإرسال السابق — المرجع: ${reference}`)
        else toast.error(response.message || (response.status === 'cancelled' ? 'تم تأكيد إلغاء العملية السابقة.' : 'أكدت الشبكة رفض الإرسال السابق.'))
      } else {
        toast.warning(response.manualReview ? 'العملية السابقة تحتاج مراجعة الدعم. احتفظ بمرجعها ولا تُعد إرسالها.'
          : 'لم تُحسم نتيجة العملية السابقة بعد. بقي مرجعها محفوظاً للمتابعة.')
      }
    } catch {
      toast.error('تعذر متابعة العملية السابقة الآن. بقي مرجعها محفوظاً.')
    } finally {
      archiveCheckingRef.current = false
      setArchiveCheckingKey(null)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (sendUnresolved) {
      toast.warning("تحقق من نتيجة عملية الإرسال الحالية قبل بدء إرسال جديد")
      return
    }
    const senderNameValid = isValidName(formData.senderName)
    const receiverNameValid = isValidName(formData.receiverName)
    setSenderNameError(senderNameValid ? "" : NAME_ERR)
    setReceiverNameError(receiverNameValid ? "" : NAME_ERR)
    if (!senderNameValid || !receiverNameValid) {
      toast.error("يجب أن يتكون اسم المرسل واسم المستلم من 4 كلمات على الأقل")
      return
    }
    setSuccess(null)
    setSuccessDismissed(false)
    setIsLoading(true)

    try {
      const amountNum = parseFloat(formData.amount)
      if (isNaN(amountNum) || amountNum <= 0) {
        toast.error("الرجاء إدخال مبلغ صحيح")
        setIsLoading(false)
        return
      }

      if (!isValidMobile(formData.senderMobile)) {
        toast.error("جوال المرسل يجب أن يكون 9 أرقام ويبدأ بالرقم 7")
        setIsLoading(false)
        return
      }

      if (!isValidMobile(formData.receiverMobile)) {
        toast.error("جوال المستلم يجب أن يكون 9 أرقام ويبدأ بالرقم 7")
        setIsLoading(false)
        return
      }

      if (!formData.currency) {
        toast.error("الرجاء اختيار العملة")
        setIsLoading(false)
        return
      }

      const currencyCode = selectedCurrency?.code || 'YER'

      let commission: {
        totalCommission: number
        totalAmount: number
        searchToken: string
      } | undefined

      if (requiresCommission) {
        setIsFetchingCommission(true)
        try {
          const response = await apiClient.agentRemittanceCommission({
            networkKey: formData.distWallet!,
            currencyCode,
            amount: amountNum,
          })
          if (response.success) {
            commission = {
              totalCommission: response.totalCommission ?? response.commission ?? 0,
              totalAmount: response.totalAmount ?? response.amount ?? amountNum,
              searchToken: response.searchToken,
            }
            setCommissionResult(commission)
          } else {
            toast.error(response.message || 'فشل احتساب العمولة')
            setIsLoading(false)
            setIsFetchingCommission(false)
            return
          }
        } catch (err: any) {
          toast.error(err.message || 'حدث خطأ أثناء احتساب العمولة')
          setIsLoading(false)
          setIsFetchingCommission(false)
          return
        } finally {
          setIsFetchingCommission(false)
        }
      }

      setConfirmData({
        senderName: formData.senderName,
        senderMobile: formData.senderMobile,
        receiverName: formData.receiverName,
        receiverMobile: formData.receiverMobile,
        amount: amountNum,
        currencyCode,
        notes: formData.notes || undefined,
        distWallet: formData.distWallet || undefined,
        commission: commission || undefined,
      })
      setShowDialog(true)
    } catch (err: any) {
      toast.error(err.message || "حدث خطأ غير متوقع")
    } finally {
      setIsLoading(false)
    }
  }

  const submitSend = async (confirmDataToSend: typeof confirmData, recoveryCheck = false, automaticCheck = false) => {
    if (!confirmDataToSend || sendInFlightRef.current) return false
    if (recoveryCheck && !sendKeyRef.current) return false
    if (!recoveryCheck && typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSendState('failed')
      setSendTimedOut(false)
      setNextCheckAt(null)
      setSendMessage('لا يوجد اتصال بالإنترنت. لم يُرسل طلب الحوالة. تحقق من الاتصال ثم اضغط إرسال مجدداً.')
      toast.error('لم يُرسل الطلب — لا يوجد اتصال بالإنترنت')
      return false
    }
    sendRestoredRef.current = false
    if (recoveryCheck && sendRecoveryTimerRef.current !== null) {
      window.clearTimeout(sendRecoveryTimerRef.current)
      sendRecoveryTimerRef.current = null
    }
    setNextCheckAt(null)

    sendInFlightRef.current = true
    setSuccess(null)
    setSuccessDismissed(false)
    setIsLoading(true)
    setSendState(recoveryCheck ? "checking" : "submitting")
    if (!recoveryCheck) setSendTimedOut(false)
    if (!recoveryCheck) setSendDetailsHidden(false)
    setSendMessage(recoveryCheck ? "جاري متابعة الطلب الأصلي لدى الخادم..." : "جاري إرسال الحوالة...")

    // One idempotency key per send attempt — reused across timeout retries so
    // the upstream reconciles instead of duplicating.
    const fingerprint = sendAttemptFingerprint({
      distWallet: confirmDataToSend.distWallet,
      senderName: confirmDataToSend.senderName,
      senderMobile: confirmDataToSend.senderMobile,
      receiverName: confirmDataToSend.receiverName,
      receiverMobile: confirmDataToSend.receiverMobile,
      amount: confirmDataToSend.amount,
      currencyCode: confirmDataToSend.currencyCode,
      notes: confirmDataToSend.notes,
    })
    if (!sendKeyRef.current || sendFingerprintRef.current !== fingerprint) {
      sendKeyRef.current = getOrCreateSendKey(fingerprint)
      sendFingerprintRef.current = fingerprint
    }
    const idempotencyKey = sendKeyRef.current
    let scheduleRecovery = false
    let recoveryDelayMs = 0
    if (!recoveryCheck) {
      sendChecksRef.current = 0
      const { commission: _commission, ...snapshot } = confirmDataToSend
      savePendingRemittance('send', { key: idempotencyKey, startedAt: Date.now(), snapshot })
    }

    try {
      // The backend decides whether to return, inquire, or safely retry the saved request.
      const response = recoveryCheck
        ? await apiClient.agentRemittanceVerify('send', idempotencyKey)
        : await apiClient.agentRemittanceSend(String(confirmDataToSend.distWallet || "unified-network"), {
        senderName: confirmDataToSend.senderName,
        senderMobile: confirmDataToSend.senderMobile,
        receiverName: confirmDataToSend.receiverName,
        receiverMobile: confirmDataToSend.receiverMobile,
        amount: confirmDataToSend.amount,
        currency: confirmDataToSend.currencyCode,
        notes: confirmDataToSend.notes,
        ...(confirmDataToSend.commission ? {
          commission: confirmDataToSend.commission.totalCommission,
          totalAmount: confirmDataToSend.commission.totalAmount,
          searchToken: confirmDataToSend.commission.searchToken,
        } : {}),
      }, idempotencyKey)

      recoveryDelayMs = Math.max(0, Number(response.retryAfterSeconds) || 0) * 1000

      if (response.code === 'EQUIVALENT_SEND_PENDING' && typeof response.originalIdempotencyKey === 'string') {
        // A new-key submission was blocked before dispatch. Follow the original.
        sendKeyRef.current = response.originalIdempotencyKey
        const { commission: _commission, ...snapshot } = confirmDataToSend
        savePendingRemittance('send', { key: response.originalIdempotencyKey, snapshot, startedAt: Date.now() })
        const remaining = loadArchivedSends<NonNullable<typeof confirmData>>().filter(item => item.key !== response.originalIdempotencyKey)
        if (saveArchivedSends(remaining)) setArchivedSends(remaining)
        try {
          sessionStorage.setItem(sendAttemptStorageKey(fingerprint), JSON.stringify({ key: response.originalIdempotencyKey, createdAt: Date.now() }))
        } catch {}
      }

      if (!recoveryCheck && response.attemptDispatched === false) {
        clearPendingRemittance('send')
        setSendState('failed')
        setSendTimedOut(false)
        setSendMessage(response.message || 'لم يُرسل طلب الحوالة. يمكنك المحاولة مجدداً.')
        toast.error(response.message || 'لم يُرسل طلب الحوالة')
        // Retain the same request key for a safe retry; no recovery polling is needed.
        return false
      }

      const resultData: Record<string, any> = typeof response.data === 'object' && response.data !== null ? response.data : {}
      const confirmed = response.status === 'completed' || (!recoveryCheck && response.status !== 'pending' && resultData.status !== 'pending' &&
        !!pickString(resultData, ['transactionId', 'txId', 'transaction_id', 'operationId', 'operation_id', 'id']))
      if (response.success && confirmed) {
        clearPendingRemittance('send')
        const resData: Record<string, any> =
          typeof response.data === "object" && response.data !== null ? response.data : {}
        clearSendKey(fingerprint)
        sendKeyRef.current = null
        sendFingerprintRef.current = ""
        setSendState("idle")
        setSendMessage("")
        setSendTimedOut(false)
        setNextCheckAt(null)
        setSuccess({
          ...resData,
          amount:
            resData.amount ??
            resData.baseAmount ??
            resData.totalAmount ??
            confirmDataToSend.amount ??
            0,
          currency:
            resData.currency ??
            resData.currencyCode ??
            confirmDataToSend.currencyCode ??
            "",
          duplicated: !!resData.duplicate || !!response.idempotencyReplay,
          transactionId:
            pickString(resData, ["transactionId", "txId", "transaction_id", "operationId", "operation_id", "id"]) ?? "",
          expressid:
            pickString(resData, ["expressid", "expressId", "expressID", "remittanceId", "remittance_id"]) ?? "",
          senderName: confirmDataToSend.senderName || resData.senderName,
          senderMobile:
            confirmDataToSend.senderMobile ||
            formData.senderMobile ||
            pickString(resData, ["senderMobile", "sender_mobile", "senderPhone"]) ||
            "",
          receiverName: confirmDataToSend.receiverName || resData.receiverName,
          receiverMobile:
            confirmDataToSend.receiverMobile ||
            formData.receiverMobile ||
            pickString(resData, ["receiverMobile", "receiver_mobile", "receiverPhone"]) ||
            "",
          notes: confirmDataToSend.notes,
          networkName: distWallets.find((w: any) => w.key === confirmDataToSend.distWallet)?.name || String(confirmDataToSend.distWallet || "—"),
          sentAt: resData.completedAt ? new Date(resData.completedAt) : new Date(),
        })
        setConfirmData(null)
        setShowDialog(false)
        setCommissionResult(null)
        setTimeout(() => setSuccessDismissed(true), 8000)
        return true
      }

      if (response.code === "PAYMENT_IN_PROGRESS" || response.code === 'EQUIVALENT_SEND_PENDING') {
        setSendTimedOut(false)
        if (response.manualReview) sendChecksRef.current = SEND_MAX_AUTO_VERIFICATIONS
        scheduleRecovery = !response.manualReview
        setSendState(response.manualReview ? "uncertain" : "in_progress")
        setSendMessage(response.manualReview ? 'العملية تحتاج مراجعة الدعم لتأكيد نتيجتها. لا تُعد الإرسال.'
          : response.phase === 'preparing'
            ? 'طلب الإرسال الأصلي لا يزال قيد التجهيز. لا تُعد الإرسال؛ تحقق من نتيجته.'
            : "عملية الإرسال قيد المعالجة. لا تُعد إرسال نفس الحوالة؛ تحقق من نتيجتها بعد قليل.")
        if (!recoveryCheck) toast.warning("الإرسال قيد المعالجة — لا تُعد المحاولة الآن، تحقق من نتيجته بعد قليل")
        return false
      }
      if (response.code === "IDEMPOTENCY_KEY_REUSED") {
        sendChecksRef.current = SEND_MAX_AUTO_VERIFICATIONS
        setSendState("uncertain")
        setSendMessage("المفتاح مرتبط بعملية سابقة. راجع العملية السابقة قبل أي إرسال جديد.")
        return false
      }
      if ((response.code === 'PROVIDER_REJECTED' && response.status === 'failed') ||
          (response.code === 'PROVIDER_CANCELLED' && response.status === 'cancelled')) {
        clearPendingRemittance('send')
        clearSendKey(fingerprint)
        sendKeyRef.current = null
        sendFingerprintRef.current = ''
        setSendState('failed')
        setSendMessage(response.message || (response.status === 'cancelled' ? 'تم تأكيد إلغاء العملية السابقة.' : 'أكدت الشبكة رفض الإرسال السابق.'))
        setShowDialog(false)
        return false
      }
      if (recoveryCheck || response.success || hasUncertainRemittanceOutcome(response)) {
        const timedOut = !recoveryCheck && (response.code === 'UPSTREAM_TIMEOUT' || response.code === 'CLIENT_TIMEOUT')
        setSendTimedOut(timedOut)
        if (response.manualReview) sendChecksRef.current = SEND_MAX_AUTO_VERIFICATIONS
        setSendState("uncertain")
        setSendMessage(response.providerSucceeded
          ? 'تم الإرسال لدى الشبكة، وجارٍ إكمال تسجيل العملية محاسبياً. لا تُعد الإرسال.'
          : response.manualReview ? 'العملية تحتاج مراجعة الدعم لتأكيد نتيجتها. لا تُعد الإرسال.'
          : response.code === 'PROVIDER_DUPLICATE_PENDING' ? 'توجد عملية سابقة لدى الشبكة. تحقق من العملية الأصلية؛ لا تُعد الإرسال.'
          : response.code === 'PROVIDER_DEADLOCK_PENDING' ? 'حدث تعارض مؤقت لدى الشبكة. تحقق من نتيجة الطلب الأصلي؛ لا تُعد الإرسال.'
          : response.code === 'VERIFICATION_CONTEXT_MISSING'
            ? 'مرجع طلب الإرسال السابق غير متوفر. العملية معلقة وتحتاج مراجعة الدعم.'
          : timedOut ? 'انتهت مهلة انتظار نتيجة الإرسال. قد تكون العملية مستمرة؛ نتحقق من الطلب الأصلي. لا تُعد الإرسال.'
          : "نتيجة الإرسال لم تُحسم بعد. تحقق من العملية الأصلية؛ لا تُعد الإرسال.")
        setShowDialog(false)
        scheduleRecovery = !response.manualReview && response.code !== 'VERIFICATION_CONTEXT_MISSING' && response.httpStatus !== 401 && response.httpStatus !== 403
        if (!recoveryCheck) toast.warning(timedOut
          ? "انتهت مهلة انتظار النتيجة؛ جارٍ التحقق من نفس العملية دون إعادة الإرسال."
          : "نتيجة الإرسال لم تُحسم بعد؛ جارٍ التحقق من نفس العملية دون إعادة الإرسال.")
        return false
      }

      setSendState("failed")
      clearPendingRemittance('send')
      setSendMessage(response.message || "فشل في إرسال الحوالة")
      toast.error(response.message || "فشل في إرسال الحوالة")
      return false
    } catch (err: any) {
      setSendTimedOut(false)
      setSendState("uncertain")
      scheduleRecovery = true
      setSendMessage("تعذر استلام نتيجة الإرسال. تحقق من نفس العملية؛ لا تُعد الإرسال.")
      if (!recoveryCheck) toast.warning("تعذر استلام نتيجة الإرسال. تحقق من نفس العملية قبل بدء إرسال جديد.")
      return false
    } finally {
      sendInFlightRef.current = false
      setIsLoading(false)
      if (recoveryCheck && automaticCheck) sendChecksRef.current++
      if (scheduleRecovery && sendMountedRef.current && sendChecksRef.current < SEND_MAX_AUTO_VERIFICATIONS) {
        const delay = Math.max(VERIFICATION_DELAYS_MS[sendChecksRef.current], recoveryDelayMs)
        setNextCheckAt(Date.now() + delay)
        sendRecoveryTimerRef.current = window.setTimeout(() => {
          sendRecoveryTimerRef.current = null
          void submitSend(confirmDataToSend, true, true)
        }, delay)
      }
    }
  }

  const handleConfirmSend = async () => {
    if (sendUnresolved) return
    if (!confirmData || sendInFlightRef.current) return
    setShowDialog(false)
    await submitSend(confirmData, false)
  }

  useEffect(() => {
    if (!sendRestoredRef.current || sendState !== 'uncertain' || !confirmData || sendInFlightRef.current || sendRecoveryTimerRef.current !== null) return
    sendRestoredRef.current = false
    const delay = VERIFICATION_DELAYS_MS[0]
    setNextCheckAt(Date.now() + delay)
    sendRecoveryTimerRef.current = window.setTimeout(() => {
      sendRecoveryTimerRef.current = null
      void submitSend(confirmData, true, true)
    }, delay)
  }, [sendState, confirmData])

  return (
    <>
      {archivedSends.length > 0 && <div className="mb-4 space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
        <h3 className="font-semibold">حوالات سابقة لم تُحسم نتيجتها ({archivedSends.length})</h3>
        <p className="text-sm">يمكنك إرسال حوالة مختلفة. هذه العمليات لم تُلغَ وقد تكون نُفذت لدى الشبكة؛ لا تُعد إرسالها.</p>
        {archivedSends.map(attempt => <div key={attempt.key} className="space-y-2 rounded border border-amber-200 bg-background p-3">
          <p className="text-sm font-semibold">{attempt.snapshot.amount.toLocaleString()} {attempt.snapshot.currencyCode} — {attempt.snapshot.receiverName}</p>
          <p className="break-all text-xs" dir="ltr">Reference: {attempt.key}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={archiveCheckingKey !== null}
              onClick={() => void checkArchivedSend(attempt)}>
              {archiveCheckingKey === attempt.key && <Loader2 className="h-4 w-4 animate-spin" />} تحقق الآن
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              void navigator.clipboard.writeText(attempt.key).then(() => toast.success('تم نسخ المرجع'))
                .catch(() => toast.error('تعذر نسخ المرجع'))
            }}>نسخ المرجع</Button>
          </div>
        </div>)}
      </div>}
      {sendState !== "idle" && (
        <Alert
          ref={sendStatusRef}
          tabIndex={-1}
          variant={sendState === "failed" ? "destructive" : "default"}
          className={`mb-4 ${sendUnresolved ? "border-amber-400 bg-amber-50 text-amber-900" : ""}`}
        >
          {sendState === "checking" || sendState === "submitting" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>
            {sendState === "checking"
              ? "جاري التحقق من نتيجة الإرسال"
              : sendState === "in_progress"
                ? "الإرسال قيد المعالجة"
                : sendState === "uncertain"
                  ? sendTimedOut ? "انتهت مهلة انتظار الإرسال" : "لم تُحسم نتيجة الإرسال بعد"
                  : sendState === "submitting"
                    ? "جاري إرسال الحوالة"
                    : "تعذر إتمام الإرسال"}
            </span>
            {sendUnresolved && <Button type="button" size="sm" variant="ghost" onClick={() => setSendDetailsHidden(value => !value)}>
              {sendDetailsHidden ? "إظهار التفاصيل" : "إخفاء التفاصيل"}
            </Button>}
          </AlertTitle>
          {!sendDetailsHidden && <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1" aria-live="polite">
              <p>{sendMessage}</p>
              {sendSlow && sendState === "submitting" && <p className="text-sm">استجابة الشبكة تستغرق وقتاً أطول من المعتاد. لا تُعد الإرسال؛ يمكنك العودة للتحقق لاحقاً.</p>}
              {sendUnresolved && confirmData && <p className="text-sm font-semibold">
                {confirmData.amount.toLocaleString()} {confirmData.currencyCode} — {confirmData.receiverName} — {distWallets.find((w: any) => w.key === confirmData.distWallet)?.name || confirmData.distWallet}
              </p>}
              {sendUnresolved && nextCheckAt !== null && <p className="text-sm">
                التحقق التلقائي التالي عند {new Date(nextCheckAt).toLocaleTimeString("ar-YE-u-nu-latn", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.
              </p>}
              {sendUnresolved && !isLoading && nextCheckAt === null && sendChecksRef.current >= SEND_MAX_AUTO_VERIFICATIONS && <p className="text-sm">
                انتهت محاولات التحقق التلقائي. استخدم «تحقق الآن» لمتابعة نفس العملية، أو زوّد الدعم بمرجعها.
              </p>}
              {sendUnresolved && sendKeyRef.current && <p className="break-all text-xs" dir="ltr">Reference: {sendKeyRef.current}</p>}
            </div>
            {sendUnresolved && sendKeyRef.current && (
              <div className="flex flex-wrap items-center gap-2 sm:max-w-xs">
              {!isLoading && nextCheckAt === null && sendChecksRef.current >= SEND_MAX_AUTO_VERIFICATIONS && <>
                <p className="w-full text-xs">بدء حوالة أخرى يفتح النموذج فقط؛ لا يلغي العملية السابقة ولا يحرر مبلغها المحجوز.</p>
                <Button type="button" size="sm" onClick={startAnotherSend}>بدء حوالة أخرى</Button>
              </>}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isLoading || sendState === "checking"}
                onClick={() => void submitSend(confirmData, true)}
                className="shrink-0 bg-background"
              >
                {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                تحقق الآن
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(sendKeyRef.current || "")
                    .then(() => toast.success("تم نسخ مرجع العملية"))
                    .catch(() => toast.error("تعذر نسخ المرجع؛ يمكنك نسخه من التفاصيل"))
                }}
                className="bg-background"
              >
                نسخ المرجع
              </Button>
              <p className="w-full text-xs">يتابع الخادم العملية تلقائياً. «تحقق الآن» يرسل المرجع الأصلي فقط؛ الخادم يقرر إجراء الاستعلام أو إعادة المحاولة الآمنة.</p>
              </div>
            )}
          </AlertDescription>}
        </Alert>
      )}

      <div className="space-y-4">
          {success ? (
            <div className="space-y-4">
              {/* Toolbar — hidden when printing */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
                <div className="flex items-center gap-3">
                  <div className="icon-container bg-emerald-500/10 text-emerald-600">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">{success.simulated ? 'محاكاة محلية ناجحة — لم تُرسل حوالة فعلية' : 'تم إرسال الحوالة بنجاح'}</h2>
                    <p className="text-sm text-muted-foreground">
                      {success.duplicated
                        ? "هذه العملية أُرسلت مسبقاً — تم عرض نتيجة العملية السابقة لتجنب التكرار"
                        : "يمكنك طباعة الإيصال أو إرسال حوالة جديدة"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={handleReset} className="h-10">
                    <RotateCcw className="h-4 w-4" />
                    إرسال حوالة جديدة
                  </Button>
                  <Button
                    onClick={() => window.print()}
                    className="h-10 font-semibold bg-gradient-to-r from-primary to-emerald-600 hover:to-emerald-700"
                  >
                    <Printer className="h-4 w-4" />
                    طباعة الإيصال
                  </Button>
                  <SharePdfButton
                    slipRef={receiptSlipRef}
                    filename={`send-remittance-${success.expressid || success.transactionId || "receipt"}`}
                  />
                </div>
              </div>

              {/* Printable slip — send remittance receipt */}
              <div className="print-area max-w-2xl mx-auto">
                <div ref={receiptSlipRef} className="print-slip rounded-xl border border-border/60 bg-card overflow-hidden shadow-sm">
                  {/* Boxed header: brand + network | logo */}
                  <div className="border-b-2 border-dashed border-border/40 bg-muted/30 px-4 py-3 flex items-center justify-between gap-4">
                    <div>
                      <p data-brand-component="receipt-header" className="text-base font-extrabold text-primary leading-tight"><BrandName /> — وكيل</p>
                      <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                        الشبكة: <span className="font-semibold text-foreground">{success.networkName || "—"}</span>
                      </p>
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <BrandLogo className="h-10 w-10 object-contain shrink-0" />
                  </div>

                  {/* Document body */}
                  <div className="p-4 space-y-3">
                    {/* Banner divider */}
                    <div className="flex items-center gap-2">
                      <div className="h-1 flex-1 bg-primary rounded-full" />
                      <span className="text-xs font-extrabold text-primary">إيصال إرسال حوالة</span>
                      <div className="h-1 flex-1 bg-primary rounded-full" />
                    </div>

                    {/* IDs (right, 2 rows) + Amount (left, compact) */}
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold text-muted-foreground">
                          رقم الحوالة:{" "}
                          <span className="text-sm font-extrabold font-mono text-foreground" dir="ltr">
                            {success.expressid || "—"}
                          </span>
                        </p>
                        <p className="text-[11px] font-bold text-muted-foreground">
                          رقم العملية:{" "}
                          <span className="text-sm font-extrabold font-mono text-foreground" dir="ltr">
                            {success.transactionId ? `#${success.transactionId}` : "—"}
                          </span>
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                          <Coins className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-[10px] font-bold text-primary leading-tight">المبلغ المُرسل</p>
                          <p className="whitespace-nowrap font-mono text-base font-extrabold text-foreground leading-tight" dir="ltr">
                            {success.amount?.toLocaleString()}{" "}
                            <span className="text-[10px] font-bold text-muted-foreground">{success.currency}</span>
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Content card: sender / receiver sections */}
                    <div className="rounded-lg border border-border/40 bg-muted/40 p-3">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="rounded-lg border border-border/40 bg-card p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-primary mb-1">
                            <User className="h-3.5 w-3.5" /> المرسل
                          </div>
                          <p className="text-sm font-semibold text-foreground">{success.senderName || "—"}</p>
                          <p className="text-xs font-mono font-semibold text-foreground mt-0.5" dir="ltr">
                            {success.senderMobile || "—"}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/40 bg-card p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-primary mb-1">
                            <User className="h-3.5 w-3.5" /> المستلم
                          </div>
                          <p className="text-sm font-semibold text-foreground">{success.receiverName || "—"}</p>
                          <p className="text-xs font-mono font-semibold text-foreground mt-0.5" dir="ltr">
                            {success.receiverMobile || "—"}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Document footer: agent + timestamp + proof */}
                  <div className="border-t-2 border-dashed border-border/40 bg-muted/20 px-4 py-2.5 text-[10px] text-muted-foreground">
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span>
                        تم الإرسال عبر الوكيل: <span className="font-semibold text-foreground">{agentName}</span>
                      </span>
                      <span className="font-mono font-semibold text-foreground whitespace-nowrap" dir="ltr">
                        {formatReceiptTimestamp(success.sentAt)}
                      </span>
                    </div>
                    <div className="mt-2 border-t border-border/40 pt-2 text-center">
                      <span className="font-medium text-muted-foreground">{success.simulated ? 'إيصال محاكاة فقط — لا يمثل عملية مالية فعلية' : 'هذا الإيصال سند إثبات لعملية الإرسال'}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <Card className="rounded-xl border border-border/60">
            <CardHeader className="pb-5 border-b border-border/40 bg-gradient-to-br from-primary/5 via-primary/[0.08] to-transparent">
              <div className="flex items-center gap-3">
                <div className="icon-container">
                  <ArrowRightLeft className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg">حوالة الى حساب</CardTitle>
                    <Badge variant="secondary" className="text-xs">إرسال</Badge>
                  </div>
                  <CardDescription>
                    حوالة مالية من خلال حساب الوكيل
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-5">
              <form onSubmit={handleSubmit} className="space-y-5">
                <fieldset disabled={sendUnresolved} className="space-y-5 disabled:opacity-70">
                {/* Parties Details */}
                <div className="form-section space-y-4">
                  <Label className="form-section-title">
                    <User className="h-4 w-4" />
                    بيانات الأطراف
                  </Label>
                  <div className="grid md:grid-cols-2 gap-4">
                    <div className="form-field">
                      <Label htmlFor="senderName" className="text-sm font-medium">اسم المرسل</Label>
                      <div className="input-icon-wrapper">
                        <User className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                        <Input
                          id="senderName"
                          placeholder="الاسم الرباعي على الأقل"
                          value={formData.senderName}
                          onChange={(e) => {
                            handleChange('senderName', e.target.value)
                            if (senderNameError) setSenderNameError("")
                          }}
                          onBlur={() => {
                            setSenderNameError(isValidName(formData.senderName) ? "" : NAME_ERR)
                          }}
                          required
                          aria-invalid={!!senderNameError}
                          aria-describedby={senderNameError ? "senderName-error" : undefined}
                          className={`pr-10 ${senderNameError ? "border-destructive" : ""}`}
                        />
                      </div>
                      {senderNameError && <p id="senderName-error" className="text-xs text-destructive">{senderNameError}</p>}
                    </div>
                    <div className="form-field">
                      <Label htmlFor="senderMobile" className="text-sm font-medium">جوال المرسل</Label>
                      <div className="input-icon-wrapper">
                        <Phone className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                        <Input
                          id="senderMobile"
                          type="tel"
                          inputMode="numeric"
                          dir="ltr"
                          placeholder="7xxxxxxxx"
                          maxLength={9}
                          pattern="7[12378][0-9]{7}"
                          value={formData.senderMobile}
                          onChange={(e) => {
                            handleChange('senderMobile', e.target.value.replace(/\D/g, '').slice(0, 9))
                            if (senderMobileError) setSenderMobileError("")
                          }}
                          onBlur={() => {
                            if (!formData.senderMobile) return
                            setSenderMobileError(isValidMobile(formData.senderMobile) ? "" : MOBILE_ERR)
                          }}
                          required
                          className={`pr-10 ${senderMobileError ? "border-destructive" : ""}`}
                        />
                      </div>
                      {senderMobileError && <p className="text-xs text-destructive">{senderMobileError}</p>}
                    </div>
                    <div className="form-field">
                      <Label htmlFor="receiverName" className="text-sm font-medium">اسم المستلم</Label>
                      <div className="input-icon-wrapper">
                        <User className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                        <Input
                          id="receiverName"
                          placeholder="الاسم الرباعي على الأقل"
                          value={formData.receiverName}
                          onChange={(e) => {
                            handleChange('receiverName', e.target.value)
                            if (receiverNameError) setReceiverNameError("")
                          }}
                          onBlur={() => {
                            setReceiverNameError(isValidName(formData.receiverName) ? "" : NAME_ERR)
                          }}
                          required
                          aria-invalid={!!receiverNameError}
                          aria-describedby={receiverNameError ? "receiverName-error" : undefined}
                          className={`pr-10 ${receiverNameError ? "border-destructive" : ""}`}
                        />
                      </div>
                      {receiverNameError && <p id="receiverName-error" className="text-xs text-destructive">{receiverNameError}</p>}
                    </div>
                    <div className="form-field">
                      <Label htmlFor="receiverMobile" className="text-sm font-medium">جوال المستلم</Label>
                      <div className="input-icon-wrapper">
                        <Phone className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                        <Input
                          id="receiverMobile"
                          type="tel"
                          inputMode="numeric"
                          dir="ltr"
                          placeholder="7xxxxxxxx"
                          maxLength={9}
                          pattern="7[12378][0-9]{7}"
                          value={formData.receiverMobile}
                          onChange={(e) => {
                            handleChange('receiverMobile', e.target.value.replace(/\D/g, '').slice(0, 9))
                            if (receiverMobileError) setReceiverMobileError("")
                          }}
                          onBlur={() => {
                            if (!formData.receiverMobile) return
                            setReceiverMobileError(isValidMobile(formData.receiverMobile) ? "" : MOBILE_ERR)
                          }}
                          required
                          className={`pr-10 ${receiverMobileError ? "border-destructive" : ""}`}
                        />
                      </div>
                      {receiverMobileError && <p className="text-xs text-destructive">{receiverMobileError}</p>}
                    </div>
                  </div>
                </div>

                {/* Remittance Details */}
                <div className="form-section space-y-4">
                  <Label className="form-section-title">
                    <Coins className="h-4 w-4" />
                    بيانات الحوالة
                  </Label>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="form-field">
                      <Label htmlFor="amount" className="text-sm font-medium">المبلغ</Label>
                      <div className="input-icon-wrapper">
                        <Coins className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                        <Input
                          id="amount"
                          type="number"
                          min="0"
                          step="0.01"
                          dir="ltr"
                          placeholder="0.00"
                          value={formData.amount}
                          onChange={(e) => handleChange('amount', e.target.value)}
                          required
                          className="pr-10 font-semibold"
                        />
                      </div>
                    </div>
                    <div className="form-field">
                      <Label htmlFor="currency" className="text-sm font-medium">العملة</Label>
                      <Select value={formData.currency} onValueChange={(v) => handleChange('currency', v)} required>
                        <SelectTrigger className="text-right [&>span]:text-right">
                          {isCurrenciesLoading ? (
                            <div className="flex items-center gap-2">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>جاري التحميل...</span>
                            </div>
                          ) : (
                            <SelectValue placeholder="اختر العملة" />
                          )}
                        </SelectTrigger>
                        <SelectContent>
                          {currencies.map((curr) => (
                            <SelectItem key={curr.id} value={String(curr.id)} className="text-right">
                              {curr.code} - {curr.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!isCurrenciesLoading && currencies.length === 0 && (
                        <p className="text-xs text-amber-600 mt-1">تعذر تحميل العملات. يرجى تحديث الصفحة.</p>
                      )}
                    </div>
                    <div className="form-field">
                      <Label htmlFor="distWallet" className="text-sm font-medium">تحويل عبر شبكة</Label>
                      <Select value={formData.distWallet} onValueChange={(v) => handleChange('distWallet', v)}>
                        <SelectTrigger className="text-right [&>span]:text-right">
                          {isDistWalletsLoading ? (
                            <div className="flex items-center gap-2">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>جاري التحميل...</span>
                            </div>
                          ) : (
                            <SelectValue placeholder="اختر الشبكة" />
                          )}
                        </SelectTrigger>
                        <SelectContent>
                          {distWallets.map((wallet) => (
                            <SelectItem key={wallet.key} value={wallet.key} className="text-right">
                              {wallet.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="form-field md:col-span-3">
                      <Label htmlFor="notes" className="text-sm font-medium">ملاحظات (اختياري)</Label>
                      <textarea
                        id="notes"
                        rows={2}
                        placeholder="غرض التحويل..."
                        value={formData.notes}
                        onChange={(e) => handleChange('notes', e.target.value)}
                        className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      />
                    </div>
                  </div>
                </div>

                {/* Summary — compact card above submit */}
                <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3">
                  <Label className="form-section-title">
                    <ArrowRightLeft className="h-4 w-4" />
                    ملخص الحوالة
                  </Label>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div>
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <User className="h-3 w-3" /> المرسل
                      </span>
                      <p className="text-sm font-medium mt-0.5">{formData.senderName || "—"}</p>
                      {formData.senderMobile && (
                        <p className="font-mono text-xs mt-0.5" dir="ltr">{formData.senderMobile}</p>
                      )}
                    </div>

                    <div>
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <User className="h-3 w-3" /> المستلم
                      </span>
                      <p className="text-sm font-medium mt-0.5">{formData.receiverName || "—"}</p>
                      {formData.receiverMobile && (
                        <p className="font-mono text-xs mt-0.5" dir="ltr">{formData.receiverMobile}</p>
                      )}
                    </div>

                    <div>
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <Coins className="h-3 w-3" /> المبلغ
                      </span>
                      <p className="text-base font-bold font-mono mt-0.5" dir="ltr">
                        {formData.amount
                          ? `${parseFloat(formData.amount).toLocaleString("en-US")} ${selectedCurrency?.code || ''}`
                          : "—"}
                      </p>
                    </div>
                  </div>

                  {formData.distWallet && (
                    <div className="flex items-center justify-between text-sm border-t border-border/40 pt-2">
                      <span className="text-xs text-muted-foreground">تحويل عبر</span>
                      <p className="text-sm font-medium">{selectedNetwork?.name || formData.distWallet}</p>
                    </div>
                  )}

                  {commissionResult && (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-50/50 p-3 space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">عمولة التحويل</span>
                        <span className="font-mono font-semibold">{commissionResult.totalCommission}</span>
                      </div>
                      <div className="flex justify-between border-t border-emerald-500/20 pt-2 text-sm">
                        <span className="font-semibold">المبلغ الإجمالي</span>
                        <span className="font-mono font-bold">{commissionResult.totalAmount} {selectedCurrency?.code}</span>
                      </div>
                    </div>
                  )}

                  {isFetchingCommission && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>جاري احتساب العمولة...</span>
                    </div>
                  )}
                </div>

                {/* Submit Button */}
                <Button
                  type="submit"
                  disabled={isLoading || isFetchingCommission}
                  className="w-full h-11 font-semibold"
                >
                  {(isLoading || isFetchingCommission) ? (
                    <div className="flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>{isFetchingCommission ? 'جاري احتساب العمولة...' : 'جاري التجهيز...'}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <ArrowRightLeft className="h-4 w-4" />
                      <span>إرسال الحوالة</span>
                    </div>
                  )}
                </Button>
                </fieldset>
              </form>
            </CardContent>
          </Card>
          )}
        </div>

      {/* Confirmation Dialog */}
      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              تأكيد إرسال الحوالة
            </DialogTitle>
            <DialogDescription>
              راجع بيانات الحوالة قبل الإرسال
            </DialogDescription>
          </DialogHeader>

          {confirmData && (
            <div className="space-y-3">
              <div className="space-y-3">
                <div className="rounded-lg border bg-muted/30 p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
                    <User className="h-3.5 w-3.5" /> المرسل
                  </div>
                  <div className="font-medium">{confirmData.senderName}</div>
                  <div className="font-mono text-xs" dir="ltr">{confirmData.senderMobile}</div>
                </div>
                <div className="rounded-lg border bg-muted/30 p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
                    <User className="h-3.5 w-3.5" /> المستلم
                  </div>
                  <div className="font-medium">{confirmData.receiverName}</div>
                  <div className="font-mono text-xs" dir="ltr">{confirmData.receiverMobile}</div>
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-4">
                <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground mb-1">
                  <Coins className="h-3.5 w-3.5" /> المبلغ
                </div>
                <div className="font-mono font-bold text-lg">{confirmData.amount} {confirmData.currencyCode}</div>
              </div>
              {confirmData.notes && (
                <div className="rounded-lg border bg-muted/30 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground mb-1">
                    <FileText className="h-3.5 w-3.5" /> ملاحظات
                  </div>
                  <div className="text-sm">{confirmData.notes}</div>
                </div>
              )}

              {confirmData.commission && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-50/50 p-4 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">عمولة الحوالة</span>
                    <span className="font-mono font-semibold">{confirmData.commission.totalCommission}</span>
                  </div>
                  <div className="flex justify-between border-t border-emerald-500/20 pt-2 text-sm">
                    <span className="font-semibold">المبلغ الإجمالي</span>
                    <span className="font-mono font-bold">{confirmData.commission.totalAmount} {confirmData.currencyCode}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <DialogClose asChild>
              <Button variant="outline" disabled={isLoading}>
                إلغاء
              </Button>
            </DialogClose>
            <Button
              onClick={handleConfirmSend}
              disabled={isLoading}
              className="bg-gradient-to-r from-primary to-emerald-600 hover:to-emerald-700"
            >
              {isLoading ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>جاري الإرسال...</span>
                </div>
              ) : (
                <span>تأكيد الإرسال</span>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
