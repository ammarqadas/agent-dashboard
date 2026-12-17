const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')

const file = require.resolve('../lib/api.ts')
const helper = new Module(file, module)
helper.paths = module.paths
helper.require = (name) => name === './identity' ? { linkedIdentityOnly: value => value } : require(name)
helper._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, file)
const { apiClient } = helper.exports

test('manual archive uses search then pay with ID metadata and no identity upload requests', async t => {
  const calls = []
  network(t, true, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body), key: options.headers.get('Idempotency-Key') })
    return new Response(JSON.stringify({ success: true, data: { txId: 42 } }), { headers: { 'Content-Type': 'application/json' } })
  })
   await apiClient.agentManualArchiveSearch('any-network', '00123')
   const result = await apiClient.agentManualArchivePay('any-network', { inputRemittanceId: '00123', searchToken: 'search-token',
     idNumber: '00123456', type: 'national', expiryDate: '2030-06-15' }, 'original-manual-key')
  assert.equal(result.success, true)
   assert.deepEqual(calls, [{ url: '/api/proxy/agent/remittance/manual-archive/search', key: null,
     body: { networkKey: 'any-network', inputRemittanceId: '00123' } },
     { url: '/api/proxy/agent/remittance/manual-archive/pay', key: 'original-manual-key',
     body: { networkKey: 'any-network', inputRemittanceId: '00123', searchToken: 'search-token',
       idNumber: '00123456', type: 'national', expiryDate: '2030-06-15', payoutMethod: 'cash' } }])
})
const payload = { senderName: 'Sender', senderMobile: '777123456', receiverName: 'Receiver',
  receiverMobile: '777654321', amount: 4000, currency: 'YER' }

function network(t, online, fetch) {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalFetch = globalThis.fetch
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: online } })
  globalThis.fetch = fetch
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
    globalThis.fetch = originalFetch
  })
}

test('offline send never calls fetch and explicitly reports no dispatch', async t => {
  let calls = 0
  network(t, false, async () => { calls++; throw new Error('Must not dispatch') })
  const result = await apiClient.agentRemittanceSend('unifiedNetwork', payload, 'same-send-key')
  assert.equal(calls, 0)
  assert.equal(result.success, false)
  assert.equal(result.code, 'OFFLINE')
  assert.equal(result.attemptDispatched, false)
})

test('a lost response after fetch is attempted stays uncertain', async t => {
  let calls = 0
  network(t, true, async () => { calls++; throw new TypeError('Failed to fetch') })
  const result = await apiClient.agentRemittanceSend('unifiedNetwork', payload, 'same-send-key')
  assert.equal(calls, 1)
  assert.equal(result.code, 'NETWORK_ERROR')
  assert.notEqual(result.attemptDispatched, false)
})

test('online send dispatches once using the original idempotency key', async t => {
  let calls = 0
  network(t, true, async (_url, options) => {
    calls++
    assert.equal(options.headers.get('Idempotency-Key'), 'same-send-key')
    return new Response(JSON.stringify({ success: true, data: { txId: 42 } }), {
      headers: { 'Content-Type': 'application/json' },
    })
  })
  const result = await apiClient.agentRemittanceSend('unifiedNetwork', payload, 'same-send-key')
  assert.equal(calls, 1)
  assert.equal(result.success, true)
})

test('permission refresh fetches current independent flags without caching a previous grant', async t => {
  let calls = 0
  network(t, true, async (url, options) => {
    assert.equal(url, '/api/proxy/agent/permissions')
    assert.equal(options.method, 'GET')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.credentials, 'same-origin')
    calls++
    return new Response(JSON.stringify({ success: true, user: { id: 7, allowSendRemittance: true, allowPayRemittance: calls === 1 } }), {
      headers: { 'Content-Type': 'application/json' },
    })
  })
  assert.equal((await apiClient.getAgentPermissions()).user.allowPayRemittance, true)
  const updated = await apiClient.getAgentPermissions()
  assert.equal(updated.user.allowSendRemittance, true)
  assert.equal(updated.user.allowPayRemittance, false)
  assert.equal(calls, 2)
})

test('server-managed verification uses the original key without client retry, money or quote fields', async t => {
  const calls = []
  network(t, true, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) })
    return new Response(JSON.stringify({ success: false, status: 'pending', retryAllowed: false }), {
      headers: { 'Content-Type': 'application/json' },
    })
  })
  await apiClient.agentRemittanceVerify('send', 'original-key')
  await apiClient.agentRemittanceVerify('send', 'original-key', true)
  assert.deepEqual(calls, [
    { url: '/api/proxy/agent/remittance/verify', body: { operation: 'send', idempotencyKey: 'original-key' } },
    { url: '/api/proxy/agent/remittance/verify', body: { operation: 'send', idempotencyKey: 'original-key' } },
  ])
})

test('same-key replay after a lost response preserves the exact body and returns the original operation', async t => {
  const requests = []
  const original = { ...payload, commission: 0.73, totalAmount: 4000.73, searchToken: 'original-quote' }
  network(t, true, async (url, options) => {
    requests.push({ url, key: options.headers.get('Idempotency-Key'), body: options.body })
    if (requests.length === 1) throw new TypeError('Lost response')
    const pending = requests.length === 2
    return new Response(JSON.stringify(pending
      ? { success: false, status: 'pending', code: 'PAYMENT_IN_PROGRESS', txId: 42 }
      : { success: true, idempotencyReplay: true, data: { txId: 42 } }), {
      status: pending ? 409 : 200, headers: { 'Content-Type': 'application/json' },
    })
  })
  assert.equal((await apiClient.agentRemittanceSend('bank-shmool', original, 'original-send-key')).code, 'NETWORK_ERROR')
  const pending = await apiClient.agentRemittanceSend('bank-shmool', original, 'original-send-key')
  assert.equal(pending.code, 'PAYMENT_IN_PROGRESS')
  assert.equal(pending.txId, 42)
  const completed = await apiClient.agentRemittanceSend('bank-shmool', original, 'original-send-key')
  assert.equal(completed.idempotencyReplay, true)
  assert.equal(completed.data.txId, 42)
  assert.deepEqual(requests[1], requests[0])
  assert.deepEqual(requests[2], requests[0])
  assert.deepEqual(JSON.parse(requests[0].body), { networkKey: 'bank-shmool', configType: 'send', ...original })
})
