import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createPage } from './fakedom.mjs'

const SRC = readFileSync(new URL('./cover-update.js', import.meta.url), 'utf8')
const FIXTURE = readFileSync(new URL('./fixtures/edit-video.html', import.meta.url), 'utf8')
const ID = '7000000000000000001'
const EDIT = 'https://creator.douyin.com/creator-micro/content/post/video?mid=' + ID + '&enter_from=edit_item'
function storage(broken) {
  const data = {}
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { if (broken) throw Error('blocked'); data[k] = String(v) }, removeItem: (k) => { delete data[k] } }
}

function setup({ url = EDIT, tip, submit = 'manage', wrongEditor = false, canvasChanges = true, previewChanges = true, session = storage() } = {}) {
  const p = createPage({ html: FIXTURE, url })
  const d = p.document
  p.window.sessionStorage = session
  const slots = d.querySelectorAll('[class^="coverControl-"]')
  const images = slots.map((s) => s.querySelector('img'))
  for (const i of images) { i.complete = true; i.naturalWidth = 720 }
  const modal = d.querySelector('.dy-creator-content-modal')
  const button = d.querySelector('[class*="confirm-btn-"]')
  if (tip != null) d.querySelector('[class^="modify-tip"]').innerHTML = tip
  let stamp = 0, open = 0
  for (const c of d.querySelectorAll('canvas')) { c.width = 1192; c.height = 682; c.toDataURL = () => 'data:image/png;' + c.id + stamp }
  const log = [], uploads = []
  const ui = { click: async (e) => {
    const label = e.textContent.trim()
    if (e.className.startsWith('cover-')) {
      open = slots.indexOf(e.parentElement)
      log.push('open ' + open)
      modal.setAttribute('style', '')
      modal.querySelector('[class^="single-title-"]').innerHTML = (open === 1) !== wrongEditor ? '设置横封面' : '设置竖封面'
    } else if (label === '完成') {
      log.push('finish ' + open)
      modal.setAttribute('style', 'display: none')
      if (previewChanges) images[open].setAttribute('src', 'blob:new-' + open)
      button.className = 'button-dhlUZE confirm-btn-o5qYAY primary-cECiOJ'
    } else if (label === '提交修改') {
      log.push('submit')
      if (submit === 'manage') p.window.location.pathname = '/creator-micro/content/manage'
      else if (submit !== 'silent') { const t = d.parse('<div class="semi-toast">' + submit + '</div>')[0]; p.body.appendChild(t) }
    } else throw Error('unexpected click: ' + label)
  } }
  const file = (name) => ({ name: name + '.png', size: 10, elementRelayUpload: true, setOn: async (e) => { uploads.push([name, e.parentElement.parentElement.className]); if (canvasChanges) stamp++ } })
  const args = { id: ID, ui, 'cover-portrait': file('p'), 'cover-landscape': file('l'), budgetMs: 14500 }
  const run = (extra) => new Function('window', 'document', 'return (' + SRC + ')')(p.window, d)({ ...args, ...extra })
  return { p, d, log, uploads, run, button, session, file }
}
const confirmed = async (f, extra) => f.run({ ...extra, confirm: (await f.run({})).confirm_token })

