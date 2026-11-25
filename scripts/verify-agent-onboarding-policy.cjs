const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const filename = path.join(__dirname,'../lib/security.ts')
const compiled = ts.transpileModule(fs.readFileSync(filename,'utf8'),{ compilerOptions: { target: ts.ScriptTarget.ES2020,module: ts.ModuleKind.CommonJS } }).outputText
const mod = new Module(filename,module); mod.filename = filename; mod.paths = module.paths; mod._compile(compiled,filename)
const { matchPolicy,validateQuery,isIdentityUploadPath } = mod.exports
const id = '11111111-1111-4111-8111-111111111111'
const routes = [
  [`agent/wallet-registrations/${id}`,'GET'],
  [`agent/wallet-registrations/${id}/otp/send`,'POST','json'],
  [`agent/wallet-registrations/${id}/otp/verify`,'POST','json'],
  [`agent/wallet-registrations/${id}/personal-data`,'PATCH','json'],
  [`agent/wallet-registrations/${id}/identity`,'POST','multipart'],
  [`agent/wallet-registrations/${id}/complete`,'POST','json'],
  ['agent/wallets/102/otp/send','POST','json'],
  ['agent/wallets/102/otp/verify','POST','json'],
]
for (const [route,method,body] of routes) {
  const policy = matchPolicy(route.split('/'))
  assert.ok(policy,route)
  assert.equal(policy.auth,'agent',route)
  assert.deepEqual(policy.methods,[method],route)
  if (body) { assert.equal(policy.body,body,route); assert.equal(policy.sensitive,true,route) }
  assert.equal(validateQuery(policy,new URLSearchParams('walletId=999')),false,route)
}
assert.equal(matchPolicy(['agent','wallet-registrations',id,'otp','bypass']),null)
assert.equal(matchPolicy(['agent','wallet-registrations',id,'password']),null)
assert.equal(isIdentityUploadPath(`agent/wallet-registrations/${id}/identity`),true)
assert.equal(isIdentityUploadPath('agent/wallets/102/identity'),true)
assert.equal(isIdentityUploadPath('agent/remittance/identity/upload'),true)
assert.equal(isIdentityUploadPath(`agent/wallet-registrations/${id}/otp/verify`),false)
console.log('Agent onboarding proxy: authenticated exact routes, methods/body types, sensitive OTP/upload handling and query restrictions passed')
