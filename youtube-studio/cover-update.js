/* @meta
{
  "name": "youtube-studio/cover-update",
  "description": "Change the custom thumbnail of one of your existing YouTube videos. The first run changes nothing: it reports the video and a confirm_token; the second run with --confirm saves once",
  "timeout": 300,
  "retryStatuses": [
    "incomplete"
  ],
  "domain": "studio.youtube.com",
  "args": {
    "id": {
      "required": true,
      "description": "Video id (11 characters)"
    },
    "cover": {
      "type": "file",
      "required": false,
      "description": "JPG/PNG thumbnail; YouTube suggests 1280x720 (16:9)"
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
  "example": "chrome-use site youtube-studio/cover-update --id AAAAAAAAAAA --cover ./thumbnail.png --until-done",
  "coverFrame": {
    "targets": [
      "cover"
    ]
  }
}
*/
async function(args) {
  args = args || {}
  const id = String(args.id == null ? '' : args.id).trim()
  if (!/^[\w-]{11}$/.test(id)) return { error: '--id must be an 11-character YouTube video id', status: 'invalid_id' }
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
  const file = args.cover
  if (!file || typeof file.setOn !== 'function' || !/\.(png|jpe?g)$/i.test(String(file.name || ''))) return { error: '--cover must be a JPG or PNG file', status: 'invalid_cover' }
  if (file.elementRelayUpload !== true) return { error: 'This needs a chrome-use that can upload to an element', status: 'unsupported_cli' }
  if (!args.ui || typeof args.ui.click !== 'function') return { error: 'Trusted args.ui input is required', status: 'unsupported_cli' }

  // ---- the edit page of exactly this video --------------------------------
  const onForm = () => String(W.location.pathname || '').replace(/\/$/, '') === '/video/' + id + '/edit'
  if (!onForm()) {
    if (/accounts\.google\.com|ServiceLogin/.test(String(W.location.href))) return { error: 'Not signed in to YouTube Studio', status: 'login_required' }
    W.location.href = 'https://studio.youtube.com/video/' + id + '/edit'
    return { status: 'incomplete', id, changed: false, hint: 'Opening the edit page of this video; run the same command again (--until-done does).' }
  }
  const editor = () => all('ytcp-video-custom-still-editor')[0] || null
  const saveButton = () => all('ytcp-button#save')[0] || null
  const canSave = () => { const b = saveButton(); return !!b && b.getAttribute('aria-disabled') === 'false' }
  const title = () => text(D.querySelector('#title-textarea #textbox'))
  if (!(await waitFor(() => editor() && saveButton() && title(), 25000))) {
    return { error: 'The edit page of this video did not load', status: 'edit_form_unavailable', id, changed: false, hint: 'Check that the video belongs to the channel that is signed in.' }
  }
  const custom = () => {
    const box = editor() && editor().querySelector('.preview')
    const img = box && shown(box) && box.querySelector('img')
    return (img && img.getAttribute('src')) || null
  }
  const report = { id, title: title(), custom_thumbnail: !!custom() }

  const mark = store.get()
  if (mark) {
    if (Date.now() - mark.at < 15 * 60000) {
      return { ok: false, status: 'action_outcome_unknown', changed: 'unknown', retryable: false, ...report, hint: 'A thumbnail was already saved from this tab without a confirmation. Look at the video before trying again; this command will not save it twice for 15 minutes.' }
    }
    store.clear()
  }
  // 保存 sends everything on the page, so start only from a clean form.
  if (canSave()) return { ok: false, status: 'unsaved_changes', changed: false, ...report, hint: 'The page already has other changes, and saving would send them too. Save or undo them first.' }
  const inputs = [...editor().querySelectorAll('ytcp-thumbnail-uploader input[type=file]')]
  if (inputs.length !== 1 || !/image\//.test(inputs[0].getAttribute('accept') || '')) return { ok: false, status: 'cover_confirmation_required', changed: false, ...report, hint: 'The thumbnail upload is not the one this command knows. Nothing was changed.' }
  const pick = editor().querySelector('#select-button')
  if (pick && pick.hasAttribute('disabled')) return { ok: false, status: 'custom_thumbnail_unavailable', changed: false, ...report, hint: 'YouTube does not let this channel upload thumbnails here. It usually asks for a phone verification first.' }
  const testing = D.querySelector('ytcp-thumbnails-experiment-editor .preview')
  if (testing && shown(testing)) return { ok: false, status: 'thumbnail_test_running', changed: false, ...report, hint: 'This video has a thumbnail test. Finish or stop it in Studio first.' }

  // ---- plan ---------------------------------------------------------------
  const token = await hash({ id, title: report.title, current: String(custom() || '').split('?')[0], file: [file.name, file.size] })
  if (String(args.confirm || '') !== token) {
    return {
      ok: false, status: args.confirm ? 'stale_plan' : 'confirmation_required', changed: false, ...report, confirm_token: token, cover: file.name,
      warnings: ['The current thumbnail is replaced for all viewers. Keep a copy of it if you may want it back.'],
      hint: 'Nothing was changed. Ask the owner of the channel, then run the same command with --confirm ' + token + '.' + (args.frameCover ? ' Pass the extracted image as --cover instead of extracting it again.' : ''),
    }
  }

  // ---- attach, then the single save ----------------------------------------
  const before = custom()
  const stop = (why) => ({ ok: false, status: 'cover_confirmation_required', changed: false, ...report, error: why, hint: 'Nothing was saved. Reload the edit page to drop what is on it, then start again.' })
  try { await file.setOn(inputs[0]) } catch (error) { return stop('Could not attach the thumbnail: ' + String((error && error.message) || error)) }
  if (!(await waitFor(() => custom() && custom() !== before, 20000))) return stop('Studio did not show the uploaded thumbnail')
  if (!(await waitFor(canSave, 15000))) return stop('The save button did not become available')
  if (!onForm() || title() !== report.title) return stop('The page changed since the plan')
  if (left() < 10000) return stop('There is no time left to save safely; use a longer --timeout')
  try { store.set({ at: Date.now() }) } catch { return { ...stop('This tab cannot keep the note that prevents a second save'), status: 'journal_unavailable' } }
  let clickError
  try { await args.ui.click(saveButton()) } catch (error) { clickError = String((error && error.message) || error) }
  // Studio greys the button out while it saves too, so wait until it has
  // stayed that way with the new thumbnail still in place.
  let since = 0
  const saved = await waitFor(() => {
    if (!saveButton() || canSave() || !custom() || custom() === before) { since = 0; return false }
    since = since || Date.now()
    return Date.now() - since > 2500
  }, 40000)
  if (!saved || clickError) return { ok: false, status: 'action_outcome_unknown', changed: 'unknown', retryable: false, ...report, error: clickError, hint: 'Studio did not confirm the save. Look at the video before trying again.' }
  store.clear()
  return { ok: true, status: 'updated', changed: true, ...report, custom_thumbnail: true, frame: args.frameCover, hint: 'Studio saved the page. It can take a while until viewers see the new thumbnail.' }
}
