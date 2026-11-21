// 編集ページの busy は、自動の取り込みの watch と並べてここに置く。watch を書くのは
// busy を持つ側（「画面で編集」の処理の 'open' は仕事の終わりに、ポーリングの 1 回の
// 'import' はその終わりに）で、どちらも書く前にここで busy を確かめる（heldByOther）。$ の決まり
// （hooks/register.tsx の先頭）により、「画面で編集」の処理を busy の下でここから回すことは
// できない。
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { cleared, failed, NONE, noticeOf, sameItems, TELL_AFTER, waiting, WATCH_MS, type Outcome, type Pass } from '../../src/autoimport.ts'
import { DRAFT, draftOf, type Denial } from '../../src/editor.ts'
import { sha256 } from '../../src/hash.ts'
import type { Bookmark, Busy, Watch } from '../../types'
import { setEditorNotice } from '../editor-notice.ts'
import { call, deleteDraft, getDraft, record } from '../editor-store.ts'
import { rewrite, snapshot, type Snapshot } from '../file.ts'

type $ = EngineInterface

const watch = atom({ plugin: 'prompt-bookmarks', key: 'watch' } as const, null)
const busy = atom({ plugin: 'prompt-bookmarks', key: 'busy' } as const, null)

const BUSY_RETRY_MS = 100
const REBASE_TRIES = 2

const ENDED: Pass = { outcome: NONE, watch: null }
const IMPORTED: Outcome = { kind: 'imported' }
const RECOVERED: Outcome = { kind: 'recovered' }

function refused(denial: Denial): Pass {
  return { outcome: { kind: 'denied', denial, imported: false }, watch: null }
}

// 下書きそのものの失敗と分けて言う。これらはページではなく、このマシンの上で直すもの。
const BOOKMARKS_FILE = 'ブックマークのファイルの読み書き'
const RECORD_FILE = '記録（editor.json）の読み込み'

export async function watchNow($: $): Promise<Watch | null> {
  return read($, watch)
}

export async function busyNow($: $): Promise<Busy | null> {
  return read($, busy)
}

// 1 回の書き込みで取る。読んでから書くと、同時に来た「画面で編集」の処理とポーリングの
// 1 回が、両方とも取れてしまう。
async function claim($: $, who: Busy): Promise<boolean> {
  let got = false
  await update($, busy, x => {
    got = x === null
    return got ? who : x
  })
  return got
}

export async function release($: $): Promise<void> {
  await update($, busy, () => null)
}

// 「画面で編集」の処理は、ポーリングの 1 回が busy を持っていれば、捨てずに待つ。ほかの
// 「画面で編集」の処理が働いていれば捨てる。
export async function claimForPress($: $): Promise<boolean> {
  for (;;) {
    if (await claim($, 'open')) return true
    if ((await read($, busy)) === 'open') return false
    await $.clock.sleep(BUSY_RETRY_MS)
  }
}

// ほかが busy を持つ間は、watch をそちらに任せる。busy を誰も持たないときは、書くのを
// 止めない。「画面で編集」の処理がまだ働いている間に busy が放されることがあり（editor.tsx の
// editorSessionStart）、止めるとその処理の watch がいつまでも始まらない。
async function heldByOther($: $, who: Busy): Promise<boolean> {
  const b = await read($, busy)
  return b !== null && b !== who
}

export async function keepWatch($: $, w: Watch | null): Promise<void> {
  if (await heldByOther($, 'open')) return
  await update($, watch, () => w)
}

// busy の下で回す。「画面で編集」の処理と途中で行き合わないため。
export async function runImport($: $): Promise<void> {
  if ((await watchNow($)) === null) return
  if (!(await claim($, 'import'))) return
  try {
    const notice = noticeOf(await watchOnce($))
    if (notice !== undefined) await setEditorNotice($, notice)
  } finally {
    await release($)
  }
}

// watch を書けたかどうかにかかわらず、このポーリングの 1 回の結果は言う。ファイルはもう下書きを持って
// いるかもしれない。
async function watchOnce($: $): Promise<Outcome> {
  const w = await read($, watch)
  if (w === null) return NONE
  const passed = await importDraft($, w, true)
  if (!(await heldByOther($, 'import'))) await update($, watch, () => passed.watch)
  return passed.outcome
}

