import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createPage } from '../douyin-creator/fakedom.mjs'

const source = readFileSync(new URL('./video-publish.js', import.meta.url), 'utf8')
const fixture = readFileSync(new URL('./fixtures/video-form.html', import.meta.url), 'utf8')
const FORM = 'https://creator.xiaohongshu.com/publish/publish?from=menu_left&target=video'

function setup({ url = FORM, html = fixture, coverChanges = true, result = 'success', label = '发布', focusable = true, keepsTitle = true, lostPresses = 0 } = {}) {
  const p = createPage({ html, url })
  const d = p.document
  const q = (s) => d.querySelector(s)
  const log = []
  const store = new Map()
  p.window.sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) }
  p.window.navigator = { platform: 'MacIntel' }
  const listeners = {}
  d.addEventListener = (t, fn) => { (listeners[t] ||= new Set()).add(fn) }
  d.removeEventListener = (t, fn) => { listeners[t]?.delete(fn) }
  const show = (e, on) => e.setAttribute('style', on ? '' : 'display: none')
  const host = q('xhs-publish-btn')
  const ui = {
    async click(e) {
      const what = e.textContent.trim()
      log.push('click ' + (e.className || e.tagName) + (what ? ' ' + what : ''))
      if (e.classList.contains('cover-edit-entry')) show(q('.cover-modal'), true)
      else if (what === '完成') {
        show(q('.cover-modal'), false)
        if (coverChanges) q('.cover .default').setAttribute('style', 'background-image: url("blob:chosen")')
      } else if (e.classList.contains('permission-card-select')) show(q('.d-options'), true)
      else if (e.classList.contains('custom-option')) { q('.permission-card-select').innerHTML = what; show(q('.d-options'), false) }
      else if (e.classList.contains('item')) {
        const name = e.querySelector('.name').textContent.replace(/^#/, '')
        const editor = q('.ProseMirror')
        editor.innerHTML = ''
        for (const n of d.parse(editor.saved + '<a class="tiptap-topic" data-topic="{}">#' + name + '<span>[话题]#</span></a>')) editor.appendChild(n)
        editor.saved = null
        show(q('#creator-editor-topic-container'), false)
      }
    },
    async hover() { log.push('hover') },
    async scroll() { log.push('scroll') },
    async type(e, s) { log.push('type ' + s); if (keepsTitle) e.value = s },
    async typeHere(s) {
      log.push('typeHere ' + s)
      const editor = q('.ProseMirror')
      const inner = () => editor.childNodes.map((n) => (n.tagName ? '<a class="tiptap-topic">' + n.textContent + '</a>' : n.textContent)).join('')
      if (s.startsWith('#')) {
        editor.saved = inner()
        const box = q('#creator-editor-topic-container')
        box.innerHTML = '<div class="item"><span class="name">' + s + '同好</span></div><div class="item"><span class="name">' + s + '</span>' + (s === '#新词' ? '新建话题' : '9万人浏览') + '</div>'
        show(box, true)
      } else editor.appendChild(d.parse(s)[0])
    },
    async press(k) {
      log.push('press ' + k)
      if (k === 'Enter' && d.activeElement === host) {
        if (lostPresses-- > 0) return
        for (const fn of listeners.publish || []) fn({ type: 'publish', target: host })
        if (result === 'success') p.window.location.pathname = '/publish/success'
        else if (result !== 'silent') p.body.appendChild(d.parse('<div class="d-toast">' + result + '</div>')[0])
      }
    },
  }
  // The real button is inside a closed shadow root, which the page keeps as _sr.
  const button = { disabled: false, textContent: label, focus() { if (focusable) { host._sr.activeElement = button; d.activeElement = host } } }
  if (host) host._sr = { activeElement: null, querySelectorAll: (s) => (s === 'button.bg-red' ? [button] : []) }
  const page = async (fn, ...rest) => new Function('document', 'return (' + fn + ')')(d)(...rest)
  const uploads = []
  const file = (name) => ({
    name, size: 10, elementRelayUpload: true,
    async setOn(e) {
      uploads.push([name, e.getAttribute('accept')])
      if (/image/.test(e.getAttribute('accept'))) e.parentElement.innerHTML = '<img class="uploaded-thumbnail-img" src="blob:thumb">'
      else p.body.innerHTML = fixture
    },
  })
  const run = (args) => new Function('window', 'document', 'return (' + source + ')')(p.window, d)({ title: '测试标题', ui, page, budgetMs: 60000, ...args })
  return { p, d, q, log, run, file, uploads, button, store, listeners }
}
const pressedPublish = (f) => f.log.includes('press Enter') && f.d.activeElement === f.q('xhs-publish-btn')

