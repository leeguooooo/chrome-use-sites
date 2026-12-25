import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createPage } from '../douyin-creator/fakedom.mjs'

const SRC = readFileSync(new URL('./cover-update.js', import.meta.url), 'utf8')
const FIXTURE = readFileSync(new URL('./fixtures/edit-thumbnail.html', import.meta.url), 'utf8')
const EDIT = 'https://studio.youtube.com/video/AAAAAAAAAAA/edit'
function storage(broken) {
  const data = {}
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { if (broken) throw Error('blocked'); data[k] = String(v) }, removeItem: (k) => { delete data[k] } }
}

function setup({ url = EDIT, shows = true, saves = true, session = storage() } = {}) {
  const p = createPage({ html: FIXTURE, url })
  const d = p.document
  p.window.sessionStorage = session
  const save = d.querySelector('#save'), preview = d.querySelector('ytcp-video-custom-still-editor .preview')
  const log = []
  const ui = { click: async (e) => { log.push('click ' + e.id); if (saves) save.setAttribute('aria-disabled', 'true') } }
  const cover = { name: 'cover.png', size: 10, elementRelayUpload: true, setOn: async (e) => {
    log.push('attach ' + e.id)
    if (!shows) return
    preview.removeAttribute('hidden')
    preview.querySelector('img').setAttribute('src', 'data:image/png;new')
    save.setAttribute('aria-disabled', 'false')
  } }
  const run = (extra) => new Function('window', 'document', 'return (' + SRC + ')')(p.window, d)({ id: 'AAAAAAAAAAA', ui, cover, budgetMs: 16000, ...extra })
  return { p, d, log, run, save, session }
}
const confirmed = async (f, extra) => f.run({ ...extra, confirm: (await f.run({})).confirm_token })

test('the first run changes nothing and asks for confirmation', async () => {
  const f = setup(), r = await f.run({})
  assert.equal(r.status, 'confirmation_required', JSON.stringify(r))
  assert.deepEqual([r.changed, r.title, r.custom_thumbnail, f.log], [false, 'Sample video', false, []])
})
test('a confirmed run attaches the image and saves once', async () => {
  const f = setup(), r = await confirmed(f)
  assert.equal(r.status, 'updated', JSON.stringify(r))
  assert.deepEqual(f.log, ['attach file-loader', 'click save'])
})
test('an unconfirmed save is not repeated', async () => {
  const f = setup({ saves: false }), r = await confirmed(f, { budgetMs: 14000 })
  assert.deepEqual([r.status, r.retryable], ['action_outcome_unknown', false])
  const again = setup({ session: f.session })
  assert.equal((await again.run({ confirm: 'x' })).status, 'action_outcome_unknown')
  assert.deepEqual(again.log, [])
})
test('an image Studio does not show is never saved', async () => {
  const f = setup({ shows: false }), r = await confirmed(f, { budgetMs: 3000 })
  assert.equal(r.status, 'cover_confirmation_required')
  assert.deepEqual(f.log, ['attach file-loader'])
})
test('other unsaved changes, a running test or a blocked upload stop first', async () => {
  const dirty = setup(); dirty.save.setAttribute('aria-disabled', 'false')
  const testing = setup(); testing.d.querySelector('ytcp-thumbnails-experiment-editor .preview').removeAttribute('hidden')
  const locked = setup(); locked.d.querySelector('#select-button').setAttribute('disabled', '')
  for (const [f, status] of [[dirty, 'unsaved_changes'], [testing, 'thumbnail_test_running'], [locked, 'custom_thumbnail_unavailable']]) {
    assert.equal((await f.run({})).status, status)
    assert.deepEqual(f.log, [])
  }
})
test('a token made for another title or file is stale', async () => {
  const token = (await setup().run({})).confirm_token
  const f = setup(); f.d.querySelector('#textbox').innerHTML = 'Another title'
  assert.equal((await f.run({ confirm: token })).status, 'stale_plan')
  assert.deepEqual(f.log, [])
})
test('another video is opened by id, never edited in place', async () => {
  const f = setup({ url: 'https://studio.youtube.com/video/BBBBBBBBBBB/edit' }), r = await f.run({ confirm: 'x' })
  assert.deepEqual([r.status, f.p.window.location.href, f.log], ['incomplete', EDIT, []])
})
test('bad arguments stop before the page is touched', async () => {
  for (const extra of [{ id: 'short' }, { cover: undefined }, { cover: { name: 'a.webp', setOn() {} } }, { 'cover-mode': 'keep' }, { ui: undefined }]) {
    assert.ok((await setup().run(extra)).error, JSON.stringify(extra))
  }
})