// counted はポーリングの 1 回のためのもの。このマシンのファイル（ブックマークのファイルと
// editor.json）が読めない・書けない（フォルダである、権限が無い）ことも、その失敗の 1 つ
// として下書きの失敗と同じに数える。「画面で編集」の処理から呼んだときは throw させ、その処理がすぐに言う。
export async function importDraft($: $, w: Watch, counted = false): Promise<Pass> {
  return cleared(w.failing >= TELL_AFTER, await runPass($, w, counted))
}

async function runPass($: $, first: Watch, counted: boolean): Promise<Pass> {
  const now = await $.clock.now()
  const page = await recordedUrl($, first, now, counted)
  if (!page.ok) return page.pass
  // この runPass でここまで進めた watch。途中でファイルが失敗しても、保存で延ばした期限は残す。
  let w = first
  try {
    const rebased = await rebaseDraft($, page.url, w, now)
    if (!rebased.ok) return rebased.pass
    w = rebased.watch
    const stored = await readDraft($, page.url, w, now)
    if (!stored.ok) return stored.pass
    if (stored.version === w.seen) return now < w.until ? { outcome: NONE, watch: { ...w, failing: 0 } } : await expire($, page.url, w, stored, now)
    w = { ...w, failing: 0, until: stored.version === w.moved ? w.until : now + WATCH_MS, moved: stored.version }
    return await takeIn($, page.url, w, stored, now)
  } catch (err) {
    if (!counted) throw err
    // このポーリングの 1 回より前の失敗の数から数え続ける（この 1 回で下書きの読み込みが
    // 通っていても）。そこで数え直すと、いつまでも読めないファイルが通知されない。
    // バージョンは見ていないことにして、次のポーリングで取り込ませる。
    return failed({ ...w, failing: first.failing }, now, BOOKMARKS_FILE, String(err), true)
  }
}

async function recordedUrl($: $, w: Watch, now: number, counted: boolean): Promise<{ ok: true; url: string } | { ok: false; pass: Pass }> {
  let recorded: Awaited<ReturnType<typeof record>>
  try {
    recorded = await record($)
  } catch (err) {
    if (!counted) throw err
    return { ok: false, pass: failed(w, now, RECORD_FILE, String(err), true) }
  }
  if (!recorded.ok || recorded.rec === null) return { ok: false, pass: ENDED }
  return { ok: true, url: recorded.rec.url }
}

type DraftVersion = { version: number; data: unknown }

async function readDraft($: $, url: string, w: Watch, now: number): Promise<({ ok: true } & DraftVersion) | { ok: false; pass: Pass }> {
  const draft = await getDraft($, url)
  if (!draft.ok) return { ok: false, pass: draft.kind === 'denied' ? refused(draft.denial) : failed(w, now, '下書きの読み込み', draft.why) }
  if (!draft.found) return { ok: false, pass: ENDED }
  return { ok: true, version: draft.version, data: draft.data }
}

// w は、読んだバージョンまで進めたもの。
async function takeIn($: $, url: string, w: Watch, stored: DraftVersion, now: number): Promise<Pass> {
  const dealt = { ...w, seen: stored.version, unfit: false }
  const unfitWatch = { ...dealt, unfit: true }
  // RECOVERED にするのは、不備を言った後だけ。取り込むものの無いバージョンは「画面で
  // 編集」の処理が置いた下書きの後にも来るので、その処理の通知（ページの URL）は残す。
  const nothing = { outcome: w.unfit ? RECOVERED : NONE, watch: dealt }
  const draft = draftOf(stored.data)
  if (typeof draft === 'string') return { outcome: { kind: 'unfit', of: 'shape', why: draft }, watch: unfitWatch }
  // 項目と sha と problems は、どれもファイルの同じ 1 回の読み込みから取る（理由は
  // hooks/editor.tsx の place と同じ）。
  const cur = await snapshot($)
  const file = await fileAgainst(draft, cur)
  if (file === 'same') return nothing
  if (file === 'changed') return await dropOutdatedDraft($, url, w, stored.version)
  if (cur.problems.length > 0) return { outcome: { kind: 'unfit', of: 'file', why: cur.path }, watch: unfitWatch }
  const rewritten = await rewrite($, cur, () => draft.items)
  if (!rewritten.ok) {
    // 読んだ後に変わったファイルは mtime で拒否される。読み直せば、上のどれかの場合になる。
    const again = await fileAgainst(draft, await snapshot($))
    if (again === 'same') return nothing
    if (again === 'changed') return await dropOutdatedDraft($, url, w, stored.version)
    return { outcome: { kind: 'unfit', of: 'rules', why: rewritten.why }, watch: unfitWatch }
  }
  const rebased = await rebaseDraft($, url, { ...w, unfit: false, rebase: { base: await sha256(rewritten.written), from: stored.version } }, now, stored.version)
  if (rebased.ok) return { outcome: IMPORTED, watch: rebased.watch }
  // 後で何が起きても、ファイルは下書きを持っている。まだ言っていない失敗なら、取り込ん
  // だと言っておく。拒否なら、取り込んだことも併せて言う。
  const after = rebased.pass.outcome
  if (after.kind === 'none') return { outcome: IMPORTED, watch: rebased.pass.watch }
  if (after.kind === 'denied') return { ...rebased.pass, outcome: { ...after, imported: true } }
  return rebased.pass
}

