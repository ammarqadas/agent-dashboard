const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const storage = new Map()
let failWrites = false
const sessionStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => { if (failWrites) throw Error('quota exceeded'); storage.set(key, value) },
  removeItem: key => storage.delete(key),
}
const source = fs.readFileSync(path.join(__dirname, '../lib/pending-remittance.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const context = { exports: {}, sessionStorage }
vm.runInNewContext(compiled, context)
const api = context.exports
const first = { key: 'first-original-key', snapshot: { amount: 150, receiverName: 'First receiver' }, startedAt: 123 }
const second = { key: 'second-original-key', snapshot: { amount: 200, receiverName: 'Second receiver' }, startedAt: 456 }
sessionStorage.setItem('agentUser', JSON.stringify({ id: 7 }))
api.savePendingRemittance('send', first)
assert.equal(api.saveArchivedSends([first]), true)
api.clearPendingRemittance('send')
api.savePendingRemittance('send', second)
assert.equal(api.loadPendingRemittance('send').key, second.key)
assert.equal(api.loadArchivedSends()[0].key, first.key)
assert.equal(api.saveArchivedSends([first, second]), true)
assert.equal(api.loadArchivedSends().length, 2)
sessionStorage.setItem('agentUser', JSON.stringify({ id: 8 }))
assert.equal(api.loadArchivedSends().length, 0)
sessionStorage.setItem('agentUser', JSON.stringify({ id: 7 }))
failWrites = true
assert.equal(api.saveArchivedSends([]), false)
assert.equal(api.loadArchivedSends().length, 2)
assert.equal(api.loadPendingRemittance('send').key, second.key)
failWrites = false
sessionStorage.setItem('pending-remittance:7:send:archived', '{invalid json')
assert.equal(api.loadArchivedSends().length, 0)
console.log('PASS: archived sends preserve original keys, coexist with new sends, remain agent-scoped, and survive write failures')
