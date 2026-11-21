// band そのものの state（バー（band.tsx）と穴埋め欄（placeholders.tsx）の両方が書く）と、band の
// 動きを決める設定。書き込みはそれぞれここの名前付きの関数にする（atom の決まりは
// hooks/register.tsx の先頭）。どちらのファイルとも分けるのは、片方がもう片方をそのため
// に import すると循環 import になるため。
import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions } from 'claude-code'

import type { Form, HeldTexts, Notice, View } from '../types'

type $ = EngineInterface

const view = atom({ plugin: 'prompt-bookmarks', key: 'view' } as const, { open: null, editing: false, form: null })
const notice = atom({ plugin: 'prompt-bookmarks', key: 'notice' } as const, null)
const held = atom({ plugin: 'prompt-bookmarks', key: 'held' } as const, [])

type BranchRule = { kind: 'empty' } | { kind: 'invalid'; why: string } | { kind: 'valid'; pattern: RegExp }

type Settings = { addButton: boolean; appends: boolean; branchRule: BranchRule; digits: boolean; editButton: boolean }

// 設定は state でなくモジュールの変数に持つ。registerBand が 1 回だけ決め、/config で
// 変えるとモジュールが読み直されて、そこで決め直す。
let current: Settings = { addButton: true, appends: true, branchRule: { kind: 'empty' }, digits: false, editButton: true }

export function useOptions(options: PluginOptions): void {
  let branchRule: BranchRule = { kind: 'empty' }
  const pattern = String(options.branchPattern ?? '')
  if (pattern !== '') {
    // フラグは付けない（u も）。u を付けると、人が書いたかもしれない \- などの
    // エスケープがエラーになる。どの文字体系の名前も u なしで扱える。
    try {
      branchRule = { kind: 'valid', pattern: new RegExp(pattern) }
    } catch (err) {
      branchRule = { kind: 'invalid', why: err instanceof Error ? err.message : String(err) }
    }
  }
  // digits は選んだときだけ有効にする。答えとして打った数字 1 文字が、ボタンを押して
  // 送ってしまう。
  current = { addButton: options.addButton !== 'hide', appends: options.typedText !== 'send', branchRule, digits: options.hotkeys === 'digits', editButton: options.editButton !== 'hide' }
}

export function settings(): Settings {
  return current
}

export async function viewNow($: $): Promise<View> {
  return read($, view)
}

export async function closeFolder($: $): Promise<string | null> {
  let was: string | null = null
  await update($, view, screen => {
    was = screen.open
    return { ...screen, open: null }
  })
  return was
}

// その間にほかのフォルダが開かれていれば、そちらを残す。
export async function reopenFolder($: $, was: string | null): Promise<void> {
  await update($, view, screen => ({ ...screen, open: screen.open ?? was }))
}

export async function setOpenFolder($: $, name: string | null): Promise<void> {
  await update($, view, screen => ({ ...screen, open: name }))
}

export async function enterEditing($: $): Promise<void> {
  await update($, view, screen => ({ ...screen, editing: true }))
}

export async function resetView($: $): Promise<void> {
  await update($, view, () => ({ open: null, editing: false, form: null }))
}

export async function openForm($: $, form: Form): Promise<void> {
  await update($, view, screen => ({ ...screen, open: null, form }))
}

export async function setForm($: $, patch: Partial<Form>): Promise<void> {
  await update($, view, screen => (screen.form ? { ...screen, form: { ...screen.form, ...patch } } : screen))
}

export async function closeForm($: $): Promise<void> {
  await update($, view, screen => ({ ...screen, editing: false, form: null }))
}

export async function noticeNow($: $): Promise<Notice | null> {
  return read($, notice)
}

export async function tell($: $, next: Notice): Promise<void> {
  await update($, notice, () => next)
}

export async function clearNotice($: $): Promise<void> {
  await update($, notice, () => null)
}

export async function heldNow($: $): Promise<HeldTexts> {
  return read($, held)
}

export async function hold($: $, text: string): Promise<void> {
  await update($, held, x => [...x, { id: (x.at(-1)?.id ?? 0) + 1, text }])
}

export async function dropHeld($: $, id: number): Promise<void> {
  await update($, held, x => x.filter(y => y.id !== id))
}
