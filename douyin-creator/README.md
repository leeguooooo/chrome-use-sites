# `douyin-creator/` — publish videos and read your own Douyin account

English · [中文](README.zh.md)

Works on Douyin's creator center, `creator.douyin.com`, as the account signed in there. `video-publish` uploads a video, fills in the post form and publishes it (or saves a draft): it **writes to your real account**. `cover-update` changes the covers of a work you already published. `me` and `works` are read-only: your profile counts and your own works with their stats. You must be signed in to `creator.douyin.com` in the browser chrome-use drives.

## Commands

```sh
# Publish (chrome-use 1.5.149+): upload, fill in, click 发布
chrome-use site douyin-creator/video-publish --video ./video.mp4 --until-done \
  --title "让 Claude Code 和 Codex 互相叫醒" \
  --description @desc.txt \
  --topics "AI编程,ClaudeCode,程序员" \
  --declaration ai --visibility public      # add --draft true to save a draft instead

# Older chrome-use: upload first, then fill in (re-run while it says incomplete / uploading)
chrome-use open https://creator.douyin.com/creator-micro/content/upload
chrome-use upload 'input[type=file]' ./video.mp4     # the page moves on to /content/post/video by itself
chrome-use site douyin-creator/video-publish --title "…" --description "$(cat desc.txt)" --topics "…"

# Read-only
chrome-use site douyin-creator/me
chrome-use site douyin-creator/works --limit 50
chrome-use site douyin-creator/works --limit 500 --visibility public
chrome-use site douyin-creator/works --cursor 1661351824000      # resume after an error
```

## Adapters

