/* @meta
{
  "name": "douyin-creator/cover-update",
  "description": "Change both covers (3:4 and 4:3) of one of your published Douyin works. The first run changes nothing: it reports the work, how many edits are used, and a confirm_token; the second run with --confirm submits once",
  "timeout": 300,
  "retryStatuses": [
    "incomplete"
  ],
  "domain": "creator.douyin.com",
  "args": {
    "id": {
      "required": true,
      "description": "Work id, as douyin-creator/works returns it"
    },
    "cover-portrait": {
      "type": "file",
      "required": false,
      "description": "JPG/PNG 3:4 portrait cover"
    },
    "cover-landscape": {
      "type": "file",
      "required": false,
      "description": "JPG/PNG 4:3 landscape cover"
    },
    "cover-mode": {
      "required": false,
      "description": "upload (default) | frame:<seconds>, which extracts the cover from --cover-video locally with FFmpeg and requires --cover-output"
    },
    "cover-video": {
      "required": false,
      "type": "file",
      "description": "Local source video for --cover-mode frame:<seconds>; read locally by the CLI, never uploaded"
    },
    "cover-output": {
      "required": false,
      "description": "New PNG path the extracted frame is kept at; existing files are never overwritten"
    },
    "allow-dark-cover": {
      "required": false,
      "description": "true accepts a reviewed near-black or nearly uniform frame; default false stops before the page is touched"
    },
    "confirm": {
      "required": false,
      "description": "The confirm_token returned by the first run. Without it nothing is changed: the run only reports the plan"
    }
  },
  "capabilities": [
    "dom"
  ],
  "world": "isolated",
  "readOnly": false,
  "example": "chrome-use site douyin-creator/cover-update --id 7000000000000000000 --cover-portrait ./portrait.png --cover-landscape ./landscape.png --until-done",
  "coverFrame": {
    "targets": [
      "cover-portrait",
      "cover-landscape"
    ]
  }
}
*/
async function(args) {
  args = args || {}
  const id = String(args.id == null ? '' : args.id).trim()
  if (!/^\d{10,25}$/.test(id)) return { error: '--id must be the numeric work id from douyin-creator/works', status: 'invalid_id' }
  const MARK = 'cover-update:' + id
  const W = window
  const D = document
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const deadline = Date.now() + Math.max(100, (Number(args.budgetMs) || 65000) - 1500)
  const left = () => deadline - Date.now()
  const waitFor = async (read, ms) => {
    const until = Math.min(deadline, Date.now() + ms)
    for (;;) {
      const v = read()
      if (v) return v
      if (Date.now() >= until) return null
      await sleep(90 + Math.floor(Math.random() * 90))
    }
  }
  const text = (e) => String((e && e.textContent) || '').replace(/\s+/g, ' ').trim()
  const shown = (e) => {
    if (!e || e.isConnected === false) return false
    for (let p = e; p && p.getAttribute; p = p.parentElement) {
      if (p.hasAttribute('hidden') || /display\s*:\s*none/.test(p.getAttribute('style') || '')) return false
    }
    return typeof e.getClientRects !== 'function' || e.getClientRects().length > 0
  }
  const all = (sel, root) => [...(root || D).querySelectorAll(sel)].filter(shown)
  const hash = async (value) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value))
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('').slice(0, 24)
  }
  // One save per plan: the mark is written before the save button is pressed,
  // so a rerun after a lost answer reports it instead of saving again.
  const store = {
    get() { try { return JSON.parse(W.sessionStorage.getItem(MARK) || 'null') } catch { return null } },
    set(v) { W.sessionStorage.setItem(MARK, JSON.stringify(v)) },
    clear() { try { W.sessionStorage.removeItem(MARK) } catch {} },
  }
  const mode = String(args['cover-mode'] || 'upload')
  if (mode !== 'upload') return { error: 'Unsupported cover-mode: ' + mode, status: 'cover_mode_unavailable', hint: 'Use upload, or frame:<seconds> on a CLI that extracts the frame.' }
  const files = [['portrait', '竖封面', args['cover-portrait'], 'vertical_coverCanvas_rawImage'], ['landscape', '横封面', args['cover-landscape'], 'horizontal_coverCanvas_rawImage']]
  for (const [name, , file] of files) {
    if (!file || typeof file.setOn !== 'function' || !/\.(png|jpe?g)$/i.test(String(file.name || ''))) {
      return { error: 'Both covers are required as JPG or PNG files; missing or invalid: --cover-' + name, status: 'invalid_cover' }
    }
    if (file.elementRelayUpload !== true) return { error: 'This needs a chrome-use that can upload to an element', status: 'unsupported_cli' }
  }
  if (!args.ui || typeof args.ui.click !== 'function') return { error: 'Trusted args.ui input is required', status: 'unsupported_cli' }

  // ---- the edit page of exactly this work ---------------------------------
  const onForm = () => /^\/creator-micro\/content\/post\/video\/?$/.test(String(W.location.pathname || '')) &&
    new URLSearchParams(String(W.location.search || '')).get('mid') === id
  const mark = store.get()
  if (!onForm()) {
    if (/login|passport/.test(String(W.location.href))) return { error: 'Not signed in to creator.douyin.com', status: 'login_required' }
    W.location.href = 'https://creator.douyin.com/creator-micro/content/post/video?mid=' + id + '&enter_from=edit_item'
    return { status: 'incomplete', id, changed: false, hint: 'Opening the edit page of this work; run the same command again (--until-done does).' }
  }
  const modal = () => all('.dy-creator-content-modal')[0] || null
  const slot = (label) => {
    const found = all('[class^="coverControl-"]').filter((e) => e.textContent.includes(label))
    return found.length === 1 ? found[0] : null
  }
  const preview = (label) => {
    const image = slot(label) && slot(label).querySelector('img')
    const src = image && image.getAttribute('src')
    return src && image.complete && image.naturalWidth > 0 ? src : null
  }
  const submitButton = () => {
    const found = all('button').filter((b) => text(b) === '提交修改')
    return found.length === 1 ? found[0] : null
  }
  const blocked = (b) => b.disabled || /(^|\s)disabled/.test(b.className || '')
  const notice = () => text(all('[class*="modify-tip"]')[0])
  if (!(await waitFor(() => submitButton() && notice() && preview('竖封面') && preview('横封面'), 20000))) {
    if (/扫码登录|验证码登录/.test(text(D.body).slice(0, 600))) return { error: 'Not signed in to creator.douyin.com', status: 'login_required' }
    return { error: 'The edit form of this work did not load with both covers', status: 'edit_form_unavailable', id, changed: false, notice: notice() || undefined, hint: 'Check that the work is yours and is a video. Works with one cover only are not supported.' }
  }

  // The page states the limit in words. Anything it says that is not one of
  // the known sentences counts as "not allowed", never as "no limit".
  const tip = notice()
  const counted = tip.match(/最多修改\s*(\d+)\s*次/)
  const usedMatch = tip.match(/已经使用\s*(\d+)\s*次/)
  const daily = /每天最多修改\s*1\s*次/.test(tip)
  const limit = daily ? null : counted ? Number(counted[1]) : null
  const used = daily ? null : usedMatch ? Number(usedMatch[1]) : counted ? 0 : null
  const edits = daily ? { rule: 'once_a_day' } : { limit, used, left: limit == null ? null : Math.max(0, limit - used) }
  const report = { id, edits, notice: tip }

  if (mark) {
    if (mark.used != null && used != null && used > mark.used) {
      store.clear()
      return { ok: true, status: 'updated', changed: true, verified: true, ...report, hint: 'The page now counts one more edit than before the submission.' }
    }
    if (Date.now() - mark.at < 15 * 60000) {
      return { ok: false, status: 'action_outcome_unknown', changed: 'unknown', retryable: false, ...report, hint: 'A cover change was already submitted from this tab and the page has not counted it. Look at the work before trying again; this command will not submit it twice for 15 minutes.' }
    }
    store.clear()
  }
  if (!daily && limit == null) return { ok: false, status: 'editing_not_allowed', changed: false, ...report, hint: 'The page does not say that this work can be edited.' }
  if (limit != null && used >= limit) return { ok: false, status: 'edit_limit_reached', changed: false, ...report }
  if (modal()) return { ok: false, status: 'cover_confirmation_required', changed: false, ...report, hint: 'A cover editor is already open. Finish or cancel it first.' }
  if (!blocked(submitButton())) return { ok: false, status: 'unsaved_changes', changed: false, ...report, hint: 'The form already has other changes, and submitting would send them too. Reload the page or submit them by hand first.' }

  // ---- plan ---------------------------------------------------------------
  // Signed image URLs change on every load; the path names the stored image.
  const stored = (src) => String(src).split('?')[0].replace(/^https?:\/\/[^/]+/, '')
  const token = await hash({ id, tip, covers: [stored(preview('竖封面')), stored(preview('横封面'))], files: files.map(([, , f]) => [f.name, f.size]) })
  if (String(args.confirm || '') !== token) {
    return {
      ok: false, status: args.confirm ? 'stale_plan' : 'confirmation_required', changed: false, ...report, confirm_token: token,
      covers: files.map(([name, , f]) => ({ ratio: name === 'portrait' ? '3:4' : '4:3', file: f.name })),
      warnings: ['Submitting uses up one of the edits Douyin allows for this work.', 'Douyin may review the work again after the change.'],
      hint: 'Nothing was changed. Ask the owner of the account, then run the same command with --confirm ' + token + '.' + (args.frameCover ? ' Pass the extracted image as both cover files instead of extracting it again.' : ''),
    }
  }

  // ---- covers: on this page each ratio has its own editor ------------------
  let stage = ''
  const replaced = []
  try {
    for (const [name, label, file, canvasId] of files) {
      stage = 'opening the ' + name + ' cover editor'
      const before = preview(label)
      const target = slot(label).querySelector('[class^="cover-"]')
      if (!target) throw new Error('the cover edit target is missing')
      await args.ui.click(target)
      const editor = await waitFor(modal, 12000)
      if (!editor) throw new Error('the editor did not open')
      const titles = [...editor.querySelectorAll('[class*="single-title-"]')].map(text)
      if (titles.length !== 1 || titles[0] !== '设置' + label) throw new Error('the editor opened for another cover: ' + titles.join(' / '))
      // The AI reference upload uses the same input classes; only the region
      // that starts with 上传封面 takes the cover.
      const regions = [...editor.querySelectorAll('[class^="container-"]')].filter((e) => text(e).startsWith('上传封面') && e.querySelectorAll('input.semi-upload-hidden-input[type=file]').length === 1)
      if (regions.length !== 1) throw new Error('the 上传封面 region is not unique')
      const input = regions[0].querySelector('input.semi-upload-hidden-input[type=file]')
      if (!/image\//.test(input.getAttribute('accept') || '')) throw new Error('the cover input does not take images')
      const drawn = () => {
        const canvas = editor.querySelector('#' + canvasId)
        try { const s = canvas && canvas.width && canvas.toDataURL(); return s && s !== 'data:,' ? s : null } catch { return null }
      }
      const old = await waitFor(drawn, 8000)
      if (!old) throw new Error('the cover canvas cannot be read')
      stage = 'uploading the ' + name + ' cover'
      await file.setOn(input)
      if (!(await waitFor(() => { const now = drawn(); return now && now !== old }, 20000))) throw new Error('the editor did not show the uploaded image')
      stage = 'finishing the ' + name + ' cover'
      const finish = [...editor.querySelectorAll('button')].filter((b) => shown(b) && !b.disabled && text(b) === '完成')
      if (finish.length !== 1) throw new Error('the 完成 button is not unique')
      await args.ui.click(finish[0])
      if (!(await waitFor(() => !modal() && preview(label) && preview(label) !== before, 20000))) throw new Error('the form does not show the new cover')
      replaced.push(name)
    }
    stage = 'checking the form before submitting'
    if (!onForm() || notice() !== tip) throw new Error('the page changed since the plan')
    if (!(await waitFor(() => submitButton() && !blocked(submitButton()), 8000))) throw new Error('提交修改 did not become available')
  } catch (error) {
    return { ok: false, status: 'cover_confirmation_required', changed: false, ...report, error: 'Stopped while ' + stage + ': ' + String((error && error.message) || error), replaced_on_form: replaced, hint: 'Nothing was submitted. Reload the edit page to drop what is on the form, then start again.' }
  }

  // ---- the single submission ----------------------------------------------
  if (left() < 12000) return { ok: false, status: 'cover_confirmation_required', changed: false, ...report, replaced_on_form: replaced, hint: 'The covers are on the form but there is no time left to submit safely. Reload the edit page and run again with a longer --timeout.' }
  try { store.set({ at: Date.now(), used }) } catch { return { ok: false, status: 'journal_unavailable', changed: false, ...report, hint: 'This tab cannot keep the note that prevents a second submission. Nothing was submitted.' } }
  const toasts = () => all('.semi-toast, [class*="semi-toast-content"]').map(text).filter(Boolean)
  const earlier = new Set(toasts())
  let clickError
  try { await args.ui.click(submitButton()) } catch (error) { clickError = String((error && error.message) || error) }
  const outcome = await waitFor(() => {
    const fresh = toasts().filter((t) => !earlier.has(t))
    if (fresh.some((t) => /修改成功/.test(t)) || /\/content\/manage|^\/manage/.test(String(W.location.pathname))) return { ok: true }
    const other = fresh.find((t) => !/正在提交/.test(t))
    return other ? { message: other } : null
  }, 30000)
  if (outcome && outcome.ok) {
    return { ok: true, status: 'submitted', changed: true, ...report, frame: args.frameCover, hint: 'Douyin accepted the change; it may review the work first. Run the same command again to see whether the page counts the edit.' }
  }
  return { ok: false, status: 'action_outcome_unknown', changed: 'unknown', retryable: false, ...report, message: outcome ? outcome.message : undefined, error: clickError, hint: 'The page did not confirm the change. Look at the work before trying again.' }
}
