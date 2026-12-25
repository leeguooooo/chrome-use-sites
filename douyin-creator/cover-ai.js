/* @meta
{
  "name": "douyin-creator/cover-ai",
  "description": "Review Douyin's AI cover candidates on a prepared new video form, explicitly request one AI generation, select a reviewed candidate per ratio, and finish the editor. Never publishes",
  "timeout": 180,
  "domain": "creator.douyin.com",
  "args": {
    "ratio": {
      "required": false,
      "description": "portrait (3:4, default) or landscape (4:3): which cover to work on"
    },
    "generate": {
      "required": false,
      "description": "true presses AI生成封面 once and reports the observed outcome; Douyin allows about 10 per work and day. Default false only lists candidates"
    },
    "cover-index": {
      "required": false,
      "description": "One-based candidate index, used only with the exact candidate-token of the last review"
    },
    "candidate-token": {
      "required": false,
      "description": "Token that ties a selection to the ratio and the candidates that were reviewed; stale tokens are refused"
    },
    "finish": {
      "required": false,
      "description": "true presses 完成 on the landscape step, after both covers were chosen, and checks the form's previews"
    }
  },
  "capabilities": [
    "dom"
  ],
  "world": "isolated",
  "readOnly": false,
  "example": "chrome-use site douyin-creator/cover-ai --ratio portrait --generate true"
}
*/
async function(args) {
  args = args || {}
  const W = window, D = document
  // ---- arguments and page -------------------------------------------------
  const flag = (v) => (v == null || v === false || v === 'false' ? false : v === true || v === 'true' ? true : null)
  const generate = flag(args.generate), finish = flag(args.finish), selecting = args['cover-index'] != null
  const ratio = String(args.ratio || 'portrait')
  if (generate === null || finish === null) return { error: 'generate and finish must be true or false', status: 'invalid_args' }
  if (!['portrait', 'landscape'].includes(ratio)) return { error: 'ratio must be portrait or landscape', status: 'invalid_args' }
  if ([generate, finish, selecting].filter(Boolean).length > 1) return { error: 'Use one of --generate, --cover-index and --finish per run, and review the candidates in between', status: 'cover_confirmation_required' }
  if (args['candidate-token'] && !selecting) return { error: 'candidate-token is used only with cover-index', status: 'invalid_args' }
  const query = new URLSearchParams(String(W.location.search || ''))
  if (!/^\/creator-micro\/content\/post\/video\/?$/.test(String(W.location.pathname || '')) || [...query.keys()].some((k) => k !== 'enter_from') || (query.has('enter_from') && query.get('enter_from') !== 'publish_page')) {
    return { error: 'Only a newly uploaded video form is supported; existing works are never changed', status: 'unsupported_page' }
  }
  if (!args.ui || typeof args.ui.click !== 'function') return { error: 'Trusted args.ui input is required', status: 'unsupported_cli' }

  const deadline = Date.now() + Math.max(100, (Number(args.budgetMs) || 65000) - 1500)
  const waitFor = async (read, ms) => {
    const until = Math.min(deadline, Date.now() + ms)
    for (;;) {
      const v = read()
      if (v) return v
      if (Date.now() >= until) return null
      await new Promise((r) => setTimeout(r, 90 + Math.floor(Math.random() * 110)))
    }
  }
  const text = (e) => String((e && e.textContent) || '').replace(/\s+/g, ' ').trim()
  const shown = (e) => {
    if (!e || e.isConnected === false) return false
    for (let p = e; p && p.getAttribute; p = p.parentElement) if (p.hasAttribute('hidden') || /display\s*:\s*none/.test(p.getAttribute('style') || '')) return false
    return typeof e.getClientRects !== 'function' || e.getClientRects().length > 0
  }
  const all = (sel, root) => [...(root || D).querySelectorAll(sel)].filter(shown)
  const only = (list, what) => { if (list.length !== 1) throw new Error(what + (list.length ? ' is not unique' : ' is missing')); return list[0] }
  const LABEL = { portrait: '竖封面', landscape: '横封面' }
  const CANVAS = { portrait: 'vertical_coverCanvas_rawImage', landscape: 'horizontal_coverCanvas_rawImage' }
  const modal = () => all('.dy-creator-content-modal')[0] || null
  const slot = (r) => only(all('[class^="coverControl-"]').filter((e) => e.textContent.includes(LABEL[r])), 'the ' + r + ' cover slot')
  const preview = (r) => {
    const image = slot(r).querySelector('img')
    const src = image && image.getAttribute('src')
    return src && image.complete && image.naturalWidth > 0 ? src : null
  }
  const step = () => {
    const t = text(modal() && modal().querySelector('[class*="step-active-"]'))
    return t.includes(LABEL.landscape) ? 'landscape' : t.includes(LABEL.portrait) ? 'portrait' : null
  }
  const drawn = () => {
    const canvas = modal() && modal().querySelector('#' + CANVAS[ratio])
    try { const s = canvas && canvas.width && canvas.toDataURL(); return s && s !== 'data:,' ? s : null } catch { return null }
  }
  // A card without a picture is still loading. Recommended ones can stay that
  // way, so a loading card alone says nothing about a generation.
  const cards = () => all('[class*="aiGenCoverListInnerList-"] > div', modal()).map((node) => {
    const picture = node.querySelector('[class*="aiCover-"]')
    const url = picture && (String(picture.getAttribute('style') || '').match(/url\(\s*(['"]?)(.*?)\1\s*\)/i) || [])[2]
    return { node, url: url || null, active: /(^|\s)active-/.test(node.className || '') }
  })
  const ready = () => cards().filter((c) => c.url)
  const digest = async (value) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value))
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('')
  }
  const tokenOf = (list) => digest({ ratio, candidates: list.map((c) => c.url.split('?')[0]) })
  const toasts = () => all('.semi-toast, [class*="semi-toast-content"]').map(text).filter(Boolean)
  const report = async (status, extra) => {
    const list = ready()
    return { status, ratio, candidates: list.map((c, i) => ({ index: i + 1, source: c.url, on_canvas: c.active })), loading: cards().length - list.length, candidate_token: await tokenOf(list), screenshot_selector: '.dy-creator-content-modal', published: false, ...extra }
  }

  let stage = 'reading the form'
  try {
    // ---- finish: the only step that changes the form's covers ---------------
    if (finish) {
      if (!modal()) return { status: 'cover_confirmation_required', published: false, hint: 'The cover editor is not open. Choose a cover for each ratio first.' }
      if (step() !== 'landscape') return { status: 'cover_confirmation_required', published: false, hint: 'Choose the landscape cover too (--ratio landscape); finishing on the portrait step does not save both covers.' }
      const before = { portrait: preview('portrait'), landscape: preview('landscape') }
      stage = 'finishing the cover editor'
      await args.ui.click(only(all('button', modal()).filter((b) => !b.disabled && text(b) === '完成'), 'the 完成 button'))
      if (!(await waitFor(() => !modal() && preview('portrait') && preview('landscape'), 20000))) throw new Error('the form does not show both covers')
      await waitFor(() => preview('portrait') !== before.portrait && preview('landscape') !== before.landscape, 6000)
      const unchanged = ['portrait', 'landscape'].filter((r) => preview(r) === before[r])
      if (unchanged.length) return { status: 'cover_confirmation_required', unchanged, published: false, hint: 'These previews did not change and may still be the default frame. Look at the form before publishing.' }
      return { ok: true, status: 'covers_selected', verified: true, published: false, hint: 'Both previews changed. Look at them, then publish with video-publish --cover-mode keep.' }
    }

    // ---- the editor on the requested ratio, AI封面 tab ----------------------
    if (!modal()) {
      stage = 'opening the cover editor'
      const target = slot(ratio).querySelector('[class^="cover-"]')
      if (!target) throw new Error('the cover edit target is missing')
      await args.ui.click(target)
      if (!(await waitFor(() => modal() && step(), 12000))) throw new Error('the cover editor did not open')
    }
    if (step() !== ratio) {
      if (ratio !== 'landscape') return { status: 'cover_confirmation_required', ratio, published: false, hint: 'The editor is on the landscape step. Finish it, or cancel it by hand and start again with the portrait cover.' }
      stage = 'switching to the landscape step'
      await args.ui.click(only(all('button', modal()).filter((b) => !b.disabled && text(b) === '设置横封面'), 'the 设置横封面 button'))
      if (!(await waitFor(() => step() === 'landscape', 12000))) throw new Error('the landscape step did not open')
    }
    stage = 'opening the AI封面 tab'
    const tab = only(all('[class^="tool-menu-"] li', modal()).filter((e) => text(e) === 'AI封面'), 'the AI封面 tab')
    if (!/(^|\s)active-/.test(tab.className || '')) await args.ui.click(tab)
    const button = () => all('[class^="manual-"] button', modal())[0] || null
    if (!(await waitFor(button, 8000))) return { status: 'ai_generation_unavailable', ratio, published: false, hint: 'This editor does not show the AI cover panel.' }

    // ---- one explicit generation ---------------------------------------------
    if (generate) {
      stage = 'requesting one AI generation'
      if (button().disabled) return report('ai_generation_unavailable', { generation_attempted: false, hint: 'The generate button is disabled: a generation may still be running. Run again without --generate to look.' })
      const known = new Set(cards().map((c) => c.url)), told = new Set(toasts())
      try { await args.ui.click(button()) } catch (error) {
        return report('action_outcome_unknown', { retryable: false, generation_attempted: 'unknown', error: String((error && error.message) || error) })
      }
      const outcome = await waitFor(() => {
        if (ready().some((c) => !known.has(c.url))) return { ok: true }
        const said = toasts().find((t) => !told.has(t))
        return said ? { said } : null
      }, 170000)
      if (outcome && outcome.ok) return report('candidates_for_review', { generation_attempted: true, hint: 'A new candidate appeared, and Douyin may already show it on the canvas. Look at a screenshot, then select one with --cover-index and --candidate-token. The form is unchanged until --finish.' })
      if (outcome && /上限/.test(outcome.said)) return report('ai_generation_limit', { generation_attempted: true, message: outcome.said, hint: 'No candidate was chosen.' })
      if (outcome) return report('ai_generation_failed', { generation_attempted: true, message: outcome.said, hint: 'No candidate was chosen, and nothing falls back to a video frame. This command does not retry by itself.' })
      return report('action_outcome_unknown', { retryable: false, generation_attempted: true, hint: 'No result yet. Keep the editor open (closing it cancels the generation) and run again without --generate.' })
    }

    // ---- select a reviewed candidate -------------------------------------------
    if (selecting) {
      stage = 'selecting the candidate'
      const list = ready(), index = Number(args['cover-index'])
      if (args['candidate-token'] !== await tokenOf(list)) return report('stale_candidates', { error: 'The candidates are not the ones that were reviewed; look at the current list and use its token' })
      if (!Number.isInteger(index) || index < 1 || index > list.length) return report('cover_selection_required', { error: 'cover-index must name a listed candidate' })
      const wanted = list[index - 1].url
      const isActive = () => { const on = cards().filter((c) => c.active); return on.length === 1 && on[0].url === wanted }
      if (!isActive()) {
        const old = drawn()
        if (!old) throw new Error('the cover canvas cannot be read')
        await args.ui.click(list[index - 1].node)
        if (!(await waitFor(() => { const now = drawn(); return isActive() && now && now !== old }, 20000))) throw new Error('the editor did not show the candidate')
      }
      return { ok: true, status: 'candidate_selected', ratio, index, published: false, hint: ratio === 'portrait' ? 'Next choose the landscape cover with --ratio landscape. The form is unchanged until --finish.' : 'Look at both covers, then run with --finish true. The form is unchanged until then.' }
    }

    await waitFor(() => ready().length, 5000)
    return report('candidates_for_review', { generation_attempted: false, hint: 'Look at a screenshot before selecting. An empty list means Douyin has no candidate yet; --generate true asks for one.' })
  } catch (error) {
    return { status: 'cover_confirmation_required', ratio, published: false, error: 'Stopped while ' + stage + ': ' + String((error && error.message) || error), hint: 'Look at the editor before retrying. Nothing was published.' }
  }
}
