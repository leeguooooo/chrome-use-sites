/* @meta
{
  "name": "xiaohongshu-creator/video-publish",
  "description": "Upload a local video (--video), fill in the form, set the cover and publish (发布) in Xiaohongshu's creator center. One command with --until-done. Never publishes with a cover you did not choose, and never touches an existing note",
  "timeout": 900,
  "domain": "creator.xiaohongshu.com",
  "args": {
    "video": {"required": false, "type": "file", "input": "input.upload-input[type=file]", "description": "Local video file to upload. Use with --until-done so the run waits for the upload. Omit it to continue a form that already holds a video"},
    "title": {"required": true, "description": "标题, at most 20 characters (Latin letters and digits count as half)"},
    "description": {"required": false, "description": "正文, at most 1000 characters. Newlines start new paragraphs. No # here: topics go in --topics"},
    "topics": {"required": false, "description": "Comma-separated 话题, at most 10, without #. Each is picked from the suggestion list by exact name; one that does not exist yet is created by Xiaohongshu and listed in new_topics"},
    "visibility": {"required": false, "description": "public (default, 公开可见) | private (仅自己可见) | friends (仅互关好友可见)"},
    "cover": {"required": false, "type": "file", "description": "JPG/PNG cover, uploaded in the 设置封面 dialog as the main cover"},
    "cover-mode": {"required": false, "description": "review (default without --cover) fills the form and stops for a cover decision; upload (default with --cover); keep explicitly accepts the cover now on the form, which is the first frame unless you changed it; frame:<seconds> extracts that frame with local FFmpeg and needs --cover-video and --cover-output"},
    "cover-video": {"required": false, "type": "file", "description": "Local source video for --cover-mode frame:<seconds>; extracted locally by the CLI, never attached by this argument"},
    "cover-output": {"required": false, "description": "New PNG path retained for frame review; existing files are never overwritten"},
    "allow-dark-cover": {"required": false, "description": "true explicitly accepts a reviewed near-black or nearly uniform frame; default false stops before browser interaction"},
    "submit": {"required": false, "description": "false = fill the form, set the cover and stop before 发布, to check it first (default true)"}
  },
  "capabilities": ["dom"],
  "world": "isolated",
  "readOnly": false,
  "example": "chrome-use site xiaohongshu-creator/video-publish --video ./clip.mp4 --until-done --title \"Hello\" --description @desc.txt --topics \"效率工具,开源\" --cover ./cover.png --submit false",
  "coverFrame": {"targets": ["cover"]}
}
*/