| adapter | args | returns / does |
| --- | --- | --- |
| `douyin-creator/video-publish` | `[--video FILE] --title T [--description D] [--topics a,b] [--declaration K] [--visibility V] [--draft true] [--video_url URL]` | Writes. Opens the upload page, hands the file over, and once Douyin has moved to the post page fills in title, description, topics, 自主声明 and 谁可以看, then clicks 发布 (or 暂存离开). Returns `{ok, status, title, topics, skipped_topics, declaration, visibility, warnings, url, note}` or `{error, hint}`. See the arg and status tables below. |
| `douyin-creator/me` | — | `uid`, `nickname`, `douyin_id` (抖音号: the custom one when set, else the numeric short id), `sec_uid`, `signature`, `followers`, `following`, `works` (private works included), `total_likes`, `avatar`, `profile_url`. `GET /web/api/media/user/info/`. |
| `douyin-creator/works` | `[--limit N] [--visibility V] [--cursor C]` | The creator center's `GET /janus/douyin/creator/pc/work_list`, newest first. `limit` default 50, max 500; `visibility` `all` (default) / `public` / `private`, filtered after fetching; `cursor` resumes from a `next_cursor`. Returns `count`, `total`, `has_more`, `next_cursor`, `error` (only when a later page failed), `works`. Each work: `aweme_id`, `title`, `desc`, `created_at`, `duration_sec`, `visibility` (`public`/`private`), `in_review`, `plays`, `likes`, `comments`, `shares`, `collects`, `url`. Private works report 0 plays. |
| `douyin-creator/cover-update` | `--id ID --cover-portrait F --cover-landscape F [--confirm TOKEN]`, or `--cover-mode frame:<s> --cover-video F --cover-output F` | Writes, but only with `--confirm`. Replaces the 3:4 and 4:3 covers of a published work. See [Changing the covers of a published work](#changing-the-covers-of-a-published-work). |
| `douyin-creator/cover-ai` | `[--ratio portrait\|landscape] [--generate true] [--cover-index N --candidate-token T] [--finish true]` | Works on a new, unpublished form only. Lists Douyin's AI cover candidates, asks for one generation, selects a reviewed candidate, and finishes the cover editor. See [AI covers](#ai-covers). |

### `video-publish` arguments

| arg | values |
| --- | --- |
| `--video` | local video file (chrome-use 1.5.149+); use with `--until-done`, since Douyin navigates to the post page once the upload starts. Skipped when the tab is already on the post page with a video uploaded |
| `--title` | 作品标题, at most 30 characters. Required unless `--video_url` is given |
| `--description` | 作品简介, at most 1000 characters; newlines become new lines |
| `--topics` | comma-separated, `#` optional. Each is typed as `#name` and picked from Douyin's suggestion list by exact name (then case-insensitively). A name Douyin has no topic for is taken back out and reported in `skipped_topics` |
| `--declaration` | 自主声明: `ai` 内容由AI生成, `opinion` 内容为个人观点或见解, `repost` 内容为转载信息 (declared 取材站外), `promo` 内容含营销推广信息, `fiction` 虚构演绎，仅供娱乐, `none` 无需添加自主声明. Omit to leave it unset |
| `--visibility` | `public` (default) 公开, `friends` 好友可见, `private` 仅自己可见 |
| `--draft` | `true` clicks 暂存离开 instead of 发布 |
| `--video_url` | upload page only, instead of `chrome-use upload`: fetch an https URL in the page and hand it to the file input. The host must send CORS headers and the file must download in a few seconds. **GitHub release assets do not work** (no `Access-Control-Allow-Origin`, checked 2026-09-30). Run again without it once the page is on the post page |

### `video-publish` statuses

| `status` | meaning |
| --- | --- |
| `published` | the page moved to the content manager; the work shows 审核中 until review passes |
| `draft` | 暂存离开 went through. Douyin keeps one unfinished video; the upload page then offers 继续编辑 (resume) / 放弃 (discard) |
| `incomplete` | ran out of its time budget (or just started the upload / opened the upload page) before finishing; `stopped_at` and `done` (or `step` for the upload steps) say where. Run the same command again: every step checks what is already there, so nothing is doubled |
| `uploading` | the video is still uploading (`upload_percent`); nothing was filled in. Run again later |
| `upload_started` | `--video_url` handed the file over; run again without `--video_url` |
| `publish_clicked` / `draft_clicked` | the button was clicked but the page had not moved on by the deadline, or (`publish_clicked` with `ok: false`) a run in this tab already clicked publish for the same file in the last 15 minutes. **Check the content manager before running again: a re-run could post twice** |

`warnings` carries the 发文助手 quick-check findings (for example 横/竖双封面缺失, 作品原创性不足); they never block.

How `video-publish` works:

- **It drives the page's own form**, never Douyin's signed APIs: the title through the input's value setter plus an `input` event, the description through `execCommand('insertText')` and a synthetic Enter in the contenteditable `.editor-kit-container`, topics by clicking the suggestion item, 自主声明 in its dialog, 谁可以看 by its radio labels.
- **Upload finished** is read from the uploader component's React state (`uploadStatus` 1 uploading, 2 done, -1 failed). "上传成功" is only a toast, so it is no marker.
- **The editor syncs its caret on `selectionchange`, which is asynchronous.** The adapter puts the caret inside the last text leaf and yields before every edit; otherwise text lands at a stale position.
- **chrome-use gives an adapter about 8 s** (longer with chrome-use 1.5.149+, which passes the budget). The adapter stops at a safe point with `status: "incomplete"` rather than being cut off mid-click.
- A captcha, slider or SMS check stops the run with an error. It is never worked around.

`works` notes: the server sends about six works per page whatever the page size, so a 200-work account is ~35 requests (~30 s). A dropped request is retried once; if it fails again you get the works so far, `error`, and `next_cursor` to resume.

## Safety / testing

- `video-publish` posts to your real account, and Douyin acts on scripted behaviour. One run = one video.
- A live check is **one run per adapter, one page, never a loop**, and only as a private draft on a throwaway clip: `--draft true --visibility private`, then discard it with 放弃 on the upload page. Never publish, never touch existing works.
- Develop against `douyin-creator/fixtures/` (captured post page, upload page, topic suggestions, declaration dialog, `user_info` and `work_list` responses) and the stubbed tests.
- On `publish_clicked` / `draft_clicked`, look at the content manager or upload page before re-running.

## Tests

`node --test douyin-creator/`

See [CHANGELOG](../CHANGELOG.md) for changes.

### Cover review before public publishing

`video-publish` defaults to `--cover-mode review`: it returns
`cover_selection_required` and both cover slots before clicking Publish.
Check landscape 4:3 and portrait 3:4 in the platform editor, then explicitly
pass `--cover-mode keep`. Draft saves (`--draft true`) remain available for
later cover editing. No default first frame is silently approved. Automatic
cover upload, AI selection, arbitrary frame selection and existing-work cover
updates still need verified editor fixtures and are explicitly unsupported.

## Changing the covers of a published work

```sh
chrome-use site douyin-creator/cover-update --id <work id> --until-done \
  --cover-portrait ./portrait.png --cover-landscape ./landscape.png
# changes nothing; returns the edits used and a confirm_token. Then, once the owner agrees:
chrome-use site douyin-creator/cover-update --id <work id> --until-done \
  --cover-portrait ./portrait.png --cover-landscape ./landscape.png --confirm <confirm_token>
```

- Douyin limits edits. The page showed "at most 5 per work" when this was written, and `edits` reports `limit`, `used` and `left` from that sentence. If the page says anything else, the run stops with `editing_not_allowed`.
- The token covers the work, its current covers, the edit count and the names and sizes of your files. If any of them changes, the run stops with `stale_plan` and gives a new token.
- 提交修改 sends the whole form, so the run stops with `unsaved_changes` if something else on it was already edited.
- It submits at most once. `submitted` means Douyin's page accepted it; run the command again to get `updated` once the page counts the edit. `action_outcome_unknown` means look at the work first; the same tab will not submit again for 15 minutes.
- With `frame:<s>`, pass the extracted image as both cover files in the confirmed run.
- **Never submitted on a real work yet.** The edit page and both cover editors were read on the live site; uploading and submitting were tested on a stub page only.

## Separate landscape and portrait covers

`douyin-creator/cover-select` operates only on a newly uploaded video form.
It uploads both JPG/PNG files, confirms the shared editor, and verifies both changed
previews. It never publishes, saves a draft, generates AI covers, selects a
video frame, or edits an existing work. Upload mode requires a CLI exposing
`file.elementRelayUpload`; released 1.5.265 does not include that capability.

```sh
chrome-use site douyin-creator/cover-select --cover-portrait ./portrait.png \
  --cover-landscape ./landscape.png --cover-mode upload
```

With no files, `review` reports whether each preview is loaded. `keep` explicitly
accepts the current previews and refuses if either is missing. File arguments
cannot be combined with review/keep. Upload returns `covers_selected` only after
both changed previews are loaded. `cover_confirmation_required` includes the
ratios prepared inside the editor and asks for inspection before retrying; a partial
operation may already have changed the new form. Finish or cancel any open
editor first. Unsupported pages/modes are refused before input.

## AI covers

`douyin-creator/cover-ai` works in the cover editor of a newly uploaded, unpublished form. It never publishes, and nothing is chosen for you.

```sh
chrome-use site douyin-creator/cover-ai --generate true            # portrait: ask for one candidate
chrome-use screenshot --selector .dy-creator-content-modal         # look at the candidates
chrome-use site douyin-creator/cover-ai --cover-index 1 --candidate-token <token>
chrome-use site douyin-creator/cover-ai --ratio landscape          # same for the 4:3 cover
chrome-use site douyin-creator/cover-ai --ratio landscape --cover-index 1 --candidate-token <token>
chrome-use site douyin-creator/cover-ai --finish true              # 完成, then checks both previews
chrome-use site douyin-creator/video-publish … --cover-mode keep
```

- One `--generate` run presses the button once and never retries. `ai_generation_failed` and `ai_generation_limit` (about 10 per work and day) carry Douyin's message, and no cover is put in place of the missing one.
- Douyin may show a new candidate on the canvas by itself. The form keeps its old covers until `--finish`.
- Keep the editor open while a generation runs: closing it cancels the generation.
- If a preview did not change after `--finish`, the result is `cover_confirmation_required` with the ratio in `unchanged`, since it may still be the default frame.
- **No generation has been run live yet.** The AI panel was read on the live site; the loading, success and failure states come from the page's own script.

## Local video frame covers

On a compatible CLI with FFmpeg, the native adapter supports
`--cover-mode frame:1.5 --cover-video ./clip.mp4 --cover-output ./cover-1.5.png`.
The time is explicit seconds into the local video. The CLI extracts one PNG,
keeps it as the requested review artifact, then uses the normal verified image
upload path. Douyin uses that frame for both ratios; the platform crops each.
Use different files in upload mode for separate horizontal/vertical artwork.

The output must be new and end in `.png`. Existing files are never overwritten.
Missing/out-of-range frames fail before browser interaction. Near-black or
nearly uniform frames stop for review; only a new extraction with
`--allow-dark-cover true` and a new output path explicitly accepts that warning.
This check is a pixel heuristic, not an assessment of cover quality. Local
extraction does not invoke platform AI or select a platform timeline slider.
Old CLIs do not implement the preprocessing and must be upgraded first.

`video-publish` refuses cover file/frame arguments before touching the form. Use `cover-select` first, inspect the previews, then explicitly choose `--cover-mode keep` for publishing. Supplying `--cover` together with keep never silently ignores the file.