// base より先に項目を比べる。ほかのセッションが取り込んだばかりの下書きは今のファイルそ
// のもので、base がまだ動いていないだけなので、ファイルの変更ではない。
async function fileAgainst(draft: { base: string; items: Bookmark[] }, cur: Snapshot): Promise<'same' | 'changed' | 'behind'> {
  if (sameItems(draft.items, cur.bookmarks)) return 'same'
  return (await sha256(cur.bytes)) !== draft.base ? 'changed' : 'behind'
}

// バージョンを固定して書く。取り込んだバージョン（書いた直後）か、そうでなければ読んだ
// バージョンに。バージョンが進んでいれば、その間にページからの保存か、ほかのセッション
// の rebase があった。ここで読み直し、その保存は次のポーリングで取り込む。
async function rebaseDraft($: $, url: string, w: Watch, now: number, pinned?: number): Promise<{ ok: true; watch: Watch } | { ok: false; pass: Pass }> {
  const owed = w.rebase
  if (owed === null) return { ok: true, watch: w }
  let version = pinned
  for (let tries = 0; tries < REBASE_TRIES; tries++) {
    if (version === undefined) {
      const stored = await readDraft($, url, w, now)
      if (!stored.ok) return stored
      version = stored.version
    }
    const updated = await call($, { tool: 'ArtifactData', action: 'update', url, ...DRAFT, data: { base: owed.base }, if_version: version })
    if (updated.ok) {
      const db = updated.result !== undefined && 'db_write' in updated.result ? updated.result.db_write : undefined
      const written = typeof db === 'object' && db !== null && 'version' in db ? db.version : undefined
      // 取り込んだバージョンに重ねて書いたバージョンだけが、ファイルと同じ項目を持つ。
      const seen = version === owed.from ? (written ?? w.seen) : w.seen
      return { ok: true, watch: { ...w, seen, failing: 0, rebase: null } }
    }
    if (updated.kind === 'denied') return { ok: false, pass: refused(updated.denial) }
    if (updated.kind === 'other') return { ok: false, pass: failed(w, now, '取り込み後の下書きの更新', updated.why) }
    version = undefined
  }
  return { ok: false, pass: { outcome: NONE, watch: w } }
}

// 読んだバージョンに固定し、1 回だけ試す。バージョンが進んでいれば（rebaseDraft を参照）、
// ファイルと揃っているかもしれない下書きを捨てずに、次のポーリングで見直す。
async function dropOutdatedDraft($: $, url: string, w: Watch, version: number): Promise<Pass> {
  const deleted = await deleteDraft($, url, version)
  if (deleted.ok) return { outcome: { kind: 'changed', left: null }, watch: null }
  if (deleted.kind === 'denied') return refused(deleted.denial)
  if (deleted.kind === 'mismatch') return { outcome: NONE, watch: w }
  return { outcome: { kind: 'changed', left: deleted.why }, watch: null }
}

// 期限が来たら、取り込みを待つ下書きは次の「画面で編集」のために残し、それ以外は消す
// （watch が終わった後にページから保存しても拒否されるように）。w の失敗の数は、
// runPass の catch の中と同じく数え直さない。
async function expire($: $, url: string, w: Watch, stored: DraftVersion, now: number): Promise<Pass> {
  const cur = await snapshot($)
  if (waiting(draftOf(stored.data), await sha256(cur.bytes), cur.bookmarks)) return ENDED
  const deleted = await deleteDraft($, url, stored.version)
  if (deleted.ok) return ENDED
  if (deleted.kind === 'denied') return refused(deleted.denial)
  // バージョンが進んだ（rebaseDraft を参照）。そのバージョンを次のポーリングで取り込むので、
  // watch は続ける。
  if (deleted.kind === 'mismatch') return { outcome: NONE, watch: { ...w, failing: 0 } }
  return failed(w, now, '下書きの削除', deleted.why)
}