test('the first run changes nothing and reports the edits left', async () => {
  const f = setup(), r = await f.run({})
  assert.equal(r.status, 'confirmation_required', JSON.stringify(r))
  assert.equal(r.changed, false)
  assert.deepEqual(r.edits, { limit: 5, used: 1, left: 4 })
  assert.match(r.confirm_token, /^[a-f0-9]{24}$/)
  assert.deepEqual([f.log, f.uploads], [[], []])
})
test('a confirmed run replaces both covers and submits once', async () => {
  const f = setup(), r = await confirmed(f)
  assert.equal(r.status, 'submitted', JSON.stringify(r))
  assert.deepEqual(f.log, ['open 0', 'finish 0', 'open 1', 'finish 1', 'submit'])
  assert.deepEqual(f.uploads, [['p', 'container-XzaV9h upload-ZOJTUA'], ['l', 'container-XzaV9h upload-ZOJTUA']])
})
test('a rerun after the submission reads the edit count back and never submits again', async () => {
  const f = setup()
  await confirmed(f)
  const later = setup({ session: f.session, tip: '每个作品最多修改5次，目前已经使用2次修改机会，超过次数后不可继续修改。' }), r = await later.run({})
  assert.deepEqual([r.status, r.verified], ['updated', true])
  const g = setup({ submit: 'silent' })
  assert.equal((await confirmed(g)).status, 'action_outcome_unknown')
  const again = setup({ session: g.session }), s = await confirmed(again)
  assert.deepEqual([s.status, s.retryable], ['action_outcome_unknown', false])
  assert.deepEqual(again.log, [])
})
test('a token for other files, another edit count or another cover is stale', async () => {
  const token = (await setup().run({})).confirm_token
  const used = setup({ tip: '每个作品最多修改5次，目前已经使用2次修改机会，超过次数后不可继续修改。' })
  const cover = setup(); cover.d.querySelector('img').setAttribute('src', 'https://img.example/other?x-expires=1')
  const resized = setup()
  for (const [f, extra] of [[used, {}], [cover, {}], [resized, { 'cover-portrait': { ...resized.file('p'), elementRelayUpload: true, size: 11 } }]]) {
    assert.equal((await f.run({ ...extra, confirm: token })).status, 'stale_plan')
    assert.deepEqual(f.log, [])
  }
  const signed = setup(); signed.d.querySelector('img').setAttribute('src', 'https://img2.example/portrait-old?x-expires=2')
  assert.equal((await signed.run({})).confirm_token, token, 'a newly signed URL of the same image is the same plan')
})
test('no edits left, an unknown notice or other unsaved changes stop before any input', async () => {
  for (const [tip, status] of [['每个作品最多修改5次，目前已经使用5次修改机会，超过次数后不可继续修改。', 'edit_limit_reached'], ['该作品暂不支持修改', 'editing_not_allowed']]) {
    const f = setup({ tip }), r = await f.run({})
    assert.deepEqual([r.status, r.notice, f.log], [status, tip, []])
  }
  const f = setup(); f.button.className = 'button-dhlUZE confirm-btn-o5qYAY'
  assert.equal((await f.run({})).status, 'unsaved_changes')
})
test('the other two limit sentences of the page are understood', async () => {
  assert.deepEqual((await setup({ tip: '每个作品最多修改5次，超过次数后不可继续修改' }).run({})).edits, { limit: 5, used: 0, left: 5 })
  assert.deepEqual((await setup({ tip: '每天最多修改1次，发布超过30天不可修改' }).run({})).edits, { rule: 'once_a_day' })
})
test('another work is opened by id, never edited in place', async () => {
  const f = setup({ url: EDIT.replace(ID, '7000000000000000002') }), r = await f.run({ confirm: 'x' })
  assert.equal(r.status, 'incomplete')
  assert.equal(f.p.window.location.href, EDIT)
  assert.deepEqual(f.log, [])
})
test('a wrong editor, an unchanged canvas or an unchanged preview never submits', async () => {
  for (const o of [{ wrongEditor: true }, { canvasChanges: false }, { previewChanges: false }]) {
    const f = setup(o), r = await confirmed(f, { budgetMs: 3000 })
    assert.equal(r.status, 'cover_confirmation_required', JSON.stringify(r))
    assert.equal(r.changed, false)
    assert.ok(!f.log.includes('submit'))
  }
})
test('a message other than success is reported as unknown', async () => {
  const f = setup({ submit: '操作频繁，请稍后再试' }), r = await confirmed(f)
  assert.deepEqual([r.status, r.message], ['action_outcome_unknown', '操作频繁，请稍后再试'])
})
test('without a place for the submit note nothing is submitted', async () => {
  const f = setup({ session: storage(true) })
  assert.equal((await confirmed(f)).status, 'journal_unavailable')
  assert.ok(!f.log.includes('submit'))
})
test('bad arguments stop before the page is touched', async () => {
  for (const extra of [{ id: 'abc' }, { 'cover-landscape': undefined }, { 'cover-portrait': { name: 'a.mp4', setOn() {} } }, { 'cover-mode': 'ai' }, { ui: undefined }]) {
    const f = setup(), r = await f.run(extra)
    assert.ok(r.error, JSON.stringify(extra))
    assert.deepEqual(f.log, [])
  }
})
