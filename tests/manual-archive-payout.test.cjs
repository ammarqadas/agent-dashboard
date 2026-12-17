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
const { retainManualPayout, manualPayoutInputError } = load('../lib/manual-archive-payout.ts', { './pending-remittance': pending })
test('manual payout requires local selection, remittance number and a bounded archive reference', () => {
  assert.equal(manualPayoutInputError('local', '00123', 'FILE/42'), null)
  for (const input of [['', '00123', 'FILE/42'], ['local', ' ', 'FILE/42'], ['local', '00123', ''], ['local', '00123', 'x'.repeat(201)]])
    assert.equal(typeof manualPayoutInputError(...input), 'string')
})
test('manual payout retains recovery references across reload and fails before dispatch if storage fails', () => {
  const values = new Map([['agentUser', '{"id":15}']])
  let fail = false
  global.sessionStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => { if (fail) throw Error('quota'); values.set(key, value) }, removeItem: key => values.delete(key) }
  const snapshot = { identityEvidenceMode: 'manual_archive', networkKey: 'local', reference: '00123', archiveReference: 'FILE/42' }
  assert.equal(retainManualPayout('original-manual-key', snapshot), true)
  assert.deepEqual(pending.loadPendingRemittance('pay').snapshot, snapshot)
  assert.equal(pending.loadPendingRemittance('pay').key, 'original-manual-key')
  fail = true
  assert.equal(retainManualPayout('another-manual-key', snapshot), false)
  assert.equal(pending.loadPendingRemittance('pay').key, 'original-manual-key')
})