test('without a cover decision it fills the form and stops', async () => {
  const f = setup()
  const r = await f.run({ description: '第一段\n第二段' })
  assert.equal(r.status, 'cover_selection_required', JSON.stringify(r))
  assert.equal(r.ok, false)
  assert.equal(f.q('input').value !== undefined, true)
  assert.ok(!pressedPublish(f))
})

test('uploads the cover, confirms the changed preview and presses only 发布', async () => {
  const f = setup()
  const r = await f.run({ video: f.file('clip.mp4'), cover: f.file('cover.png'), description: '你好', visibility: 'private' })
  assert.equal(r.status, 'published', JSON.stringify(r))
  assert.equal(r.cover, 'uploaded')
  assert.equal(r.visibility, '仅自己可见')
  assert.deepEqual(f.uploads, [['cover.png', 'image/png, image/jpeg, image/*']])
  assert.ok(pressedPublish(f))
  assert.ok(!f.log.some((l) => /xhs-publish-btn/i.test(l)), 'the element itself is never clicked: 暂存离开 sits beside 发布')
  const again = await f.run({ video: f.file('clip.mp4'), 'cover-mode': 'keep' })
  assert.equal(again.status, 'already_published')
})

test('a cover that did not change on the form is never published', async () => {
  const f = setup({ coverChanges: false })
  const r = await f.run({ cover: f.file('cover.png'), budgetMs: 15000 })
  assert.equal(r.status, 'stopped')
  assert.match(r.error, /could not be confirmed/)
  assert.ok(!pressedPublish(f))
})

test('the remembered PK封面 switch stops the run and is not pressed', async () => {
  const f = setup()
  f.q('.d-switch input').checked = true
  const r = await f.run({ 'cover-mode': 'keep' })
  assert.equal(r.status, 'pk_cover_on')
  assert.ok(!f.log.some((l) => /switch/.test(l)))
  assert.ok(!pressedPublish(f))
})

test('topics are picked by exact name and new ones are reported', async () => {
  const f = setup()
  const r = await f.run({ description: '正文', topics: '#效率,新词', 'cover-mode': 'keep', submit: 'false' })
  assert.equal(r.status, 'filled', JSON.stringify(r))
  assert.deepEqual(r.topics, ['效率', '新词'])
  assert.deepEqual(r.new_topics, ['新词'])
  assert.equal(r.published, false)
  assert.ok(!pressedPublish(f))
})

test('a fresh page gets the video; another video already on the form is left alone', async () => {
  const f = setup({ html: '<input class="upload-input" type="file" accept=".mp4,.mov">' })
  const r = await f.run({ video: f.file('clip.mp4') })
  assert.equal(r.status, 'cover_selection_required', JSON.stringify(r))
  assert.deepEqual(f.uploads, [['clip.mp4', '.mp4,.mov']])
  const g = setup()
  assert.equal((await g.run({ video: g.file('other.mp4') })).status, 'another_video_on_form')
  assert.deepEqual(g.uploads, [])
})

