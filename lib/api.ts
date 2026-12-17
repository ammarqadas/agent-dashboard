// All API calls go through the same-origin Next.js proxy (/api/proxy).
// The browser never holds credentials: the session lives in an HttpOnly
// cookie managed by the server; this client only handles the CSRF token.

import { linkedIdentityOnly } from './identity'
import type { LinkedIdentity } from './identity'

const API_BASE_URL = '/api/proxy'
const REQUEST_TIMEOUT_MS = 30_000
// Send allows the proxy to finish its longer upstream wait before the browser times out.
const SEND_TIMEOUT_MS = Number(process.env.NEXT_PUBLIC_SEND_TIMEOUT_MS ?? 95_000)
const EXECUTE_TIMEOUT_MS = 80_000
// Identity upload validates and re-encodes two images upstream; give it
// more headroom than the default request window.
const IDENTITY_UPLOAD_TIMEOUT_MS = 95_000
const CSRF_COOKIE = 'agent_csrf'
const CSRF_HEADER = 'X-CSRF-Token'

type ApiRequestInit = RequestInit & {
  redirectOnUnauthorized?: boolean
  timeoutMs?: number
}

export interface ApiResponse<T = any> {
  success: boolean
  message?: string
  data?: T
  [key: string]: any
}
export type AgentWalletRegistration = {
  id: string; name?: string; mobile: string; mobileMasked: string; mobileVerified: boolean
  documentType?: 'national' | 'passport'; documentNumberMasked?: string; documentNumber?: string; expiresAt?: string; proofExpiresAt?: string
  resendAfter: number; nextStep: 'verify_mobile' | 'personal_data' | 'identity' | 'complete' | 'completed'; canComplete: boolean
  personalData?: { fullName?: string; address?: string; gender?: string; dateOfBirth?: string; attributes?: Record<string,string> }
  documentMatch?: string
  document?: { id?: string; status?: 'pending' | 'verified' | 'rejected' | 'superseded'; holderFullName?: string; version?: number; issueDate?: string; expiryDate?: string; issuePlace?: string; frontSaved?: boolean; backSaved?: boolean } | null
  missingProfileFields?: string[]; documentIssues?: string[]; nameMismatch?: boolean; documentExpired?: boolean
  wallet?: { id: number; name: string; mobile: string; active: boolean }
}

export interface AgentCommissionGroup {
  key: string
  type: 'collecting' | 'paying'
  mode: 'payable' | 'tracking'
  currencyCode: string
  agentAccountId: number
  accountCode?: string
  total: string
  legs: number
  oldestAt: string
  eligibleAt: string
  threshold?: string
  remainingAmount: string | null
  eligible: boolean
  eligibilityReason: string
}

export interface AgentCommissionSummary {
  groups: AgentCommissionGroup[]
  maximumWaitDays: number
  automatic: {
    enabled: boolean
    dryRun: boolean
    collecting: boolean
    paying: boolean
    nextRunAt: string
    timezone: string
  }
}

export interface AgentCommissionPreview {
  id: string
  status: string
  expiresAt: string
  total: string
  legs: number
  type: 'collecting' | 'paying'
  currencyCode: string
  destination: { id: number; name: string; code: string }
}

export interface AgentCommissionSettlement {
  batchId: string
  status: 'completed'
  amount: string
  legsCount: number
  currencyCode: string
  transactionId: number
}

