const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')

function load(path) {
  const file = require.resolve(path)
  const compiled = new Module(file, module)
  compiled.require = require
  compiled._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, file)
  return compiled.exports
}
const { canAccessAgentRoute, readAgentPermissions } = load('../lib/agent-permissions.ts')
const { matchPolicy } = load('../lib/security.ts')

for (const allowSendRemittance of [false, true]) {
  for (const allowPayRemittance of [false, true]) {
    test(`dashboard send=${allowSendRemittance}, pay=${allowPayRemittance}`, () => {
      const permissions = readAgentPermissions({ allowSendRemittance, allowPayRemittance })
      assert.equal(canAccessAgentRoute('/dashboard/remittance', permissions), allowSendRemittance)
      assert.equal(canAccessAgentRoute('/dashboard/remittance-search', permissions), allowPayRemittance)
      assert.equal(canAccessAgentRoute('/dashboard/remittance/bulk', permissions), false)
      assert.equal(canAccessAgentRoute('/dashboard/remittance/bulk/anything', permissions), false)
      assert.equal(canAccessAgentRoute('/dashboard', permissions), true)
    })
  }
}
test('pay is not inherited from send or a truthy string in an old session', () => {
  assert.equal(canAccessAgentRoute('/dashboard/remittance-search', readAgentPermissions({ allowSendRemittance: true })), false)
  assert.equal(canAccessAgentRoute('/dashboard/remittance-search', readAgentPermissions({ allowPayRemittance: 'true' })), false)
})
test('the proxy no longer exposes bulk remittances', () => {
  assert.equal(matchPolicy(['agent', 'bulk-remittance']), null)
})
test('the live permissions endpoint is an authenticated GET route', () => {
  const policy = matchPolicy(['agent', 'permissions'])
  assert.equal(policy.auth, 'agent')
  assert.deepEqual(policy.methods, ['GET'])
})
test('manual archive permission is read explicitly and does not imply pay access', () => {
  assert.equal(readAgentPermissions({ allowManualIdentityArchive: true }).allowManualIdentityArchive, true)
  assert.equal(readAgentPermissions({ allowManualIdentityArchive: 'true' }).allowManualIdentityArchive, false)
  assert.equal(readAgentPermissions({}).allowManualIdentityArchive, false)
  assert.equal(canAccessAgentRoute('/dashboard/remittance-search', readAgentPermissions({ allowManualIdentityArchive: true })), false)
})
test('manual archive proxy exposes only authenticated, rate-limited JSON payout', () => {
  const policy = matchPolicy(['agent', 'remittance', 'manual-archive', 'pay'])
  assert.equal(policy.auth, 'agent')
  assert.deepEqual(policy.methods, ['POST'])
  assert.equal(policy.body, 'json')
  assert.equal(policy.sensitive, true)
  const search = matchPolicy(['agent', 'remittance', 'manual-archive', 'search'])
  assert.equal(search.auth, 'agent')
  assert.deepEqual(search.methods, ['POST'])
})
