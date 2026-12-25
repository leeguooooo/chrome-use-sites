import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createPage } from './fakedom.mjs'

const SRC = readFileSync(new URL('./cover-ai.js', import.meta.url), 'utf8')
const FIXTURE = readFileSync(new URL('./fixtures/cover-ai.html', import.meta.url), 'utf8')

function setup({ generation = 'ok', url = 'https://creator.douyin.com/creator-micro/content/post/video?enter_from=publish_page', portraitChanges = true, draws = true } = {}) {
  const p = createPage({ html: FIXTURE, url }), d = p.document
  const modal = d.querySelector('.dy-creator-content-modal'), step = modal.querySelector('[class*="step-active-"]')
  const list = modal.querySelector('[class^="aiGenCoverListInnerList-"]'), gen = modal.querySelector('[class^="manual-"] button')
  const slots = d.querySelectorAll('[class^="coverControl-"]'), images = slots.map((s) => s.querySelector('img'))
  for (const i of images) { i.complete = true; i.naturalWidth = 720 }
  let stamp = 0
  for (const c of d.querySelectorAll('canvas')) { c.width = 1192; c.toDataURL = () => 'data:image/png;' + stamp }
  const activate = (card) => { for (const c of list.children) c.className = 'container-omCXDg'; card.className = 'container-omCXDg active-Qx1'; if (draws) stamp++ }
  const add = (html) => { const c = d.parse('<div class="container-omCXDg">' + html + '</div>')[0]; list.appendChild(c); return c }
  const say = (t) => p.body.appendChild(d.parse('<div class="semi-toast">' + t + '</div>')[0])
  const log = []
  const ui = { click: async (e) => {
    const label = e.textContent.trim()
    if (e.className.startsWith('cover-')) { log.push('open'); modal.setAttribute('style', ''); step.innerHTML = slots.indexOf(e.parentElement) ? '设置横封面' : '设置竖封面' }
    else if (label === '设置横封面') { log.push('landscape'); step.innerHTML = '设置横封面' }
    else if (label === '完成') { log.push('finish'); modal.setAttribute('style', 'display: none'); if (portraitChanges) images[0].setAttribute('src', 'blob:p'); images[1].setAttribute('src', 'blob:l') }
    else if (e === gen) {
      log.push('generate')
      if (generation === 'ok') { const c = add('<div class="container-ju_to1"></div>'); setTimeout(() => { c.innerHTML = '<div class="aiCover-zwk2AI" style="background-image: url(&quot;https://img.example/new?x=1&quot;)"></div>'; activate(c) }, 30) }
      else if (generation !== 'silent') say(generation)
    } else if (list.contains(e)) { log.push('pick'); activate(e) }
    else throw Error('unexpected click: ' + label)
  } }
  const run = (extra) => new Function('window', 'document', 'URLSearchParams', 'return (' + SRC + ')')(p.window, d, URLSearchParams)({ ui, budgetMs: 2500, ...extra })
  return { p, d, log, run, add, gen, modal, list }
}

test('the default run opens the editor and only lists candidates', async () => {
  const f = setup(); f.add('<div class="container-ju_to1"></div>')
  const r = await f.run({})
  assert.equal(r.status, 'candidates_for_review', JSON.stringify(r))
  assert.deepEqual([r.candidates.length, r.loading, r.generation_attempted, r.published], [1, 1, false, false])
  assert.deepEqual(f.log, ['open'])
})
test('one generation is requested and its candidate is only reported', async () => {
  const f = setup(), r = await f.run({ generate: 'true' })
  assert.equal(r.status, 'candidates_for_review', JSON.stringify(r))
  assert.deepEqual(r.candidates.map((c) => [c.source, c.on_canvas]), [['https://img.example/rec?x-expires=1', false], ['https://img.example/new?x=1', true]])
  assert.deepEqual(f.log, ['open', 'generate'])
})
test('a failure, the daily limit and silence choose nothing and are not retried', async () => {
  for (const [generation, status] of [['生成失败，请重试', 'ai_generation_failed'], ['单个作品生成已达上限，请明日再试。', 'ai_generation_limit'], ['silent', 'action_outcome_unknown']]) {
    const f = setup({ generation }), r = await f.run({ generate: true })
    assert.equal(r.status, status)
    assert.equal(r.candidates.some((c) => c.on_canvas), false)
    assert.deepEqual(f.log, ['open', 'generate'])
  }
})
test('a disabled button is not pressed', async () => {
  const f = setup(); f.gen.setAttribute('disabled', '')
  assert.equal((await f.run({ generate: true })).status, 'ai_generation_unavailable')
  assert.deepEqual(f.log, ['open'])
})
test('portrait, landscape, then finish changes both previews', async () => {
  const f = setup()
  for (const ratio of ['portrait', 'landscape']) {
    const seen = await f.run({ ratio })
    if (ratio === 'landscape') for (const c of f.list.children) c.className = 'container-omCXDg'
    const r = await f.run({ ratio, 'cover-index': 1, 'candidate-token': seen.candidate_token })
    assert.equal(r.status, 'candidate_selected', JSON.stringify(r))
  }
  const r = await f.run({ finish: 'true' })
  assert.deepEqual([r.status, r.published], ['covers_selected', false])
  assert.deepEqual(f.log, ['open', 'pick', 'landscape', 'pick', 'finish'])
})
test('a token from the other ratio or an older list selects nothing', async () => {
  const f = setup(), seen = await f.run({})
  assert.equal((await f.run({ ratio: 'landscape', 'cover-index': 1, 'candidate-token': seen.candidate_token })).status, 'stale_candidates')
  const g = setup(), old = await g.run({})
  g.add('<div class="aiCover-zwk2AI" style="background-image: url(&quot;https://img.example/late&quot;)"></div>')
  assert.equal((await g.run({ 'cover-index': 1, 'candidate-token': old.candidate_token })).status, 'stale_candidates')
  assert.ok(![...f.log, ...g.log].includes('pick'))
})
test('a candidate that never reaches the canvas is not selected', async () => {
  const f = setup({ draws: false }), seen = await f.run({}), r = await f.run({ 'cover-index': 1, 'candidate-token': seen.candidate_token })
  assert.equal(r.status, 'cover_confirmation_required')
  assert.equal(r.ok, undefined)
})
test('finish refuses the portrait step and reports a cover that did not change', async () => {
  const f = setup()
  assert.equal((await f.run({ finish: true })).status, 'cover_confirmation_required')
  await f.run({})
  assert.equal((await f.run({ finish: true })).status, 'cover_confirmation_required')
  assert.ok(!f.log.includes('finish'))
  const g = setup({ portraitChanges: false })
  await g.run({ ratio: 'landscape' })
  const r = await g.run({ finish: true })
  assert.deepEqual([r.status, r.unchanged, r.ok], ['cover_confirmation_required', ['portrait'], undefined])
})
test('existing works, mixed steps and bad arguments are refused before input', async () => {
  for (const q of ['?mid=7000000000000000001&enter_from=edit_item', '?enter_from=edit_item']) {
    const f = setup({ url: 'https://creator.douyin.com/creator-micro/content/post/video' + q })
    assert.equal((await f.run({ generate: true })).status, 'unsupported_page')
    assert.deepEqual(f.log, [])
  }
  for (const extra of [{ generate: true, 'cover-index': 1 }, { generate: true, finish: true }, { generate: 'yes' }, { ratio: 'square' }, { 'candidate-token': 'x' }, { ui: undefined }]) {
    const f = setup(), r = await f.run(extra)
    assert.ok(r.error, JSON.stringify(extra))
    assert.deepEqual(f.log, [])
  }
})