export type WalletIdentitySaveResult = {
  walletId: string
  identityLink: { identityRef: string; documentRef?: string; schemaVersion?: number; identityVersion?: number }
  identity: LinkedIdentity
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

const readCsrfToken = (): string | null => {
  if (typeof document === 'undefined') return null
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

// Migration hygiene: remove credentials previously kept in localStorage.
const clearLegacyStorage = () => {
  if (typeof window === 'undefined') return
  localStorage.removeItem('agentToken')
  localStorage.removeItem('isAuthenticated')
  localStorage.removeItem('agentUser')
}

let redirectingToLogin = false
const redirectToLogin = () => {
  if (typeof window === 'undefined' || redirectingToLogin) return
  redirectingToLogin = true
  window.location.replace('/')
}

const encodeId = (id: string | number): string => encodeURIComponent(String(id))

class ApiClient {
  private async request<T>(
    endpoint: string,
    options: ApiRequestInit = {}
  ): Promise<ApiResponse<T>> {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`
    // Defense-in-depth: reject traversal and absolute-URL injection.
    if (cleanEndpoint.includes('..') || /^[a-z][a-z0-9+.-]*:/i.test(cleanEndpoint)) {
      return { success: false, message: 'Invalid request endpoint.' }
    }
    const url = `${API_BASE_URL}${cleanEndpoint}`

    const {
      redirectOnUnauthorized = true,
      timeoutMs = REQUEST_TIMEOUT_MS,
      ...requestOptions
    } = options
    const method = (requestOptions.method || 'GET').toUpperCase()
    // A preflight offline rejection has not called fetch. Do not confuse it
    // with a network failure after dispatch, whose financial outcome is unknown.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, code: 'OFFLINE', attemptDispatched: false,
        message: 'لا يوجد اتصال بالإنترنت. لم يُرسل الطلب؛ تحقق من الاتصال ثم حاول مجدداً.' }
    }
    const headers = new Headers(requestOptions.headers)
    const isFormData =
      typeof FormData !== 'undefined' && requestOptions.body instanceof FormData
    if (!isFormData && requestOptions.body != null && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }
    if (UNSAFE_METHODS.has(method)) {
      const csrf = readCsrfToken()
      if (csrf) headers.set(CSRF_HEADER, csrf)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const externalSignal = requestOptions.signal
    const onExternalAbort = () => controller.abort()
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort()
      else externalSignal.addEventListener('abort', onExternalAbort)
    }

    try {
      const response = await fetch(url, {
        ...requestOptions,
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      })

      // 401: session expired/invalid → clear state and redirect once.
      if (response.status === 401 && redirectOnUnauthorized) {
        clearLegacyStorage()
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          redirectToLogin()
        }
        return { success: false, message: 'انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.' }
      }
      // 403: permission denied — keep the session, surface the message only.
      if (response.status === 403) {
        const data = await response.json().catch(() => ({}))
        return { ...data, success: false, httpStatus: 403, message: data?.message || 'ليس لديك صلاحية للقيام بهذا الإجراء.' }
      }
      if (response.status === 413) {
        return { success: false, message: 'حجم البيانات المرسلة كبير جداً.' }
      }
      if (response.status === 429) {
        const data = await response.json().catch(() => ({}))
        const retryAfter = Number(response.headers.get('retry-after') || data?.retryAfterSeconds || 0)
        return {
          ...data,
          success: false,
          message: data?.message || 'عدد كبير من المحاولات. يرجى المحاولة لاحقاً.',
          ...(retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
        }
      }

      const contentType = response.headers.get('content-type') || ''
      let data: any = {}
      if (response.status !== 204 && response.status !== 304) {
        if (contentType.includes('application/json')) {
          data = await response.json().catch(() => ({}))
        } else {
          await response.text().catch(() => '')
        }
      }

      if (!response.ok) {
        return {
          ...data,
          success: false,
          message: data?.message || `HTTP error! status: ${response.status}`,
          httpStatus: response.status,
        }
      }

      return { success: true, ...data }
    } catch {
      // Never expose raw exception details (may contain internal URLs).
      return controller.signal.aborted
        ? {
            success: false,
            code: 'CLIENT_TIMEOUT',
            message: 'انتهت مهلة انتظار الخادم. قد تكون العملية ما زالت قيد التنفيذ.',
          }
        : { success: false, code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم. تحقق من نتيجة العملية قبل إعادة تنفيذها.' }
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }
  }

  // ---- Session management (server-managed HttpOnly cookie) ----

  async getSession(): Promise<{ authenticated: boolean; expiresAt?: number }> {
    if (typeof window === 'undefined') return { authenticated: false }
    try {
      const res = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!res.ok) return { authenticated: false }
      return await res.json()
    } catch {
      return { authenticated: false }
    }
  }

  async logout() {
    if (typeof window !== 'undefined') {
      try {
        const csrf = readCsrfToken()
        await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: csrf ? { [CSRF_HEADER]: csrf } : undefined,
        })
      } catch {
        // Ignore — local state is cleared regardless.
      }
      sessionStorage.removeItem('agentUser')
      clearLegacyStorage()
    }
    return { success: true as const }
  }

  // ---- Agent authentication ----

  async getAgentPermissions() {
    return this.request('/agent/permissions', { redirectOnUnauthorized: false })
  }

  async agentLogin(email: string, password: string) {
    const response = await this.request<{ user?: any }>('/agent/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })

    // The HttpOnly session cookie is set by the server. Only non-sensitive
    // display info is kept locally.
    if (response.success && typeof window !== 'undefined') {
      const user = response.user || response.data
      if (user) {
        try {
          sessionStorage.setItem('agentUser', JSON.stringify(user))
        } catch {
          // Non-fatal: display name falls back to default.
        }
      }
      clearLegacyStorage()
    }

    return response
  }

  // Change the logged-in agent's password
  async changePassword(data: { currentPassword: string; newPassword: string }) {
    return this.request('/agent/change-password', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  }

  // Create wallet (agent)
  async createWallet(data: { name: string; mobile: string; documentType: 'national' | 'passport'; documentNumber: string; address?: string }, idempotencyKey: string) {
    return this.request('/agent/create-wallet', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(data),
    })
  }

  // Wallet search by mobile
  async searchWalletByMobile(mobile: string) {
    return this.request(`/agent/wallet-search?mobile=${encodeURIComponent(mobile)}`)
  }

  // Wallet details — restricted custom endpoint (scrubbed, no credential fields)
  async getWallet(id: string | number, depth: number = 2, signal?: AbortSignal) {
    const d = Math.min(5, Math.max(0, Math.floor(Number(depth) || 0)))
    return this.request(`/agent/wallets/${encodeId(id)}?depth=${d}`, { signal })
  }

  async startPayoutWalletRegistration(transactionId: number) {
    return this.request(`/agent/remittance/${encodeId(transactionId)}/wallet-registration`, { method: 'POST', body: '{}' })
  }
  async getWalletRegistration(id: string) {
    return this.request(`/agent/wallet-registrations/${encodeId(id)}`)
  }
  async walletRegistrationOtp(id: string,action: 'send' | 'verify',otp?: string) {
    return this.request(`/agent/wallet-registrations/${encodeId(id)}/otp/${action}`,{ method: 'POST',body: JSON.stringify(action === 'verify' ? { otp } : {}) })
  }
  async existingWalletOtp(id: string,action: 'send' | 'verify',otp?: string) {
    return this.request(`/agent/wallets/${encodeId(id)}/otp/${action}`,{ method: 'POST',body: JSON.stringify(action === 'verify' ? { otp } : {}) })
  }
  async saveRegistrationPersonal(id: string,data: { fullName: string; address: string; gender: string; dateOfBirth: string }) {
    return this.request(`/agent/wallet-registrations/${encodeId(id)}/personal-data`,{ method: 'PATCH',body: JSON.stringify(data) })
  }
  async saveRegistrationIdentity(id: string,fields: Record<string,string>,files: { front?: File | null; back?: File | null }) {
    const form = new FormData()
    for (const [key,value] of Object.entries(fields)) if (value) form.set(key,value)
    if (files.front) form.set('idImageFront',files.front)
    if (files.back) form.set('idImageBack',files.back)
    return this.request(`/agent/wallet-registrations/${encodeId(id)}/identity`,{ method: 'POST',body: form,timeoutMs: IDENTITY_UPLOAD_TIMEOUT_MS })
  }
  async completeWalletRegistration(id: string) {
    return this.request(`/agent/wallet-registrations/${encodeId(id)}/complete`,{ method: 'POST',headers: { 'Idempotency-Key': id },body: '{}' })
  }

  // Identity records are referenced by wallet.identityLink.identityRef.
  async getLinkedIdentity(identityRef: string | number, signal?: AbortSignal) {
    const response = await this.request<LinkedIdentity>(`/agent/identities/${encodeId(identityRef)}`, { signal })
    const identity = response.data || response.identity as LinkedIdentity | undefined
    if (!response.success || !identity) return response
    const linked = linkedIdentityOnly(identity)
    return { ...response, data: linked, identity: linked }
  }

  async saveWalletIdentity(walletId: string | number, fields: Record<string, string>, files: {
    front?: File | null; back?: File | null
  }) {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    if (files.front) form.set('idImageFront', files.front)
    if (files.back) form.set('idImageBack', files.back)
    const response = await this.request<WalletIdentitySaveResult>(`/agent/wallets/${encodeId(walletId)}/identity`, {
      method: 'POST', body: form, timeoutMs: IDENTITY_UPLOAD_TIMEOUT_MS,
    })
    if (!response.success || !response.data) return response
    return { ...response, data: { ...response.data, identity: linkedIdentityOnly({
      ...response.data.identity, documentRef: response.data.identityLink.documentRef ?? null,
    }) } }
  }

  // Activate/deactivate wallet — restricted endpoint, body is exactly {active}
  async updateWallet(id: string | number, data: { active: boolean }) {
    return this.request(`/agent/wallets/${encodeId(id)}/activate`, {
      method: 'POST',
      body: JSON.stringify(data),
    })
  }

  // Deposit to wallet
  async depositToWallet(
    mobile: string,
    amount: number,
    currency: string | number,
    notes?: string,
    quote?: { commission: number; totalAmount: number; searchToken: string }
  ) {
    return this.request('/action/execute-generic', {
      method: 'POST',
      body: JSON.stringify({
        actionKey: 'agent_deposit',
        payload: {
          mobile,
          amount,
          currency,
          notes,
          ...(quote
            ? {
                commission: quote.commission,
                totalAmount: quote.totalAmount,
                searchToken: quote.searchToken,
              }
            : {}),
        },
      }),
    })
  }

  // Deposit pre-submit: wallet lookup confirmation + server commission quote
  async agentDepositPresubmit(payload: {
    mobile: string
    amount: number
    currency: string | number
  }) {
    return this.request('/presubmit/execute', {
      method: 'POST',
      body: JSON.stringify({
        actionKey: 'agent_deposit',
        payload,
      }),
    })
  }

  // Shared bank-transfer action; sourceAccount is an account code resolved in the authenticated context.
  async bankDepositPresubmit(payload: { sourceAccount: string; bankAccount: string; amount: number }) {
    return this.request<Record<string, any>>('/presubmit/execute', {
      method: 'POST',
      body: JSON.stringify({
        actionKey: 'SHMOOL_BANK_TRANSFER',
        presubmitKey: 'shmool-bank-transfer-presubmit',
        payload,
      }),
    })
  }

  async bankDeposit(payload: { sourceAccount: string; bankAccount: string; amount: number; searchToken?: string }, idempotencyKey: string) {
    return this.request<Record<string, any>>('/action/execute-generic', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ actionKey: 'SHMOOL_BANK_TRANSFER', payload }),
      timeoutMs: EXECUTE_TIMEOUT_MS,
    })
  }

  // Cashout codes
  async searchCashoutCode(code: string) {
    return this.request(`/cashout-codes/search?code=${encodeURIComponent(code)}`)
  }

  async payCashoutCodeGeneric(code: string, notes?: string) {
    return this.request('/action/execute-generic', {
      method: 'POST',
      body: JSON.stringify({
        actionKey: 'agent_cashout_code_pay',
        code,
        notes,
      }),
    })
  }

  async createCashoutCodeGeneric(data: { mobile: string; amount: number; currency: string | number }) {
    return this.request('/action/execute-generic', {
      method: 'POST',
      body: JSON.stringify({
        actionKey: 'agent_cashout_code_create',
        mobile: data.mobile,
        amount: data.amount,
        currency: data.currency,
      }),
    })
  }

  async listCashoutCodes(status?: string, page = 1, limit = 50) {
    const params = new URLSearchParams()
    if (status) params.append('status', status)
    params.append('page', page.toString())
    params.append('limit', limit.toString())
    const endpoint = `/cashout-codes/agent-list?${params.toString()}`
    // Use agent-list endpoint for agents (authenticated as users collection)
    return this.request(endpoint)
  }

  // Agent Bulk Deposit
  async agentBulkDeposit(deposits: { mobile: string; amount: number; currency: string | number; notes?: string }[]) {
    return this.request('/agent/deposit', {
      method: 'POST',
      body: JSON.stringify({ deposits }),
    })
  }

  // Search Remittance — POST /agent/remittance/search
  async agentRemittanceSearch(networkKey: string, remittanceId: string) {
    return this.request('/agent/remittance/search', {
      method: 'POST',
      body: JSON.stringify({ networkKey, inputRemittanceId: remittanceId }),
    })
  }

  // Commission (preSubmit) — POST /api/presubmit/execute
  async agentRemittanceCommission(data: {
    amount: number
    networkKey: string
    currencyCode: string
  }) {
    return this.request('/presubmit/execute', {
      method: 'POST',
      body: JSON.stringify({ configType: 'preSubmit', ...data }),
    })
  }

  // Send Remittance — POST /api/agent/action/execute-generic
  // Keep the original key. Timeout recovery uses agentRemittanceVerify, not send.
  async agentRemittanceSend(
    networkKey: string,
    payload: {
      senderName: string
      senderMobile: string
      receiverName: string
      receiverMobile: string
      amount: number
      currency: string | number
      notes?: string
      commission?: number
      totalAmount?: number
      searchToken?: string
    },
    idempotencyKey: string
  ) {
    return this.request('/agent/action/execute-generic', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ networkKey, configType: 'send', ...payload }),
      timeoutMs: SEND_TIMEOUT_MS,
    })
  }

  // Identity upload — POST /agent/remittance/identity/upload (multipart/form-data)
  // One request carries identity metadata + front/back images.
  // The backend stores images internally and returns only a payout
  // authorization token — storage URLs never reach the browser.
  async agentRemittanceIdentityUpload(args: {
    searchToken: string
    type: 'national' | 'passport'
    idNumber: string
    issueDate?: string
    expiryDate: string
    issuePlace?: string
    front?: File | null
    back?: File | null
    /** Explicit candidate selection for ambiguous matches (attach-to-selected). */
    identityId?: string | number
    documentId?: string
    documentVersion?: number
  }) {
    const fd = new FormData()
    fd.set('searchToken', args.searchToken)
    fd.set('type', args.type)
    fd.set('idNumber', args.idNumber)
    if (args.issueDate) fd.set('issueDate', args.issueDate)
    fd.set('expiryDate', args.expiryDate)
    if (args.issuePlace) fd.set('issuePlace', args.issuePlace)
    if (args.identityId != null && String(args.identityId) !== '') {
      fd.set('identityId', String(args.identityId))
    }
    if (args.documentId) fd.set('documentId',args.documentId)
    if (args.documentVersion !== undefined) fd.set('documentVersion',String(args.documentVersion))
    if (args.front) fd.set('front', args.front)
    if (args.back) fd.set('back', args.back)

    // IMPORTANT: don't set Content-Type; browser will set multipart boundary
    // Completion re-encodes both images server-side, so allow a longer window.
    return this.request('/agent/remittance/identity/upload', {
      method: 'POST',
      body: fd,
      headers: {}, // avoid JSON content-type
      timeoutMs: IDENTITY_UPLOAD_TIMEOUT_MS,
    })
  }

  async agentRemittanceIdentityLookup(searchToken: string, type: 'national' | 'passport', idNumber: string,
    confirmation?: { documentId: string; documentVersion: number }) {
    const form = new FormData()
    for (const [key,value] of Object.entries({ searchToken,type,idNumber,lookupOnly: 'true' })) form.set(key,value)
    if (confirmation) {
      form.set('documentId',confirmation.documentId)
      form.set('documentVersion',String(confirmation.documentVersion))
    }
    return this.request('/agent/remittance/identity/upload',{ method: 'POST', body: form, headers: {}, redirectOnUnauthorized: false })
  }

  async agentManualArchiveSearch(networkKey: string, remittanceId: string) {
    return this.request('/agent/remittance/manual-archive/search', {
      method: 'POST', body: JSON.stringify({ networkKey, inputRemittanceId: remittanceId }),
    })
  }

  // Identity confirmation — POST /agent/remittance/identity/confirm
  // The agent reads the receiver's full ID number off their physical card; the
  // backend compares it against the on-file document(s) and — on a match —
  // binds the payout to that identity and returns a single-use token.
  async agentRemittanceIdentityConfirm(searchToken: string, idNumber: string, documentId?: string) {
    return this.request<{
      identityAuthorizationToken: string
      identityId: string
      documentId: string
      documentVersion?: number
      nextAction: 'pay'
    }>(
      '/agent/remittance/identity/confirm',
      {
        method: 'POST',
        body: JSON.stringify({ searchToken, idNumber, ...(documentId ? { documentId } : {}) }),
        redirectOnUnauthorized: false,
      },
    )
  }

  // Pay Remittance — POST /agent/action/execute-generic (JSON, no images)
  // Requires an Idempotency-Key. The authorization token is consumed on the
  // initial attempt; recovery uses agentRemittanceVerify without that token.
  async agentRemittancePay(
    networkKey: string,
    payload: {
      searchToken: string
      inputRemittanceId: string
      identityAuthorizationToken: string
      identityId: string
      payoutMethod?: 'cash' | 'wallet'
    },
    idempotencyKey: string
  ) {
    return this.request('/agent/action/execute-generic', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ networkKey, configType: 'pay', ...payload }),
      timeoutMs: EXECUTE_TIMEOUT_MS,
    })
  }

  // Recovery decisions belong to the backend; clients submit only original identity.
  async agentManualArchivePay(networkKey: string, payload: { searchToken: string; inputRemittanceId: string;
    idNumber: string; type: 'national' | 'passport'; expiryDate: string }, idempotencyKey: string) {
    return this.request<Record<string, any>>('/agent/remittance/manual-archive/pay', {
      method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ networkKey, ...payload, payoutMethod: 'cash' }),
      timeoutMs: EXECUTE_TIMEOUT_MS,
    })
  }

  async agentRemittanceVerify(operation: 'send' | 'pay', idempotencyKey: string) {
    return this.request<Record<string, any>>('/agent/remittance/verify', {
      method: 'POST',
      body: JSON.stringify({ operation, idempotencyKey }),
      redirectOnUnauthorized: false,
      timeoutMs: SEND_TIMEOUT_MS,
    })
  }

  async agentRecipientWallet(searchToken: string) {
    return this.request('/agent/remittance/recipient-wallet', {
      method: 'POST', body: JSON.stringify({ searchToken }),
    })
  }

  // Transactions
  async getTransactions(filters?: {
    page?: number
    limit?: number
    sort?: string
    currencyId?: string | number
    from?: string
    to?: string
    operation?: string
  }) {
    const params = new URLSearchParams()
    if (filters?.page) params.append('page', String(filters.page))
    if (filters?.limit) params.append('limit', String(filters.limit))
    if (filters?.sort) params.append('sort', filters.sort)
    if (filters?.currencyId != null && String(filters.currencyId) !== '')
      params.append('currencyId', String(filters.currencyId))
    if (filters?.from) params.append('from', filters.from)
    if (filters?.to) params.append('to', filters.to)
    if (filters?.operation) params.append('operation', filters.operation)
    const qs = params.toString()
    return this.request(`/agent/transactions${qs ? `?${qs}` : ''}`)
  }

  // Agent account — restricted endpoint (only the agent's own accounts)
  async getAgentAccount() {
    return this.request('/agent/accounts')
  }

  async getAgentCommissions() {
    return this.request<AgentCommissionSummary>('/agent/commissions')
  }

  // Get currencies
  async getCurrencies() {
    return this.request('/currencies')
  }

  // Get distribution wallets (system wallets for transfer network)
  async getDistWallets() {
    const response = await this.request('/agent/dist-wallets')
    if (response.success && response.networks && !response.docs) {
      response.docs = response.networks
    }
    return response
  }

}

export const apiClient = new ApiClient()
