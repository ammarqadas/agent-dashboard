const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')
function load(path, dependencies = {}) {
  const file = require.resolve(path), helper = new Module(file, module)
  helper.require = name => dependencies[name] || require(name)
  helper._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file)
  return helper.exports
}
const pending = load('../lib/pending-remittance.ts')
const dates = load('../lib/identity-date.ts')
const { payoutRecoverySnapshot, manualPayoutInputError } = load('../lib/manual-archive-payout.ts', { './identity-date': dates })
test('manual payout requires ID number, document type and a valid unexpired date', () => {
  assert.equal(manualPayoutInputError('00123456', 'national', '15-06-2030'), null)
  for (const input of [['', 'national', '15-06-2030'], ['00123', 'other', '15-06-2030'], ['00123', 'passport', ''], ['00123', 'national', '31-02-2030'], ['00123', 'national', '01-01-2020']])
    assert.equal(typeof manualPayoutInputError(...input), 'string')
})
test('recovery projection preserves the original remittance without storing ID metadata or search tokens', () => {
  const values = new Map([['agentUser', '{"id":15}']])
  let fail = false
  global.sessionStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => { if (fail) throw Error('quota'); values.set(key, value) }, removeItem: key => values.delete(key) }
  const snapshot = payoutRecoverySnapshot({ reference: '00123', networkKey: 'any-network', searchToken: 'bearer-token',
    idNumber: '00123456', type: 'national', expiryDate: '2030-06-15', manualIdentityArchive: { document: { number: '00123456' } } }, 'cash', true)
  pending.savePendingRemittance('pay', { key: 'original-manual-key', startedAt: Date.now(), snapshot })
  const saved = pending.loadPendingRemittance('pay').snapshot
  assert.equal(saved.identityEvidenceMode, 'manual_archive')
  assert.equal(saved.reference, '00123')
  for (const key of ['idNumber', 'type', 'expiryDate', 'manualIdentityArchive']) assert.equal(key in saved, false)
  assert.equal(saved.searchToken, '')
  assert.equal(pending.loadPendingRemittance('pay').key, 'original-manual-key')
  fail = true
  pending.savePendingRemittance('pay', { key: 'another-manual-key', startedAt: Date.now(), snapshot })
  assert.equal(pending.loadPendingRemittance('pay').key, 'original-manual-key')
})