test('an unfinished or failed upload is not published', async () => {
  const f = setup({ html: fixture.replace('检测为高清视频', '上传中 40%') })
  const r = await f.run({ 'cover-mode': 'keep', budgetMs: 3000 })
  assert.equal(r.status, 'uploading')
  assert.equal(r.upload_percent, 40)
  const g = setup({ html: fixture.replace('检测为高清视频', '上传失败') })
  assert.match((await g.run({ 'cover-mode': 'keep' })).error, /upload failed/)
  assert.ok(!pressedPublish(f) && !pressedPublish(g))
})

test('a scheduled, unfocused or missing 发布 button is not pressed', async () => {
  for (const options of [{ label: '定时发布' }, { focusable: false }]) {
    const f = setup(options)
    const r = await f.run({ 'cover-mode': 'keep' })
    assert.equal(r.status, 'stopped', JSON.stringify(options))
    assert.ok(!f.log.includes('press Enter'))
  }
})

test('a refusal can be corrected; an unclear outcome is never repeated', async () => {
  const f = setup({ result: '标题超过字数限制' })
  assert.equal((await f.run({ 'cover-mode': 'keep' })).status, 'refused')
  assert.equal(f.store.get('video-form-sent'), 'null')
  const g = setup({ result: '网络错误，请稍后重试' })
  const r = await g.run({ 'cover-mode': 'keep' })
  assert.equal(r.status, 'publish_unconfirmed')
  assert.match(r.page_says, /网络错误/)
  assert.equal((await g.run({ 'cover-mode': 'keep' })).status, 'publish_clicked')
  assert.equal(g.log.filter((l) => l === 'press Enter').length, 1)
})

test('a lost key press is retried once, and never reported as published', async () => {
  const f = setup({ lostPresses: 1 })
  assert.equal((await f.run({ 'cover-mode': 'keep' })).status, 'published')
  assert.equal(f.log.filter((l) => l === 'press Enter').length, 2)
  assert.equal(f.listeners.publish.size + f.listeners.save.size, 0)
  const g = setup({ lostPresses: 9 })
  const r = await g.run({ 'cover-mode': 'keep' })
  assert.equal(r.status, 'stopped')
  assert.match(r.error, /nothing was sent/)
  assert.equal(g.log.filter((l) => l === 'press Enter').length, 2)
  assert.equal(g.store.get('video-form-sent'), 'null')
})

test('bad arguments and unsupported modes stop before the page is touched', async () => {
  const untouchable = new Proxy({}, { get() { throw Error('page must not be touched') } })
  const run = new Function('window', 'document', 'return (' + source + ')')(untouchable, untouchable)
  const image = { name: 'c.png', elementRelayUpload: true, setOn() {} }
  const cases = [
    [{}, /title/], [{ title: '字'.repeat(21) }, /20/], [{ title: 't', description: '#a' }, /--description/],
    [{ title: 't', topics: 'a b' }, /space or symbol/], [{ title: 't', visibility: 'all' }, /visibility/],
    [{ title: 't', 'cover-mode': 'ai' }, /cover-mode/], [{ title: 't', 'cover-mode': 'keep', cover: image }, /ignore the file/],
    [{ title: 't', 'cover-mode': 'upload' }, /needs --cover/], [{ title: 't', cover: { ...image, name: 'c.webp' } }, /JPG or PNG/],
    [{ title: 't', cover: { name: 'c.png', setOn() {} } }, /upgrade/], [{ title: 't' }, /Trusted input/],
  ]
  for (const [args, error] of cases) assert.match((await run(args)).error, error)
})

test('existing notes and drafts are refused', async () => {
  for (const url of [FORM + '&noteId=0123', 'https://creator.xiaohongshu.com/publish/update?id=1']) {
    const f = setup({ url })
    assert.equal((await f.run({ video: f.file('clip.mp4'), 'cover-mode': 'keep' })).status, 'unsupported_page')
    assert.deepEqual(f.log, [])
  }
})