async function(args) {
  args = args || {}
  const W = window
  const D = document
  // Every wait draws on this budget; a run short on time stops at a safe point
  // with status "incomplete" and the same command continues where it left off.
  const START = Date.now()
  const BUDGET_MS = args.budgetMs > 0 ? Math.max(500, args.budgetMs - 2000) : 7000
  const left = () => BUDGET_MS - (Date.now() - START)
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const pause = (lo, hi) => sleep(lo + Math.floor(Math.random() * (hi - lo + 1)))
  const clean = (s) => String(s == null ? '' : s).replace(/[\u{200b}\u{feff}]/gu, '').replace(/\s+/g, ' ').trim()
  const squash = (s) => clean(s).replace(/\s+/g, '')
  const text = (el) => clean(el && el.textContent)
  const all = (sel, root) => Array.from((root || D).querySelectorAll(sel))
  const chars = (s) => Array.from(String(s || '')).length
  const visible = (el) => {
    if (!el || el.isConnected === false) return false
    for (let p = el; p; p = p.parentElement) if (/display\s*:\s*none/.test(p.getAttribute('style') || '')) return false
    return typeof el.getClientRects !== 'function' || el.getClientRects().length > 0
  }
  const waitFor = async (read, ms) => {
    const until = Date.now() + Math.max(0, Math.min(ms, left()))
    for (;;) {
      const v = read()
      if (v) return v
      if (Date.now() >= until) return null
      await pause(90, 190)
    }
  }

  // ---- argument checks (before touching the page) ---------------------------
  const title = String(args.title == null ? '' : args.title).trim()
  if (!title) return { error: 'Missing argument: title' }
  const titleLength = Math.ceil(Array.from(title).reduce((n, c) => n + (c.codePointAt(0) < 128 ? 0.5 : 1), 0))
  if (titleLength > 20) return { error: 'Title counts as ' + titleLength + ' characters; Xiaohongshu allows 20', hint: 'Shorten --title.' }
  const description = String(args.description == null ? '' : args.description).replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  if (chars(description) > 1000) return { error: 'Description is ' + chars(description) + ' characters; Xiaohongshu allows 1000' }
  if (/[#＃]/.test(description)) return { error: 'A # in --description opens the topic picker while typing', hint: 'Move topics to --topics "a,b".' }
  const topics = []
  for (const t of String(args.topics || '').split(/[,，]/)) {
    const n = clean(t).replace(/^[#＃]+|[#＃]+$/g, '')
    if (n && topics.indexOf(n) === -1) topics.push(n)
  }
  if (topics.length > 10) return { error: topics.length + ' topics; at most 10' }
  const badTopic = topics.find((t) => /[\s`~!@#$%^&*()+=|{}':;\[\]<>/?！￥…—【】；："'。，、？（）.,-]/.test(t))
  if (badTopic) return { error: 'Topic "' + badTopic + '" has a space or symbol Xiaohongshu refuses' }
  const VISIBILITY = { public: '公开可见', private: '仅自己可见', friends: '仅互关好友可见' }
  const visKey = String(args.visibility || 'public').trim().toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(VISIBILITY, visKey)) return { error: 'Unknown visibility: ' + args.visibility, hint: 'Use public, private or friends.' }
  const submit = !/^(0|false|no|n|off)$/i.test(String(args.submit == null ? '' : args.submit).trim())
  const cover = args.cover || null
  const coverMode = String(args['cover-mode'] || (cover ? 'upload' : 'review')).trim()
  if (!['review', 'upload', 'keep'].includes(coverMode)) {
    return { error: 'Unsupported cover-mode: ' + coverMode, status: 'cover_mode_unavailable', hint: 'Use review, upload with --cover, keep, or frame:<seconds> with --cover-video and --cover-output.' }
  }
  if (cover && coverMode !== 'upload') return { error: '--cover needs cover-mode upload; ' + coverMode + ' would ignore the file', status: 'cover_mode_conflict' }
  if (coverMode === 'upload') {
    if (!cover || typeof cover.setOn !== 'function') return { error: 'cover-mode upload needs --cover <JPG/PNG>', status: 'invalid_cover' }
    if (!/\.(jpe?g|png)$/i.test(String(cover.name || ''))) return { error: 'The cover must be a JPG or PNG image', status: 'invalid_cover' }
    if (cover.elementRelayUpload !== true) return { error: 'This chrome-use cannot attach the cover to the dialog input; run chrome-use upgrade', status: 'unsupported_cli' }
  }
  const video = args.video || null
  if (video && typeof video.setOn !== 'function') return { error: '--video needs a chrome-use with file arguments; run chrome-use upgrade', status: 'unsupported_cli' }
  // No synthetic fallback: the page ignores or can tell apart untrusted input.
  const UI = args.ui
  if (!UI || typeof UI.click !== 'function' || typeof args.page !== 'function') {
    return { error: 'Trusted input (args.ui) and args.page are required; run chrome-use upgrade', status: 'unsupported_cli' }
  }
  const progress = (m) => { if (typeof args.progress === 'function') args.progress(m) }

  // ---- where are we -----------------------------------------------------------
  const PUBLISH_URL = 'https://creator.xiaohongshu.com/publish/publish?from=menu_left&target=video'
  const RERUN = 'Run the same command again to continue (--until-done does it for you).'
  const path = String(W.location.pathname || '')
  const stamp = video ? video.name + '|' + video.size : ''
  // Kept in this tab only: which file was already sent to 发布, and which image
  // is the cover, so a rerun never publishes twice or uploads the cover again.
  const remember = (key, value) => { try { W.sessionStorage.setItem(key, JSON.stringify(value)) } catch (_) {} }
  const recall = (key) => { try { return JSON.parse(W.sessionStorage.getItem(key) || 'null') } catch (_) { return null } }
  const SENT = 'video-form-sent'
  const COVER = 'video-form-cover'
  const sent = recall(SENT)
  const sentRecently = !!(sent && sent.title === title && (!video || sent.file === stamp) && Date.now() - sent.at < 900000)
  if (/^\/login/.test(path)) return { error: 'Not signed in to creator.xiaohongshu.com', hint: 'Log in there in this browser, then retry. It is a separate login from www.xiaohongshu.com.' }
  if (/^\/publish\/success/.test(path) && sentRecently) return { ok: true, status: 'already_published', title, hint: 'This tab already shows the finished publish.' }
  if (sentRecently) {
    return { ok: false, status: 'publish_clicked', title, hint: 'A run in this tab already pressed 发布 for this video. Check 笔记管理 (xiaohongshu-creator/notes) before publishing again; use a new tab to publish the same file twice.' }
  }
  const captcha = () => all('[class*="captcha"], [class*="verify-"]').some((e) => visible(e) && /验证|滑块|拖动|扫码/.test(text(e))) ||
    all('.d-modal').some((m) => visible(m) && /安全验证|验证码|实名认证|绑定手机/.test(text(m)))
  const CAPTCHA = { error: 'Xiaohongshu is asking for a verification', status: 'verification_required', hint: 'Stop here and clear it by hand in the browser. Do not re-run in a loop.' }
  if (captcha()) return CAPTCHA

  const query = String(W.location.search || '')
  if (/[?&](noteId|note_id|id|draftId)=/i.test(query) || /^\/publish\/update/.test(path)) {
    return { error: 'This tab edits an existing note or draft; only a new form is supported', status: 'unsupported_page' }
  }
  if (!/^\/publish\/publish\/?$/.test(path) || (query && !/target=video/.test(query))) {
    if (!video) return { error: 'Not on the video publish page', hint: 'Pass --video ./clip.mp4 --until-done, or open ' + PUBLISH_URL }
    progress('opening the publish page')
    W.location.href = PUBLISH_URL
    return { ok: true, status: 'incomplete', stopped_at: 'open-publish-page', done: [], hint: RERUN }
  }

  const done = []
  const warnings = []
  const newTopics = []
  const incomplete = (step, extra) => Object.assign({ ok: false, status: 'incomplete', stopped_at: step, done, warnings, hint: RERUN }, extra)
  const media = () => all('.publish-page-content-media').find(visible)
  const titleBox = () => all('input[placeholder*="标题"]').find(visible)
  const videoInput = () => all('input.upload-input[type="file"]').find((i) => /\.mp4/.test(i.getAttribute('accept') || ''))

  let stage = 'uploading the video'
  try {
    if (!(media() && titleBox())) {
      if (!video) return { error: 'No video on the form yet', hint: 'Pass --video ./clip.mp4 --until-done.' }
      const input = await waitFor(videoInput, 8000)
      if (!input) return { error: 'No video file input on the publish page', hint: 'The page changed; this adapter needs updating.' }
      progress('uploading ' + video.name)
      await video.setOn(input)
      if (!(await waitFor(() => media() && titleBox(), 20000))) return incomplete('upload')
      await pause(500, 1200)
    } else if (video && squash(text(media())).indexOf(squash(video.name)) === -1) {
      return { error: 'The form already holds another video; it was not replaced', status: 'another_video_on_form', hint: 'Finish or leave that form by hand, or run this in a new tab.' }
    }
    done.push('video')

    stage = 'typing the title'
    const field = titleBox()
    if (field.value !== title) {
      await UI.type(field, title, { clear: true })
      await pause(150, 400)
      if (titleBox().value !== title) throw new Error('the title field did not keep the text')
    }
    if (all('.c-input_max').some(visible)) return { error: 'Xiaohongshu says the title is too long', done }
    done.push('title')

    stage = 'typing the description'
    const editor = await waitFor(() => all('.tiptap.ProseMirror').find(visible), 5000)
    if (!editor) throw new Error('the 正文 editor was not found')
    const popup = () => all('#creator-editor-topic-container, .items').find(visible)
    const chips = () => all('a.tiptap-topic', editor).map((a) => text(a).replace(/\[话题\]#$/, '').replace(/^#/, ''))
    const body = () => {
      let s = squash(editor.textContent)
      for (const c of chips()) s = s.replace(squash('#' + c + '[话题]#'), '')
      return s
    }
    if (body() !== squash(description)) {
      if (left() < 4000) return incomplete('description')
      await UI.click(editor)
      if (squash(editor.textContent)) {
        await UI.press('Mod+a')
        await UI.press('Backspace')
        await pause(120, 300)
      }
      const lines = description ? description.split('\n') : []
      for (let i = 0; i < lines.length; i++) {
        if (i) await UI.press('Enter')
        if (!lines[i]) continue
        await UI.typeHere(lines[i])
        // An @ opens the mention list, which would swallow the next Enter.
        if (/@/.test(lines[i]) && (await waitFor(popup, 500))) await UI.press('Escape')
      }
      await pause(200, 500)
      if (body() !== squash(description)) throw new Error('the 正文 editor did not keep the text')
    }
    done.push('description')

    stage = 'adding topics'
    const missing = topics.filter((t) => chips().indexOf(t) === -1)
    if (missing.length) {
      await UI.click(editor)
      // Select all, then Right: the caret ends up last on every platform.
      await UI.press('Mod+a')
      await UI.press('ArrowRight')
    }
    for (const topic of missing) {
      if (left() < 5000) return incomplete('topics')
      if (topic === topics[0] && description) await UI.press('Enter')
      await UI.typeHere('#' + topic)
      const pick = await waitFor(() => all('#creator-editor-topic-container .item').find((e) => visible(e) &&
        text(e.querySelector('.name') || e).replace(/^#/, '') === topic), 6000)
      if (!pick) throw new Error('no suggestion named exactly "' + topic + '"; its text may be left in the 正文')
      const isNew = /新建话题/.test(text(pick))
      await UI.click(pick)
      if (!(await waitFor(() => chips().indexOf(topic) !== -1, 5000))) throw new Error('topic "' + topic + '" did not become a linked topic')
      if (isNew) newTopics.push(topic)
      await pause(250, 700)
    }
    done.push('topics')

    stage = 'setting the visibility'
    const select = all('.permission-card-select').find(visible)
    const label = VISIBILITY[visKey]
    const shown = () => text(all('.permission-card-select').find(visible))
    if (!select) throw new Error('the 可见范围 menu was not found (更多设置 may be collapsed)')
    if (shown() !== label) {
      await UI.click(select)
      const option = await waitFor(() => all('.custom-option').find((e) => visible(e) && text(e) === label && !e.classList.contains('disabled')), 4000)
      if (!option) throw new Error('「' + label + '」 is not offered')
      await UI.click(option)
      if (!(await waitFor(() => shown() === label, 3000))) throw new Error('the menu still shows "' + shown() + '"')
    }
    done.push('visibility')

    // ---- cover ------------------------------------------------------------------
    stage = 'reading the cover'
    const panel = await waitFor(() => all('.cover-plugin-preview').find(visible), 8000)
    if (!panel) return incomplete('cover')
    // PK封面 shows other covers to other viewers. The switch is remembered per
    // account, so a new form can open with it on. It is read, never pressed.
    const pkOn = () => {
      const scope = panel.parentElement || panel
      return all('.d-switch', scope).some((s) => {
        const box = s.querySelector('input')
        return s.getAttribute('aria-checked') === 'true' || !!(box && box.checked)
      }) || /添加多张封面进行PK|候选封面与主封面PK/.test(text(scope))
    }
    const PK = () => ({
      ok: false, status: 'pk_cover_on', error: 'The 「PK封面」 switch is on, so viewers would see covers you did not choose here', done, warnings,
      hint: 'Turn it off by hand next to 设置封面 (Xiaohongshu remembers the choice), then run this again. Nothing was published.',
    })
    if (pkOn()) return PK()
    const mainCover = () => all('.cover .default', panel).find((e) => !e.classList.contains('operator') && visible(e))
    const coverUrl = () => {
      const m = String((mainCover() && mainCover().getAttribute('style')) || '').match(/url\(\s*(?:"|'|&quot;)?(.*?)(?:"|'|&quot;)?\s*\)/i)
      return (m && m[1]) || null
    }
    if (!(await waitFor(coverUrl, 15000))) return incomplete('cover', { hint: 'Xiaohongshu has not shown a cover preview yet. ' + RERUN })
    let coverState = 'kept'
    if (coverMode === 'review') {
      return {
        ok: false, status: 'cover_selection_required', done, warnings: warnings.concat('Xiaohongshu uses the first frame unless a cover is set; it may be black.'), new_topics: newTopics,
        hint: 'Look at it with screenshot --selector .cover-plugin-preview, then run again with --cover <image>, --cover-mode frame:<seconds>, or --cover-mode keep to accept it. Nothing was published.',
      }
    }
    if (coverMode === 'upload') {
      const coverStamp = cover.name + '|' + cover.size
      const known = recall(COVER)
      if (!(known && known.file === coverStamp && known.url === coverUrl())) {
        if (left() < 12000) return incomplete('cover')
        const before = coverUrl()
        const modal = () => all('.cover-modal').find((m) => visible(m) && m.querySelector('.cover-choose-container'))
        stage = 'opening the cover dialog'
        if (all('.cover-modal').some(visible)) return { error: 'Close the open cover dialog first', status: 'cover_confirmation_required', done }
        await UI.hover(mainCover())
        await pause(150, 350)
        await UI.click(all('.cover-edit-entry', mainCover()).find(visible) || mainCover())
        const dialog = await waitFor(modal, 10000)
        if (!dialog) throw new Error('the cover dialog did not open')
        stage = 'uploading the cover'
        const input = await waitFor(() => all('.cover-choose-container input.upload-input[type="file"]', dialog).find((i) => /image\//.test(i.getAttribute('accept') || '') && !i.disabled), 15000)
        if (!input) throw new Error('the cover dialog has no free image input (another cover may already be uploaded in it)')
        await cover.setOn(input)
        const thumb = await waitFor(() => all('.uploaded-thumbnail-img', dialog).some((i) => i.getAttribute('src')) && !dialog.querySelector('.uploaded-thumbnail-spinner'), 20000)
        if (!thumb) throw new Error('the uploaded cover did not appear in the dialog')
        await pause(600, 1300)
        stage = 'confirming the cover'
        const finish = await waitFor(() => {
          const b = all('button', dialog).filter((e) => visible(e) && !e.disabled && text(e) === '完成')
          return b.length === 1 ? b[0] : null
        }, 8000)
        if (!finish) throw new Error('the 完成 button is not ready')
        await UI.click(finish)
        if (!(await waitFor(() => !modal() && coverUrl() && coverUrl() !== before, 20000))) throw new Error('the changed cover preview could not be confirmed')
        // The preview starts as a local blob and becomes the uploaded image.
        await waitFor(() => !/封面上传中/.test(text(panel)), 15000)
        remember(COVER, { file: coverStamp, url: coverUrl() })
      }
      if (pkOn()) return PK()
      coverState = 'uploaded'
    }
    done.push('cover')

    // ---- wait for the upload ------------------------------------------------------
    stage = 'waiting for the upload'
    const upload = () => {
      const s = text(media())
      if (/上传失败/.test(s)) return { state: 'failed' }
      const m = s.match(/上传中\s*(\d+)\s*%/)
      if (m) return { state: 'uploading', percent: Number(m[1]) }
      return /转码中|检测为高清视频|视频分辨率较低/.test(s) ? { state: 'done' } : { state: 'unknown' }
    }
    const settled = () => ['done', 'failed'].includes(upload().state)
    if (!settled()) await waitFor(settled, Math.max(0, left() - 8000))
    const up = upload()
    if (up.state === 'failed') return { error: 'The video upload failed', done, hint: 'Use 重新上传 on the page, then run again.' }
    if (up.state !== 'done') return incomplete('upload', { status: up.state === 'uploading' ? 'uploading' : 'incomplete', upload_percent: up.percent })

    const base = { title, topics: chips(), new_topics: newTopics, visibility: label, cover: coverState, frame: args.frameCover, done, warnings }
    if (!submit) return Object.assign({ ok: true, status: 'filled', published: false, hint: 'Filled; nothing was published. Check the page, then run again without --submit false.' }, base)

    // ---- publish ------------------------------------------------------------------
    stage = 'publishing'
    if (captcha()) return CAPTCHA
    if (left() < 5000) return incomplete('publish')
    const host = D.querySelector('xhs-publish-btn')
    if (!host) throw new Error('the publish control was not found')
    await UI.scroll(host)
    // 暂存离开 and 发布 sit side by side in this element's closed shadow root, so
    // a click on the element could land on either. The page keeps the root on the
    // element: focus 发布 itself, check it holds the focus, then press Enter.
    const focusPublish = () => args.page(function () {
      const h = document.querySelector('xhs-publish-btn')
      const root = h && h._sr
      const buttons = root ? Array.from(root.querySelectorAll('button.bg-red')) : []
      if (buttons.length !== 1) return { found: buttons.length }
      const b = buttons[0]
      if (!b.disabled) b.focus({ preventScroll: true })
      return { found: 1, disabled: b.disabled, label: b.textContent.trim(), focused: root.activeElement === b }
    })
    const target = await focusPublish()
    if (!target || target.found !== 1) throw new Error('the 发布 button could not be identified')
    if (target.disabled) throw new Error('发布 is disabled; the page wants something else filled in')
    if (target.label !== '发布') throw new Error('the button says "' + target.label + '", not 发布 (定时发布 may be on)')
    if (!target.focused || D.activeElement !== host) throw new Error('发布 did not take the keyboard focus')
    const toasts = () => all('.d-toast').filter(visible).map(text).filter(Boolean)
    const toastsBefore = toasts()
    const dialogs = () => all('.d-modal').filter(visible).map(text)
    const dialogsBefore = dialogs()
    // The element announces what was pressed with its own event. Listening tells
    // a lost key press (Chrome can drop the first one) from a sent form.
    const fired = []
    const onFired = (e) => { if (e.target === host) fired.push(e.type) }
    for (const type of ['publish', 'save']) D.addEventListener(type, onFired, true)
    remember(SENT, { file: stamp, title, at: Date.now() })
    try {
      await UI.press('Enter')
      if (!(await waitFor(() => fired.length, 2000))) {
        const again = await focusPublish()
        if (again && again.focused && again.label === '发布' && D.activeElement === host && !fired.length) await UI.press('Enter')
        await waitFor(() => fired.length, 2000)
      }
    } finally {
      for (const type of ['publish', 'save']) D.removeEventListener(type, onFired, true)
    }
    if (!fired.length) {
      remember(SENT, null)
      throw new Error('the key press did not reach 发布; nothing was sent')
    }
    const outcome = await waitFor(() => {
      if (/^\/publish\/success/.test(W.location.pathname) || toasts().some((t) => /发布成功/.test(t))) return { ok: true }
      if (captcha()) return { captcha: true }
      const bad = toasts().find((t) => toastsBefore.indexOf(t) === -1 && !/发布中|成功/.test(t))
      if (bad) return { toast: bad }
      const dialog = dialogs().find((t) => dialogsBefore.indexOf(t) === -1)
      return dialog ? { dialog } : null
    }, 30000)
    if (outcome && outcome.ok) return Object.assign({ ok: true, status: 'published', published: true, note: 'The note goes through review (审核中) first; see xiaohongshu-creator/notes.' }, base)
    if (outcome && outcome.captcha) return CAPTCHA
    if (outcome && outcome.toast && /请|超过|至少|不能|不支持/.test(outcome.toast) && !/重试|网络|稍后/.test(outcome.toast)) {
      // The page refused before sending anything, so a corrected rerun is safe.
      remember(SENT, null)
      return Object.assign({ ok: false, status: 'refused', error: 'Xiaohongshu refused: ' + outcome.toast.slice(0, 300), hint: 'Fix it, then run again.' }, base)
    }
    const seen = outcome ? { page_says: (outcome.toast || outcome.dialog).slice(0, 300) } : {}
    return Object.assign({
      ok: false, status: 'publish_unconfirmed', error: 'Pressed 发布 but the page did not confirm it',
      hint: 'Check 笔记管理 (xiaohongshu-creator/notes) before publishing again. A rerun in this tab will not press 发布 a second time for 15 minutes.',
    }, seen, base)
  } catch (error) {
    return {
      error: 'Stopped while ' + stage + ': ' + String((error && error.message) || error), status: 'stopped', done, warnings,
      hint: stage === 'publishing' && recall(SENT) ? 'Check 笔记管理 before trying again.' : 'Nothing was published. Inspect the form, then run the same command again.',
    }
  }
}
