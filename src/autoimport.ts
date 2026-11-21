import type { Bookmark, EditorNotice, Rebase, Watch } from '../types'
import { deniedText, type Denial } from './editor.ts'

export const WATCH_MS = 30 * 60 * 1000
const MINUTES = Math.round(WATCH_MS / 60_000)
export const TELL_AFTER = 3

export const CHANGED = '下書きを作った後にファイルが変わったので、取り込みませんでした。バーの「編集」→「画面で編集」からやり直してください'
export const AFTER_SAVE = `保存すると、数秒でファイルに反映されます（保存の無いまま ${MINUTES} 分たつと、反映は止まります）`

// unfit は取り込まない下書きで、of がその理由（下書きの形、ファイルのエラー、ファイルの
// 決まり）。local は、失敗したのがこのマシンのファイルであること。denied の imported は、
// 拒否より前に、同じポーリングの 1 回が下書きをファイルに取り込んでいたこと。
export type Outcome =
  | { kind: 'none' }
  | { kind: 'imported' }
  | { kind: 'unfit'; of: 'shape' | 'file' | 'rules'; why: string }
  | { kind: 'changed'; left: string | null }
  | { kind: 'failing'; doing: string; why: string; over: boolean; local: boolean }
  | { kind: 'recovered' }
  | { kind: 'denied'; denial: Denial; imported: boolean }

export type Pass = { outcome: Outcome; watch: Watch | null }

export const NONE: Outcome = { kind: 'none' }

export function freshWatch(now: number, rebase: Rebase | null = null): Watch {
  return { until: now + WATCH_MS, seen: null, moved: null, failing: 0, unfit: false, rebase }
}

// 期限を過ぎても、失敗を通知するまでは watch を続ける。期限の直後の 1 回の失敗は、
// watch を終える理由にならない。
export function failed(w: Watch, now: number, doing: string, why: string, local = false): Pass {
  const failing = w.failing + 1
  if (failing < TELL_AFTER) return { outcome: NONE, watch: { ...w, failing } }
  if (now >= w.until) return { outcome: { kind: 'failing', doing, why, over: true, local }, watch: null }
  return { outcome: failing === TELL_AFTER ? { kind: 'failing', doing, why, over: false, local } : NONE, watch: { ...w, failing } }
}

export function cleared(told: boolean, p: Pass): Pass {
  const through = p.watch === null || p.watch.failing === 0
  return told && through && p.outcome.kind === 'none' ? { ...p, outcome: { kind: 'recovered' } } : p
}

export function sameItems(a: Bookmark[], b: Bookmark[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]
      return y !== undefined && x.label === y.label && x.folder === y.folder && x.send === y.send
    })
  )
}

// 今のファイルから作られ、ファイルに無いものを持つ下書き。自動の取り込みで取り込めず、
// 利用者が直せるように watch の終わりに残したもの。mod が受けない形の下書きも残す。
// draft は draftOf が作ったもの。
export function waiting(draft: { base: string; items: Bookmark[] } | string, fileSha: string, file: Bookmark[]): boolean {
  return typeof draft === 'string' || (draft.base === fileSha && !sameItems(draft.items, file))
}

// ポーリングの 1 回の後に、編集画面の行に出すもの。null は行を消し、undefined は行を
// そのままにする。
export function noticeOf(o: Outcome): EditorNotice | null | undefined {
  switch (o.kind) {
    case 'none':
      return undefined
    case 'imported':
      return { text: '取り込みました', quiet: true }
    case 'unfit':
      return unfitNotice(o.of, o.why)
    case 'changed':
      return { text: o.left === null ? CHANGED : `${CHANGED}。下書きを消せませんでした（${o.left}）`, quiet: false }
    case 'failing':
      if (!o.over) return { text: `${o.doing}が続けて失敗しています（${o.why}）。自動反映は続けています`, quiet: true }
      // このマシンのファイルの失敗には「作り直す」を出さない。編集ページは無事で、
      // 作り直しても同じファイルに当たる。
      if (o.local) return { text: `${o.doing}が失敗したまま、自動反映を終えました（${o.why}）。下書きは残してあり、次に「画面で編集」を押したときに取り込みます`, quiet: false, ask: true }
      return { text: `${o.doing}が失敗したまま、自動反映を終えました（${o.why}）。編集画面のアーティファクトを消したときは、「作り直す」を押してください`, quiet: false, act: 'remake', ask: true }
    case 'recovered':
      return null
    case 'denied':
      return { text: `${o.imported ? '取り込みました。' : ''}自動反映を止めました。${deniedText(o.denial)}。編集画面で保存した内容は、次に「画面で編集」を押したときに取り込みます`, quiet: false, ask: true }
  }
}

function unfitNotice(of: 'shape' | 'file' | 'rules', why: string): EditorNotice {
  if (of === 'shape') return { text: `下書きを取り込めませんでした（${why}）`, quiet: true, act: 'redraft' }
  if (of === 'file') return { text: `${why} にエラーか警告があるので、取り込めませんでした。先にファイルを直してください`, quiet: true }
  return { text: `取り込めませんでした。編集画面で直して保存してください（${why}）`, quiet: true }
}
