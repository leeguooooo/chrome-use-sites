import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { openJournal } from './journal.mjs'
import { applyPlan, createPlan, reconcile } from './transaction.mjs'

const work = {platform: 'wechat-channels', id: '../9007199254740993123'}
const posix = {skip: process.platform === 'win32'}
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'journal-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  return dir
}

test('different processes and plans compete for one work, including after restart', posix, async t => {
  const root = await directory(t)
  const url = new URL('./journal.mjs', import.meta.url)
  const attempt = async digit => {
    const claim = {...work, planId:digit.repeat(64)}
    const script = `import {openJournal} from ${JSON.stringify(url.href)}
      console.log(await (await openJournal(process.argv[1])).claim(JSON.parse(process.argv[2])))`
    return (await promisify(execFile)(process.execPath,
      ['--input-type=module', '-e', script, root, JSON.stringify(claim)])).stdout.trim()
  }
  assert.deepEqual((await Promise.all(['1','2','3'].map(attempt))).sort(), ['false','false','true'])
  assert.equal(await attempt('4'), 'false')
  const [name] = await readdir(root)
  assert.match(name, /^[a-f0-9]{64}\.claim$/)
  await writeFile(join(root, name), '{')
  assert.equal(await attempt('5'), 'false')
  await assert.rejects((await openJournal(root)).read(work))
})

test('only the holder records once, restart can reconcile but cannot replay', posix, async t => {
  const root = await directory(t)
  const journal = await openJournal(root)
  const other = await openJournal(root)
  const files = [{ratios:['3:4'], type:'image/png', sha256:'a'.repeat(64)}]
  const base = {...work, revision:'a', coverFingerprint:'b'.repeat(64),
    restrictions:{confirmed:true, canEdit:true, remainingEdits:1}}
  const plan = createPlan(base, files)
  const expected = 'c'.repeat(64)
  const prepared = {...work, coverFingerprint:expected, fileFingerprints:[files[0].sha256], ratios:['3:4']}
  let count = 0
  const driver = {
    inspect: async () => {
      plan.snapshot.id = 'mutated'
      return base
    },
    prepare: async () => prepared,
    commit: async () => { count++; throw Error('response lost') }
  }
  const result = await applyPlan(plan, {confirmation:plan.planId, files, driver, journal})
  assert.equal(result.status, 'action_outcome_unknown')
  const receipt = await (await openJournal(root)).read(work)
  assert.deepEqual(receipt, result.receipt)
  assert.equal(reconcile(receipt, {...base, coverFingerprint:expected}).status, 'updated')
  await assert.rejects(other.record(receipt), /owned claim/)
  await assert.rejects(journal.record(receipt), {code:'EEXIST'})
  const next = createPlan(base, files)
  const retry = await applyPlan(next, {confirmation:next.planId, files, driver, journal:other})
  assert.equal(retry.status, 'reconciliation_required')
  assert.equal(count, 1)
})
